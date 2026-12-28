import { drainSync } from '../../../services/whatsapp-coexistence-sync'
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.startsWith('application/json')) throw createError({ statusCode: 403, statusMessage: 'Invalid origin' })
  return drainSync(20)
})
