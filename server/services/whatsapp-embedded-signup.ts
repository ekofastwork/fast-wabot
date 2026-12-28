import { and, eq, isNull } from 'drizzle-orm'
import { useDb } from '../db'
import { whatsappConnections } from '../db/schema'
import { inspectWhatsAppConnection, subscribeWhatsAppAccount } from './whatsapp-connection'
import { canRegisterCandidate } from './whatsapp-candidate-policy'
import { encryptToken } from './whatsapp-token-crypto'
import { tokenForConnection } from './whatsapp-route-token'

const graphBase = 'https://graph.facebook.com/v27.0'
const graph = graphBase + '/'
const requiredFields = ['messages', 'account_update', 'history', 'smb_app_state_sync', 'smb_message_echoes']
const validId = (value: unknown) => /^\d{5,30}$/.test(String(value ?? ''))
type Config = ReturnType<typeof useRuntimeConfig>
type GraphResponse = { access_token?: string, request_id?: string, error?: { code?: number }, data?: { object?: string, active?: boolean, callback_url?: string, fields?: (string | {name?: string})[] }[] }

async function request(path: string, token?: string, query?: Record<string, string>, body?: Record<string, string>) {
  const url = new URL(graph + path)
  for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value)
  try {
    const res = await fetch(url, { method: body ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) })
    const data = await res.json() as GraphResponse
    return { ok: res.ok && !data.error, data, uncertain: false }
  } catch { return { ok: false, data: null, uncertain: true } }
}

export async function signupReadiness(config: Config, origin: string) {
  const appId = String(config.whatsappAppId), configId = String(config.whatsappEmbeddedSignupConfigId)
  const configured = validId(appId) && validId(configId) && !!config.whatsappAppSecret && /^[a-f0-9]{64}$/i.test(config.whatsappTokenEncryptionKey)
  if (!configured) return { appId, configId, configured, ready: false, missingFields: requiredFields, callbackMatches: false }
  const result = await request(appId + '/subscriptions', appId + '|' + config.whatsappAppSecret)
  const sub = result.data?.data?.find(item => item.object === 'whatsapp_business_account' && item.active !== false)
  const fields = (sub?.fields ?? []).map(field => typeof field === 'string' ? field : field.name)
  const missingFields = requiredFields.filter(field => !fields.includes(field))
  const callbackMatches = sub?.callback_url === origin + '/api/whatsapp/webhook'
  return { appId, configId, configured, ready: result.ok && callbackMatches && !missingFields.length, missingFields, callbackMatches }
}

type Inspection = Awaited<ReturnType<typeof inspectWhatsAppConnection>>
function verificationIssues(status: Inspection) {
  const checks = [
    ['token valid', status.tokenValid, status.errors.token],
    ['app ID', status.tokenAppMatches, status.errors.token],
    ['izin pengelolaan', status.managementPermission, status.errors.token],
    ['izin pesan', status.messagingPermission, status.errors.token],
    ['nomor dalam WABA', status.phoneLinkedNormal, status.errors.phones],
    ['akses nomor', status.phoneAccessible, status.errors.phoneDetails],
    ['WhatsApp Business App', status.businessAppConnected, status.errors.coexistence],
    ['Cloud API', status.cloudApi, status.errors.coexistence],
  ] as const
  return checks.filter(([, value]) => value !== true).map(([label, value, error]) =>
    label + ': ' + (value === false ? 'tidak' : 'belum diketahui') + (error?.code ? ' (Meta ' + error.code + ')' : ''))
}
function fullyVerified(status: Inspection) {
  return canRegisterCandidate(status) && status.coexistence === true && status.phoneLinkedNormal === true
}
function canRetainToken(status: Inspection) {
  return status.configured && status.tokenValid === true && status.tokenAppMatches === true
    && status.managementPermission === true && status.messagingPermission === true
}
function verificationNotice(status: Inspection) {
  return 'Verifikasi Meta tertunda: ' + verificationIssues(status).join('; ')
}

