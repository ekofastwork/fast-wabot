import { desc, getTableColumns, sql } from 'drizzle-orm'
import { useDb } from '../../db'
import { whatsappConnections } from '../../db/schema'
import { routeFor } from '../../services/whatsapp-routing'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const config = useRuntimeConfig(event)
  let primaryDisabled = false
  try {
    const state = await useDb().execute(sql`SELECT disabled FROM whatsapp_primary_control WHERE id = 1`)
    primaryDisabled = !!(state.rows?.[0] as { disabled?: boolean } | undefined)?.disabled
  } catch { /* migration not applied */ }
  const active = primaryDisabled ? null : routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  try {
    const { accessTokenCiphertext: _secret, ...publicColumns } = getTableColumns(whatsappConnections)
    const candidates = await useDb().select(publicColumns).from(whatsappConnections).orderBy(desc(whatsappConnections.id))
    return { active, candidates, registryReady: true, primaryDisabled }
  } catch {
    // Keep displaying the existing route even if the add-only migration is not yet applied.
    console.error('[whatsapp-numbers] registry unavailable')
    return { active, candidates: [], registryReady: false, primaryDisabled }
  }
})

