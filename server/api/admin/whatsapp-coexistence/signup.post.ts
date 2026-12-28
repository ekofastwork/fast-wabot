import { z } from 'zod'
import { onboardNumber } from '../../../services/whatsapp-embedded-signup'
const schema = z.object({ code: z.string().min(1).max(4096), wabaId: z.string().regex(/^\d{5,30}$/), phoneNumberId: z.string().regex(/^\d{5,30}$/) }).strict()
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.startsWith('application/json')) throw createError({ statusCode: 403, statusMessage: 'Invalid origin' })
  const parsed = schema.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid signup result' })
  const { code, wabaId, phoneNumberId } = parsed.data
  return onboardNumber(useRuntimeConfig(event), code, wabaId, phoneNumberId, getRequestURL(event).origin)
})
