import { z } from 'zod'
import { resumeOnboarding } from '../../../services/whatsapp-embedded-signup'
export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.startsWith('application/json')) throw createError({ statusCode: 403, statusMessage: 'Invalid origin' })
  const data = z.object({ id: z.number().int().positive() }).strict().safeParse(await readBody(event))
  if (!data.success) throw createError({ statusCode: 400, statusMessage: 'Invalid ID' })
  return resumeOnboarding(useRuntimeConfig(event), data.data.id)
})
