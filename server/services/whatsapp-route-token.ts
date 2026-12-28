import { eq } from 'drizzle-orm'
import { useDb } from '../db'
import { whatsappConnections } from '../db/schema'
import { decryptToken } from './whatsapp-token-crypto'

type TokenRow = { wabaId: string, phoneNumberId: string, accessTokenCiphertext: string | null, onboardingStatus: string | null }
export function tokenForConnection(row: TokenRow, config: { whatsappTokenEncryptionKey: string, whatsappAccessToken: string }) {
  if (row.accessTokenCiphertext) return decryptToken(row.accessTokenCiphertext, config.whatsappTokenEncryptionKey, row.wabaId + ':' + row.phoneNumberId)
  if (row.onboardingStatus) throw new Error('Coexistence token unavailable')
  return config.whatsappAccessToken
}
export async function tokenForPhone(phone: string) {
  const config = useRuntimeConfig()
  if (phone === String(config.whatsappPhoneNumberId)) return config.whatsappAccessToken
  const [row] = await useDb().select().from(whatsappConnections).where(eq(whatsappConnections.phoneNumberId, phone)).limit(1)
  if (!row?.enabled) throw new Error('Number is not enabled')
  return tokenForConnection(row, config)
}
