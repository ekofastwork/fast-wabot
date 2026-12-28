import { sql } from 'drizzle-orm'
import { useDb } from '../../db'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (getHeader(event, 'origin') !== getRequestURL(event).origin || !getHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) {
    throw createError({ statusCode: 403, statusMessage: 'Invalid origin or content type' })
  }
  try {
    await useDb().execute(sql`INSERT INTO whatsapp_primary_control (id, disabled) VALUES (1, true) ON CONFLICT (id) DO UPDATE SET disabled = true`)
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'Primary control migration required' })
  }
  return { success: true, disabled: true }
})
