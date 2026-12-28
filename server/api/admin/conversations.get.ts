import { count, desc, eq, max } from 'drizzle-orm'
import { useDb } from '../../db'
import { customers, messages } from '../../db/schema'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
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
    .groupBy(customers.id)
    .orderBy(desc(max(messages.createdAt)))
  }
  catch {
    // Do not disclose query text, customer data or database credentials.
    console.error('[conversations] database read failed')
    throw createError({ statusCode: 503, statusMessage: 'Conversation database unavailable' })
  }
})
