export type WhatsAppRoute = { wabaId: string, phoneNumberId: string }
function id(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) value = String(value)
  return typeof value === 'string' && /^\d{5,30}$/.test(value) ? value : null
}
export function routeFor(configuredWaba: unknown, configuredPhone: unknown): WhatsAppRoute | null {
  const wabaId=id(configuredWaba), phoneNumberId=id(configuredPhone)
  return wabaId && phoneNumberId ? { wabaId,phoneNumberId } : null
}
export function matchesRoute(route: WhatsAppRoute | null, waba: unknown, phone: unknown): boolean {
  return !!route && route.wabaId === id(waba) && route.phoneNumberId === id(phone)
}
export function outboxMatchesRoute(route: WhatsAppRoute | null, payload: { routing?: WhatsAppRoute } | null | undefined): boolean {
  return matchesRoute(route,payload?.routing?.wabaId,payload?.routing?.phoneNumberId)
}

export function findRoute(routes: readonly WhatsAppRoute[], waba: unknown, phone: unknown): WhatsAppRoute | null {
  return routes.find(route => matchesRoute(route, waba, phone)) ?? null
}
