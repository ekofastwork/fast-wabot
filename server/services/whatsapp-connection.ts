type GraphError = { httpStatus: number | null, code: number | null }
type GraphResult<T> = { ok: true, value: T } | { ok: false, error: GraphError }
type GraphList<T> = { data?: T[], paging?: { next?: string } }
type CoexistencePhone = { is_on_biz_app?: boolean, platform_type?: string }
type Subscription = { id?: string, whatsapp_business_api_data?: { id?: string } }
type TokenData = { app_id?: string, is_valid?: boolean, expires_at?: number, scopes?: string[], granular_scopes?: {scope?: string, target_ids?: (string | number)[]}[], error?: { code?: number } }
type ConnectionConfig = { whatsappBusinessAccountId: string | number, whatsappAppId: string | number, whatsappPhoneNumberId: string | number, whatsappAppSecret: string, whatsappAccessToken: string }
const graph = 'https://graph.facebook.com/v23.0'
const numericId = (value: string) => /^\d{5,30}$/.test(value)
// Nuxt runtime environment overrides may deserialize digit-only IDs as
// numbers. Normalize once and never accept an unsafe numeric identifier.
const normalizeId = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return ''
}
const numericCode = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? value : null

// No raw response bodies, authorization headers, secret values or URL queries
// are returned to the admin or logged.
async function graphRequest<T>(path: string, token: string, method: 'GET' | 'POST' = 'GET', query?: Record<string, string>, graphBase = graph): Promise<GraphResult<T>> {
  const url = new URL(graphBase + '/' + path)
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
  try {
    const response = await fetch(url, {
      method, headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload || payload.error) {
      return { ok: false, error: { httpStatus: response.status, code: numericCode(payload?.error?.code) } }
    }
    return { ok: true, value: payload as T }
  }
  catch {
    return { ok: false, error: { httpStatus: null, code: null } }
  }
}

function containsId<T>(result: GraphResult<GraphList<T>>, matches: (item: T) => boolean): boolean | null {
  if (!result.ok || !Array.isArray(result.value.data)) return null
  if (result.value.data.some(matches)) return true
  // Do not report a definitive absence if there are unexamined pages.
  return result.value.paging?.next ? null : false
}

export async function inspectWhatsAppConnection(config: ConnectionConfig, graphBase = graph) {
  const wabaId = normalizeId(config.whatsappBusinessAccountId)
  const appId = normalizeId(config.whatsappAppId)
  const phoneNumberId = normalizeId(config.whatsappPhoneNumberId)
  const configured = numericId(wabaId) && numericId(appId) && numericId(phoneNumberId)
    && Boolean(config.whatsappAccessToken && config.whatsappAppSecret)
  const unavailable = { ok: false as const, error: { httpStatus: null, code: null } }
  const [debug, phones, sandboxPhones, phoneDetails, subscriptions, coexistencePhone] = configured ? await Promise.all([
    graphRequest<{ data?: TokenData }>('debug_token', appId + '|' + config.whatsappAppSecret, 'GET', { input_token: config.whatsappAccessToken }, graphBase),
    graphRequest<GraphList<{ id?: string }>>(wabaId + '/phone_numbers', config.whatsappAccessToken, 'GET', { fields: 'id', limit: '100' }, graphBase),
    graphRequest<GraphList<{ id?: string }>>(wabaId + '/phone_numbers', config.whatsappAccessToken, 'GET', {
      fields: 'id', limit: '100',
      filtering: JSON.stringify([{ field: 'account_mode', operator: 'EQUAL', value: 'SANDBOX' }]),
    }, graphBase),
    graphRequest<{ id?: string }>(phoneNumberId, config.whatsappAccessToken, 'GET', { fields: 'id' }, graphBase),
    graphRequest<GraphList<Subscription>>(wabaId + '/subscribed_apps', config.whatsappAccessToken, 'GET', undefined, graphBase),
    graphRequest<CoexistencePhone>(phoneNumberId, config.whatsappAccessToken, 'GET', { fields: 'is_on_biz_app,platform_type' }, 'https://graph.facebook.com/v27.0'),
  ]) : [unavailable, unavailable, unavailable, unavailable, unavailable, unavailable] as const
  const token = debug.ok ? debug.value.data : undefined
  const tokenValid = typeof token?.is_valid === 'boolean' ? token.is_valid : null
  const tokenAppMatches = token?.app_id ? normalizeId(token.app_id) === appId : null
  const managementPermission = Array.isArray(token?.scopes) ? token.scopes.includes('whatsapp_business_management') : null
  const messagingPermission = Array.isArray(token?.scopes) ? token.scopes.includes('whatsapp_business_messaging') : null
  const isPhone = (item: {id?: string}) => normalizeId(item?.id) === phoneNumberId
  const phoneLinkedNormal = containsId(phones, isPhone)
  const phoneLinkedSandbox = containsId(sandboxPhones, isPhone)
  const phoneLinked = phoneLinkedNormal === true || phoneLinkedSandbox === true ? true
    : phoneLinkedNormal === false && phoneLinkedSandbox === false ? false : null
  const phoneAccessible = phoneDetails.ok && phoneDetails.value.id ? normalizeId(phoneDetails.value.id) === phoneNumberId : null
  const phoneIds = (result: GraphResult<GraphList<{id?: string}>>) =>
    result.ok && Array.isArray(result.value.data) ? result.value.data.map(item => normalizeId(item?.id)).filter(numericId) : []
  const availablePhoneIds = [...new Set([...phoneIds(phones), ...phoneIds(sandboxPhones)])]
  const tokenWabaIds = [...new Set((Array.isArray(token?.granular_scopes) ? token.granular_scopes : [])
    .filter(scope => scope?.scope === 'whatsapp_business_management' || scope?.scope === 'whatsapp_business_messaging')
    .flatMap(scope => Array.isArray(scope.target_ids) ? scope.target_ids.map(normalizeId).filter(numericId) : []))]
  const appSubscribed = containsId<Subscription>(subscriptions, item => normalizeId(item?.whatsapp_business_api_data?.id ?? item?.id) === appId)
  const businessAppConnected = coexistencePhone.ok && typeof coexistencePhone.value.is_on_biz_app === 'boolean' ? coexistencePhone.value.is_on_biz_app : null
  const cloudApi = coexistencePhone.ok && typeof coexistencePhone.value.platform_type === 'string' ? coexistencePhone.value.platform_type === 'CLOUD_API' : null
  const coexistence = businessAppConnected === null || cloudApi === null ? null : businessAppConnected && cloudApi
  const canSubscribe = configured && tokenValid === true && tokenAppMatches === true
    && managementPermission === true && phoneLinked === true && appSubscribed === false
  return {
    wabaId, appId, phoneNumberId, configured, tokenValid, tokenAppMatches, managementPermission, messagingPermission,
    phoneLinked, phoneLinkedNormal, phoneLinkedSandbox, phoneAccessible, availablePhoneIds, tokenWabaIds, appSubscribed, canSubscribe,
    businessAppConnected, cloudApi, coexistence,
    expiresAt: typeof token?.expires_at === 'number' && token.expires_at > 0 ? token.expires_at : null,
    errors: {
      token: debug.ok ? (token?.error ? { httpStatus: null, code: numericCode(token.error.code) } : null) : debug.error,
      phones: phones.ok ? null : phones.error,
      sandboxPhones: sandboxPhones.ok ? null : sandboxPhones.error,
      phoneDetails: phoneDetails.ok ? null : phoneDetails.error,
      subscriptions: subscriptions.ok ? null : subscriptions.error,
      coexistence: coexistencePhone.ok ? null : coexistencePhone.error,
    },
  }
}

export async function subscribeWhatsAppAccount(config: ConnectionConfig, graphBase = graph) {
  const before = await inspectWhatsAppConnection(config, graphBase)
  if (before.appSubscribed === true) return { changed: false, verified: true, status: before, error: null }
  if (!before.canSubscribe) return { changed: false, verified: false, status: before, error: null }
  // Only subscribe the configured WABA with a verified token for this app.
  // Do not override the callback URL or unsubscribe other apps.
  const result = await graphRequest<{ success?: boolean }>(before.wabaId + '/subscribed_apps', config.whatsappAccessToken, 'POST', undefined, graphBase)
  if (!result.ok) return { changed: false, verified: false, status: before, error: result.error }
  const after = await inspectWhatsAppConnection(config, graphBase)
  return { changed: result.value.success === true, verified: after.appSubscribed === true, status: after, error: null }
}
