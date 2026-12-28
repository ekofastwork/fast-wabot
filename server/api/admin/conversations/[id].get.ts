import { and, asc, eq, isNull } from 'drizzle-orm'
import { useDb } from '../../../db'
import { messages } from '../../../db/schema'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isInteger(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid customer id' })
  }
  const phone = getQuery(event).phone
  if (phone !== undefined && (typeof phone !== 'string' || (phone !== 'all' && phone !== 'legacy' && !/^\d{5,30}$/.test(phone)))) throw createError({ statusCode: 400, statusMessage: 'Invalid phone filter' })
  const filter = phone === 'legacy' ? isNull(messages.phoneNumberId) : typeof phone === 'string' && phone !== 'all' ? eq(messages.phoneNumberId, phone) : undefined
  const db = useDb()
  return db.select({
    id: messages.id,
    role: messages.role,
    content: messages.content,
    createdAt: messages.createdAt,
  })
    .from(messages)
    .where(and(eq(messages.customerId, id), filter))
    .orderBy(asc(messages.createdAt), asc(messages.id))
})
