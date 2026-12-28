import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canRegisterCandidate } from '../server/services/whatsapp-candidate-policy.ts'
const good = { configured: true, tokenValid: true, tokenAppMatches: true, managementPermission: true, messagingPermission: true, phoneAccessible: true, phoneLinked: true }
test('fully verified candidate can be registered', () => assert.equal(canRegisterCandidate(good), true))
for (const key of Object.keys(good) as (keyof typeof good)[]) {
  test('rejects failed verification: ' + key, () => assert.equal(canRegisterCandidate({ ...good, [key]: false }), false))
  if (key !== 'configured') test('rejects inconclusive verification: ' + key, () => assert.equal(canRegisterCandidate({ ...good, [key]: null }), false))
}
