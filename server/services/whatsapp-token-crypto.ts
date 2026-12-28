import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
const keyBytes = (key: string) => {
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('Invalid token encryption key')
  return Buffer.from(key, 'hex')
}
export function encryptToken(token: string, key: string, binding: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv)
  cipher.setAAD(Buffer.from(binding))
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return ['v1', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':')
}
export function decryptToken(value: string, key: string, binding: string) {
  const [version, iv, tag, encrypted] = value.split(':')
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Invalid encrypted token')
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(iv, 'hex'))
  decipher.setAAD(Buffer.from(binding))
  decipher.setAuthTag(Buffer.from(tag, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]).toString('utf8')
}
