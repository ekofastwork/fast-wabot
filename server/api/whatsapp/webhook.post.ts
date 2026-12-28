import type { ModelMessage } from 'ai'
import type { OutgoingInteractive, WhatsAppIncomingMessage, WhatsAppWebhookPayload, WhatsAppDeliveryStatus } from '../../services/whatsapp'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { useDb } from '../../db'
import { customers, messages, whatsappOutbox } from '../../db/schema'
import { retryDeadline } from '../../services/delivery-policy'
import { sendOutboxItem } from '../../services/outbox'
import { generateReply } from '../../services/agent'
import { findRoute, matchesRoute, routeFor, type WhatsAppRoute } from '../../services/whatsapp-routing'
import { getActiveRoutes } from '../../services/whatsapp-active-routes'
import { disconnectWaba, drainSync, enqueueSync } from '../../services/whatsapp-coexistence-sync'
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
  try { payload = JSON.parse(rawBody) as WhatsAppWebhookPayload } catch { throw createError({ statusCode: 400, statusMessage: 'Invalid JSON' }) }
  if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) throw createError({ statusCode: 400, statusMessage: 'Invalid webhook payload' })
  const [routes, knownRoutes] = await Promise.all([getActiveRoutes(), getActiveRoutes(true)])
  const primary = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  // Do not log raw webhook payloads: they contain customer phone numbers and messages.
  console.log('[webhook] received event with %d entries', payload.entry?.length ?? 0)

  for (const entry of payload.entry ?? []) {
    if (!entry || !Array.isArray(entry.changes)) continue
    for (const change of entry.changes) {
      if (!change || !change.value) continue
      if (change.field === 'account_update') {
        const update = change.value as { event?: string, waba_info?: { waba_id?: string } }
        if (update.event === 'PARTNER_REMOVED' && entry.id && (!update.waba_info?.waba_id || update.waba_info.waba_id === entry.id)) await disconnectWaba(entry.id)
        continue
      }
      if (['history', 'smb_app_state_sync', 'smb_message_echoes'].includes(change.field)) {
        const syncRoute = findRoute(knownRoutes, entry.id, change.value.metadata?.phone_number_id)
        if (syncRoute) {
          await enqueueSync(syncRoute, change.field, change.value)
          await drainSync(10).catch(() => console.warn('[coexistence] pending queued events'))
        }
        continue
      }
      if (change.field !== 'messages') continue
      const route = findRoute(knownRoutes, entry.id, change.value.metadata?.phone_number_id)
        ?? findRoute(routes, entry.id, change.value.metadata?.phone_number_id)
      if (!route) {
        console.warn('[webhook] ignored message event for unconfigured account')
        continue
      }
      for (const status of change.value.statuses ?? []) {
        await handleDeliveryStatus(status, route)
      }
      // Disabled routes can still report delivery receipts, but never trigger new replies.
      if (!findRoute(routes, route.wabaId, route.phoneNumberId)) {
        if (change.value.messages?.length) {
          await enqueueSync(route, 'messages', change.value)
          await drainSync(10).catch(() => console.warn('[coexistence] pending queued events'))
        }
        continue
      }
      for (const message of change.value.messages ?? []) {
        const contactName = change.value.contacts?.find(contact => contact.wa_id === message.from)?.profile?.name
        // Never fail the whole webhook over one message: Meta would retry
        // the batch and other customers would get duplicate processing.
        await handleMessage(message, contactName, route, matchesRoute(primary, route.wabaId, route.phoneNumberId)).catch(() => {
          console.error('[webhook] message processing failed')
        })
      }
    }
  }

  return { received: true }
})

/** Only authenticated, route-matching status callbacks can update a known outbound message.
 * Later/duplicate callbacks must not downgrade delivered or read messages.
 * Delivery failures are distinct from synchronous API rejection (no automatic retry).
 */
async function handleDeliveryStatus(event: WhatsAppDeliveryStatus, route: WhatsAppRoute) {
  if (!event || typeof event.id !== 'string' || !event.id) return
  const transitions = {
    sent: { next: 'sent', from: ['accepted'] },
    delivered: { next: 'delivered', from: ['accepted', 'sent', 'delivery_failed'] },
    read: { next: 'read', from: ['accepted', 'sent', 'delivered', 'delivery_failed'] },
    failed: { next: 'delivery_failed', from: ['accepted', 'sent'] },
  } as const
  if (!Object.hasOwn(transitions, event.status)) return
  const transition = transitions[event.status as keyof typeof transitions]
  const rawCode = event.errors?.[0]?.code
  const code = event.status === 'failed' && typeof rawCode === 'number' && Number.isSafeInteger(rawCode) && rawCode > 0 ? rawCode : null
  const db = useDb()
  const match = and(
    eq(whatsappOutbox.graphMessageId, event.id),
    sql`${whatsappOutbox.payload}->'routing'->>'wabaId' = ${route.wabaId}`,
    sql`${whatsappOutbox.payload}->'routing'->>'phoneNumberId' = ${route.phoneNumberId}`,
  )
  // A callback may arrive before the send acknowledgment is stored.
  // Give that write a short opportunity to finish, without logging identifiers.
  for (let attempt = 0; attempt < 3; attempt++) {
    const updated = await db.update(whatsappOutbox)
      .set({ status: transition.next, errorCode: code, updatedAt: new Date() })
      .where(and(match, inArray(whatsappOutbox.status, [...transition.from])))
      .returning({ id: whatsappOutbox.id })
    if (updated.length) {
      console.info('[webhook] delivery %s; Meta code %s', event.status, code ?? 'none')
      return
    }
    const existing = await db.select({ id: whatsappOutbox.id }).from(whatsappOutbox).where(match).limit(1)
    if (existing.length) return // duplicate or out-of-order update
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 500))
  }
  console.warn('[webhook] unmatched delivery %s; Meta code %s', event.status, code ?? 'none')
}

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

async function handleMessage(message: WhatsAppIncomingMessage, contactName: string | undefined, route: WhatsAppRoute, includeLegacy: boolean) {

  // Fire immediately so the customer sees the blue ticks and typing indicator
  // right away; it runs in parallel with the work below (and never throws)
  const readReceipt = markAsRead(message.id, route.phoneNumberId)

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
      wabaId: route.wabaId, phoneNumberId: route.phoneNumberId,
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
     .where(and(eq(messages.customerId, customer!.id), includeLegacy ? or(and(eq(messages.wabaId, route.wabaId), eq(messages.phoneNumberId, route.phoneNumberId)), and(isNull(messages.wabaId), isNull(messages.phoneNumberId))) : and(eq(messages.wabaId, route.wabaId), eq(messages.phoneNumberId, route.phoneNumberId))))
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
    db.insert(messages).values({ customerId: customer!.id, role: 'assistant', content: historyContent, wabaId: route.wabaId, phoneNumberId: route.phoneNumberId }),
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

