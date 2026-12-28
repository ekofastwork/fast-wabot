import { desc, getTableColumns } from 'drizzle-orm'
import { useDb } from '../../db'
import { whatsappConnections } from '../../db/schema'
import { routeFor } from '../../services/whatsapp-routing'

export default defineEventHandler(async (event) => {
  await requireAdmin(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const config = useRuntimeConfig(event)
  const active = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  try {
    const { accessTokenCiphertext: _secret, ...publicColumns } = getTableColumns(whatsappConnections)
    const candidates = await useDb().select(publicColumns).from(whatsappConnections).orderBy(desc(whatsappConnections.id))
    return { active, candidates, registryReady: true }
  } catch {
    // Keep displaying the existing route even if the add-only migration is not yet applied.
    console.error('[whatsapp-numbers] registry unavailable')
    return { active, candidates: [], registryReady: false }
  }
})

