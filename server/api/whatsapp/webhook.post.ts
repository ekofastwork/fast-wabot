import type { ModelMessage } from 'ai'
import type { OutgoingInteractive, WhatsAppIncomingMessage, WhatsAppWebhookPayload } from '../../services/whatsapp'
import { asc, eq } from 'drizzle-orm'
import { useDb } from '../../db'
import { customers, messages, whatsappOutbox } from '../../db/schema'
import { retryDeadline } from '../../services/delivery-policy'
import { sendOutboxItem } from '../../services/outbox'
import { generateReply } from '../../services/agent'
import { matchesRoute, routeFor, type WhatsAppRoute } from '../../services/whatsapp-routing'
import { markAsRead, verifyWebhookSignature } from '../../services/whatsapp'

// How much recent conversation the agent sees per turn
const HISTORY_LIMIT = 20

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()

  const rawBody = await readRawBody(event)
  const signature = getHeader(event, 'x-hub-signature-256')
  if (!rawBody || !verifyWebhookSignature(rawBody, signature, config.whatsappAppSecret)) {
    console.error('[webhook] rejected: invalid signature (has body: %s, has header: %s)', !!rawBody, !!signature)
    throw createError({ statusCode: 401, statusMessage: 'Invalid signature' })
  }

  let payload: WhatsAppWebhookPayload
  try {
    payload = JSON.parse(rawBody) as WhatsAppWebhookPayload
  }
  catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid webhook JSON' })
  }
  if (!payload || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid webhook payload' })
  }
  const route = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  // Do not log raw webhook payloads: they contain customer phone numbers and messages.
  console.log('[webhook] received event with %d entries', payload.entry?.length ?? 0)

  for (const entry of payload.entry ?? []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== 'messages' || !change.value) {
        continue
      }
      if (!route || !matchesRoute(route, entry.id, change.value.metadata?.phone_number_id)) {
        console.warn('[webhook] ignored message event for unconfigured account')
        continue
      }
      for (const message of Array.isArray(change.value.messages) ? change.value.messages : []) {
        if (!message || typeof message.id !== 'string' || typeof message.from !== 'string') continue
        const contacts = Array.isArray(change.value.contacts) ? change.value.contacts : []
        const contactName = contacts.find(contact => contact.wa_id === message.from)?.profile?.name
        // Never fail the whole webhook over one message: Meta would retry
        // the batch and other customers would get duplicate processing.
        await handleMessage(message, contactName, route).catch(() => {
          console.error('[webhook] message processing failed')
        })
      }
    }
  }

  return { received: true }
})

/** What the agent should read as the customer's words, for text or a tapped option. */
function extractUserContent(message: WhatsAppIncomingMessage): string | null {
  if (message.type === 'text' && message.text?.body) {
    return message.text.body
  }
  if (message.type === 'interactive') {
    const reply = message.interactive?.button_reply ?? message.interactive?.list_reply
    if (reply) {
      return `[Selected: ${reply.title} (id: ${reply.id})]`
    }
  }
  // Carousel quick-reply taps arrive as a plain "button" message
  if (message.type === 'button' && message.button?.text) {
    return `[Selected: ${message.button.text} (id: ${message.button.payload ?? 'unknown'})]`
  }
  return null
}

/** How an interactive message is recorded in history so the model remembers what it offered. */
function describeInteractive(message: OutgoingInteractive) {
  if (message.kind === 'buttons') {
    const photo = message.imageUrl ? '[Product photo]\n' : ''
    return `${photo}${message.text}\n[Buttons: ${message.buttons.map(button => button.title).join(' | ')}]`
  }
  if (message.kind === 'carousel') {
    const names = message.cards.map(card => card.text.split('\n')[0]).join(' | ')
    return `${message.text}\n[Carousel of product cards: ${names}]`
  }
  return `${message.text}\n[Menu "${message.buttonLabel}": ${message.items.map(item => item.title).join(' | ')}]`
}

async function handleMessage(message: WhatsAppIncomingMessage, contactName: string | undefined, route: WhatsAppRoute) {

  // Fire immediately so the customer sees the blue ticks and typing indicator
  // right away; it runs in parallel with the work below (and never throws)
  const readReceipt = markAsRead(message.id)

  const userContent = extractUserContent(message)

  const db = useDb()

  const [customer] = await db.insert(customers)
    .values({ waId: message.from, name: contactName })
    .onConflictDoUpdate({ target: customers.waId, set: contactName ? { name: contactName } : { waId: message.from } })
    .returning()

  // Recording the message first doubles as dedupe: Meta redelivers webhooks
  // it considers unanswered, and the unique wa_message_id rejects the copy.
  const inserted = await db.insert(messages)
    .values({
      customerId: customer!.id,
      role: 'user',
      content: userContent ?? '[Pesan non-teks]',
      waMessageId: message.id,
    })
    .onConflictDoNothing({ target: messages.waMessageId })
    .returning({ id: messages.id })
  if (inserted.length === 0) {
    console.log('[webhook] duplicate delivery skipped')
    await readReceipt
    return
  }

  const history = await db.select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(eq(messages.customerId, customer!.id))
    .orderBy(asc(messages.createdAt), asc(messages.id))
    .then(rows => rows.slice(-HISTORY_LIMIT))

  const reply = userContent ? await generateReply(
    customer!.id,
    history.map(row => ({ role: row.role, content: row.content }) satisfies ModelMessage),
  ) : { text: 'Maaf, saat ini saya hanya dapat membaca pesan teks. 🙏', interactive: [] }

  const historyContent = [
    ...(reply.text ? [reply.text] : []),
    ...reply.interactive.map(describeInteractive),
  ].join('\n')
  const parts = [
    ...(reply.text ? [{ kind: 'text' as const, text: reply.text }] : []),
    ...reply.interactive,
  ]
  const [, queued] = await db.batch([
    db.insert(messages).values({ customerId: customer!.id, role: 'assistant', content: historyContent }),
    db.insert(whatsappOutbox).values(parts.map((part, position) => ({
      inboundId: inserted[0]!.id, customerId: customer!.id, position,
      payload: { ...part, routing: route }, retryUntil: retryDeadline(message.timestamp),
    }))).returning({ id: whatsappOutbox.id }),
  ])
  for (const item of queued) {
    await sendOutboxItem(item.id)
  }
  await readReceipt
}
