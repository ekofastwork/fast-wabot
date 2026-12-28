import { and, desc, eq, sql } from 'drizzle-orm'
import { useDb } from '../../../../db'
import { outboxMatchesRoute } from '../../../../services/whatsapp-routing'
import { getActiveRoutes } from '../../../../services/whatsapp-active-routes'
import { whatsappOutbox } from '../../../../db/schema'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  const id = Number(getRouterParam(event, 'id'))
  if (!Number.isSafeInteger(id) || id <= 0) throw createError({ statusCode: 400, statusMessage: 'Invalid customer id' })
  const phone = getQuery(event).phone
  if (phone !== undefined && (typeof phone !== 'string' || (phone !== 'all' && phone !== 'legacy' && !/^\d{5,30}$/.test(phone)))) throw createError({ statusCode: 400, statusMessage: 'Invalid phone filter' })
  const filter = phone === 'legacy' ? sql`${whatsappOutbox.payload}->'routing'->>'phoneNumberId' IS NULL` : typeof phone === 'string' && phone !== 'all' ? sql`${whatsappOutbox.payload}->'routing'->>'phoneNumberId' = ${phone}` : undefined
  const routes = await getActiveRoutes()
  const rows = await useDb().select().from(whatsappOutbox).where(and(eq(whatsappOutbox.customerId, id), filter))
    .orderBy(desc(whatsappOutbox.id)).limit(50)
  return rows.map(row => ({
    id: row.id, text: row.payload.text, status: row.status, attempts: row.attempts,
    errorCode: row.errorCode, updatedAt: row.updatedAt,
    routingMatches: routes.some(route => outboxMatchesRoute(route,row.payload)),
    canRetry: routes.some(route => outboxMatchesRoute(route,row.payload)) && ['failed', 'queued'].includes(row.status) && row.attempts < 3
      && !!row.retryUntil && row.retryUntil.getTime() > Date.now(),
  }))
})
