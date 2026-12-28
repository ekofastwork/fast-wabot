import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { useDb } from '../../../db'
import { whatsappConnections } from '../../../db/schema'
import { inspectWhatsAppConnection, subscribeWhatsAppAccount } from '../../../services/whatsapp-connection'
import { canRegisterCandidate } from '../../../services/whatsapp-candidate-policy'
import { tokenForConnection } from '../../../services/whatsapp-route-token'
import { routeFor } from '../../../services/whatsapp-routing'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) throw createError({ statusCode: 403, statusMessage: 'Invalid origin or content type' })
  const id = Number(getRouterParam(event, 'id'))
  const parsed = z.object({ enabled: z.boolean() }).strict().safeParse(await readBody(event))
  if (!Number.isSafeInteger(id) || id <= 0 || !parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid number or state' })
  const db = useDb()
  const [row] = await db.select().from(whatsappConnections).where(eq(whatsappConnections.id, id)).limit(1)
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Number not found' })
  const config = useRuntimeConfig(event)
  const primary = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  if (primary?.phoneNumberId === row.phoneNumberId) throw createError({ statusCode: 409, statusMessage: 'Primary number cannot be changed here' })
  if (!parsed.data.enabled) {
    await db.update(whatsappConnections).set({ enabled: false }).where(eq(whatsappConnections.id, id))
    return { enabled: false }
  }
  if (row.onboardingStatus && row.onboardingStatus !== 'connected') throw createError({ statusCode: 409, statusMessage: 'Complete Coexistence onboarding first' })
  const target = { ...config, whatsappAccessToken: tokenForConnection(row, config), whatsappBusinessAccountId: row.wabaId, whatsappPhoneNumberId: row.phoneNumberId }
  const graphBase = row.onboardingStatus ? 'https://graph.facebook.com/v27.0' : undefined
  const status = await inspectWhatsAppConnection(target, graphBase)
  if ((row.onboardingStatus && (status.coexistence !== true || status.phoneLinkedNormal !== true)) || !canRegisterCandidate(status) || Object.values(status.errors).some(error => error?.code === 131031)) throw createError({ statusCode: 422, statusMessage: 'Meta candidate verification did not pass' })
  // Subscribe only when the admin explicitly activates this candidate; never unsubscribe the original WABA.
  if (!status.appSubscribed) {
    const result = await subscribeWhatsAppAccount(target, graphBase)
    if (!result.verified) throw createError({ statusCode: 409, statusMessage: 'WABA webhook subscription not verified' })
  }
  await db.update(whatsappConnections).set({ enabled: true, coexistence: status.coexistence }).where(eq(whatsappConnections.id, id))
  return { enabled: true }
})

