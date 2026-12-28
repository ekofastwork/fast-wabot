import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm'
import { useDb } from '../db'
import { customers, whatsappOutbox } from '../db/schema'
import { classifyGraphError } from './delivery-policy'
import { findRoute } from './whatsapp-routing'
import { getActiveRoutes } from './whatsapp-active-routes'
import { sendInteractive, sendTextMessage } from './whatsapp'

export async function sendOutboxItem(id: number, retry = false) {
  const db = useDb()
  const [pending] = await db.select({ payload: whatsappOutbox.payload }).from(whatsappOutbox).where(eq(whatsappOutbox.id, id)).limit(1)
  if (!pending) return null
  const route = findRoute(await getActiveRoutes(), pending.payload.routing?.wabaId, pending.payload.routing?.phoneNumberId)
  if (!route) return null
  const [item] = await db.update(whatsappOutbox)
    .set({ status: 'sending', attempts: sql`${whatsappOutbox.attempts} + 1`, updatedAt: new Date(), errorCode: null })
    .where(and(eq(whatsappOutbox.id, id),
      retry ? inArray(whatsappOutbox.status, ['failed', 'queued']) : eq(whatsappOutbox.status, 'queued'),
      lt(whatsappOutbox.attempts, 3),
      sql`${whatsappOutbox.payload}->'routing'->>'wabaId' = ${route.wabaId}`,
      sql`${whatsappOutbox.payload}->'routing'->>'phoneNumberId' = ${route.phoneNumberId}`,
      ...(retry ? [gt(whatsappOutbox.retryUntil, new Date())] : [])))
    .returning()
  if (!item) return null

  let result: { status: 'accepted' | 'failed' | 'unknown', graphMessageId?: string, errorCode?: number | null }
  try {
    const [customer] = await db.select({ waId: customers.waId }).from(customers).where(eq(customers.id, item.customerId))
    if (!customer) throw new Error('Customer missing')
    const response = item.payload.kind === 'text'
      ? await sendTextMessage(customer.waId, item.payload.text, route.phoneNumberId)
      : await sendInteractive(customer.waId, item.payload, route.phoneNumberId)
    const id = response?.messages?.[0]?.id
    result = typeof id === 'string' && id ? { status: 'accepted', graphMessageId: id } : { status: 'unknown' }
  }
  catch (error) {
    result = classifyGraphError(error)
  }
  // If this write itself fails the durable status remains 'sending'. An
  // administrator must investigate rather than blind-retry an ambiguous send.
  await db.update(whatsappOutbox).set({ ...result, updatedAt: new Date() }).where(eq(whatsappOutbox.id, id))
  return { status: result.status }
}
