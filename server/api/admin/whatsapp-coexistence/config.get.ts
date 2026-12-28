import { signupReadiness } from '../../../services/whatsapp-embedded-signup'
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  return signupReadiness(useRuntimeConfig(event), getRequestURL(event).origin)
})
