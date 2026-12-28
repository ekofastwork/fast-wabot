import { eq } from 'drizzle-orm'
import { useDb } from '../db'
import { whatsappConnections } from '../db/schema'
import { routeFor, type WhatsAppRoute } from './whatsapp-routing'

/** Legacy route remains available even if the candidate registry is unavailable. */
export async function getActiveRoutes(includeInactive = false): Promise<WhatsAppRoute[]> {
  const config = useRuntimeConfig()
  const primary = routeFor(config.whatsappBusinessAccountId, config.whatsappPhoneNumberId)
  const routes: WhatsAppRoute[] = primary ? [primary] : []
  if (!config.whatsappAccessToken || !config.whatsappAppSecret) return routes
  try {
    const rows = await useDb().select({ wabaId: whatsappConnections.wabaId, phoneNumberId: whatsappConnections.phoneNumberId })
      .from(whatsappConnections).where(includeInactive ? undefined : eq(whatsappConnections.enabled, true))
    for (const row of rows) {
      const route = routeFor(row.wabaId, row.phoneNumberId)
      if (route && !routes.some(existing => existing.phoneNumberId === route.phoneNumberId)) routes.push(route)
    }
  } catch {
    console.error('[whatsapp-routes] registry unavailable; using configured route only')
  }
  return routes
}
