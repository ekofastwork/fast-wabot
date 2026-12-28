import { z } from 'zod'
import { useDb } from '../../db'
import { whatsappConnections } from '../../db/schema'
import { inspectWhatsAppConnection } from '../../services/whatsapp-connection'
import { canRegisterCandidate } from '../../services/whatsapp-candidate-policy'
import { routeFor } from '../../services/whatsapp-routing'

const candidateSchema = z.object({
  label: z.string().trim().min(1).max(100),
  wabaId: z.string().regex(/^\d{5,30}$/),
  phoneNumberId: z.string().regex(/^\d{5,30}$/),
}).strict()

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (!getHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) {
    throw createError({ statusCode: 415, statusMessage: 'JSON required' })
  }
  const parsed = candidateSchema.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid candidate identifiers or label' })
  const body = parsed.data
  const config = useRuntimeConfig(event)
  const active = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  if (active?.phoneNumberId === body.phoneNumberId) throw createError({ statusCode: 409, statusMessage: 'Number already active' })
  const status = await inspectWhatsAppConnection({ ...config, whatsappBusinessAccountId: body.wabaId, whatsappPhoneNumberId: body.phoneNumberId })
  if (!canRegisterCandidate(status)) throw createError({ statusCode: 422, statusMessage: 'Meta candidate verification did not pass' })
  let rows
  try {
    rows = await useDb().insert(whatsappConnections).values({ ...body, coexistence: status.coexistence })
      .onConflictDoNothing({ target: whatsappConnections.phoneNumberId }).returning({ id: whatsappConnections.id })
  } catch {
    console.error('[whatsapp-numbers] registry write unavailable')
    throw createError({ statusCode: 503, statusMessage: 'Number registry unavailable' })
  }
  if (!rows.length) throw createError({ statusCode: 409, statusMessage: 'Number already registered' })
  return rows[0]
})

