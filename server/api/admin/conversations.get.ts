import { count, desc, eq, isNull, max } from 'drizzle-orm'
import { useDb } from '../../db'
import { customers, messages } from '../../db/schema'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const phone = getQuery(event).phone
  if (phone !== undefined && (typeof phone !== 'string' || (phone !== 'all' && phone !== 'legacy' && !/^\d{5,30}$/.test(phone)))) throw createError({ statusCode: 400, statusMessage: 'Invalid phone filter' })
  const filter = phone === 'legacy' ? isNull(messages.phoneNumberId) : typeof phone === 'string' && phone !== 'all' ? eq(messages.phoneNumberId, phone) : undefined
  try {
    const db = useDb()
    return await db.select({
    id: customers.id,
    waId: customers.waId,
    name: customers.name,
    messageCount: count(messages.id),
    lastMessageAt: max(messages.createdAt),
  })
    .from(customers)
    .leftJoin(messages, eq(messages.customerId, customers.id))
    .where(filter)
    .groupBy(customers.id)
    .orderBy(desc(max(messages.createdAt)))
  }
  catch {
    // Do not disclose query text, customer data or database credentials.
    console.error('[conversations] database read failed')
    throw createError({ statusCode: 503, statusMessage: 'Conversation database unavailable' })
  }
})
