import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb } from '../../../db'
import { whatsappConnections } from '../../../db/schema'
import { routeFor } from '../../../services/whatsapp-routing'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) {
    throw createError({ statusCode: 403, statusMessage: 'Invalid origin or content type' })
  }
  const id = Number(getRouterParam(event, 'id'))
  if (!z.number().int().positive().safeParse(id).success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid number id' })
  }
  const db = useDb()
  const [row] = await db.select({ id: whatsappConnections.id, phoneNumberId: whatsappConnections.phoneNumberId, enabled: whatsappConnections.enabled })
    .from(whatsappConnections).where(eq(whatsappConnections.id, id)).limit(1)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Number not found' })
  const config = useRuntimeConfig(event)
  const primary = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  if (primary?.phoneNumberId === row.phoneNumberId) {
    throw createError({ statusCode: 409, statusMessage: 'Primary number cannot be deleted here' })
  }
  if (row.enabled) throw createError({ statusCode: 409, statusMessage: 'Disable routing before deleting this number' })
  await db.delete(whatsappConnections).where(eq(whatsappConnections.id, id))
  return { success: true }
})