export async function onboardNumber(config: Config, code: string, wabaId: string, phoneNumberId: string, origin: string) {
  const db = useDb()
  if (phoneNumberId === String(config.whatsappPhoneNumberId)) throw createError({ statusCode: 409, statusMessage: 'Nomor utama tidak boleh ditimpa' })
  const [existing] = await db.select({ id: whatsappConnections.id }).from(whatsappConnections).where(eq(whatsappConnections.phoneNumberId, phoneNumberId)).limit(1)
  if (existing) throw createError({ statusCode: 409, statusMessage: 'Nomor sudah tersimpan; koneksi lama tidak ditimpa' })
  const readiness = await signupReadiness(config, origin)
  if (!readiness.ready) throw createError({ statusCode: 409, statusMessage: 'Webhook Meta belum lengkap atau callback berbeda' })
  const exchange = await request('oauth/access_token', undefined, { client_id: String(config.whatsappAppId), client_secret: config.whatsappAppSecret, code })
  const token = exchange.data?.access_token
  if (!exchange.ok || !token) throw createError({ statusCode: 422, statusMessage: 'Meta menolak kode otorisasi; ulangi Signup' })
  const target = { ...config, whatsappAccessToken: token, whatsappBusinessAccountId: wabaId, whatsappPhoneNumberId: phoneNumberId }
  const inspection = await inspectWhatsAppConnection(target, graphBase)
  if (!canRetainToken(inspection)) {
    console.warn('[coexistence] authorization validation failed', verificationIssues(inspection))
    throw createError({ statusCode: 422, statusMessage: verificationNotice(inspection) })
  }
  const verified = fullyVerified(inspection)
  // Persist the authorized token while disabled, even when asset propagation is delayed.
  // Never subscribe, import, or enable routing before every asset check succeeds.
  if (!verified) console.warn('[coexistence] asset verification pending', verificationIssues(inspection))
  const [row] = await db.insert(whatsappConnections).values({
    label: 'WhatsApp Business ' + phoneNumberId, wabaId, phoneNumberId, coexistence: verified ? true : null, enabled: false,
    accessTokenCiphertext: encryptToken(token, config.whatsappTokenEncryptionKey, wabaId + ':' + phoneNumberId),
    onboardingStatus: verified ? 'verified' : 'pending_verification',
  }).onConflictDoNothing({ target: whatsappConnections.phoneNumberId }).returning({ id: whatsappConnections.id })
  if (!row) throw createError({ statusCode: 409, statusMessage: 'Nomor sudah tersimpan' })
  if (!verified) return { id: row.id, onboardingStatus: 'pending_verification', verificationIssues: verificationIssues(inspection) }
  return resumeOnboarding(config, row.id)
}

export async function resumeOnboarding(config: Config, id: number) {
  const db = useDb()
  const [row] = await db.select().from(whatsappConnections).where(eq(whatsappConnections.id, id)).limit(1)
  if (!row?.accessTokenCiphertext || !row.onboardingStatus || row.onboardingStatus === 'disconnected') throw createError({ statusCode: 404, statusMessage: 'Koneksi Coexistence tidak ditemukan' })
  const target = { ...config, whatsappAccessToken: tokenForConnection(row, config), whatsappBusinessAccountId: row.wabaId, whatsappPhoneNumberId: row.phoneNumberId }
  if (row.onboardingStatus === 'pending_verification') {
    const inspection = await inspectWhatsAppConnection(target, graphBase)
    if (!fullyVerified(inspection)) return { id, onboardingStatus: 'pending_verification', verificationIssues: verificationIssues(inspection) }
    await db.update(whatsappConnections).set({ onboardingStatus: 'verified', coexistence: true }).where(and(eq(whatsappConnections.id, id), eq(whatsappConnections.onboardingStatus, 'pending_verification')))
  }
  if (row.onboardingStatus !== 'connected') {
    const sub = await subscribeWhatsAppAccount(target, graphBase)
    if (!sub.verified) return { id, onboardingStatus: 'verified', contactsSyncStatus: row.contactsSyncStatus, historySyncStatus: row.historySyncStatus }
    await db.update(whatsappConnections).set({ onboardingStatus: 'connected' }).where(and(eq(whatsappConnections.id, id), eq(whatsappConnections.onboardingStatus, 'verified')))
  }
  // Meta allows each initial sync only once. Persist a claim BEFORE the network call.
  // An ambiguous response is never retried automatically.
  for (const kind of ['smb_app_state_sync', 'history'] as const) {
    const isHistory = kind === 'history'
    const column = isHistory ? whatsappConnections.historySyncStatus : whatsappConnections.contactsSyncStatus
    const claimed = await db.update(whatsappConnections)
      .set(isHistory ? { historySyncStatus: 'requesting' } : { contactsSyncStatus: 'requesting' })
      .where(and(eq(whatsappConnections.id, id), eq(whatsappConnections.onboardingStatus, 'connected'), isNull(column))).returning({ id: whatsappConnections.id })
    if (!claimed.length) continue
    const result = await request(row.phoneNumberId + '/smb_app_data', target.whatsappAccessToken, undefined, { messaging_product: 'whatsapp', sync_type: kind })
    const status = result.ok && result.data?.request_id ? 'accepted' : result.uncertain ? 'unknown' : 'rejected'
    // A webhook can arrive before the HTTP response; never downgrade received progress.
    await db.update(whatsappConnections).set(isHistory ? { historySyncStatus: status } : { contactsSyncStatus: status })
      .where(and(eq(whatsappConnections.id, id), eq(column, 'requesting')))
    if (result.data?.request_id) await db.update(whatsappConnections).set(isHistory ? { historyRequestId: result.data.request_id } : { contactsRequestId: result.data.request_id }).where(eq(whatsappConnections.id, id))
  }
  const [updated] = await db.select({ id: whatsappConnections.id, onboardingStatus: whatsappConnections.onboardingStatus, contactsSyncStatus: whatsappConnections.contactsSyncStatus, historySyncStatus: whatsappConnections.historySyncStatus }).from(whatsappConnections).where(eq(whatsappConnections.id, id))
  return updated
}
