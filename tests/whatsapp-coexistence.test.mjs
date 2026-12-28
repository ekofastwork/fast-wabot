import test from 'node:test'
import assert from 'node:assert/strict'
import { encryptToken, decryptToken } from '../server/services/whatsapp-token-crypto.ts'
import { normalizeSync } from '../server/services/whatsapp-sync-normalize.ts'
test('tokens are authenticated and route bound', () => {
  const key = 'a'.repeat(64), binding = '12345:67890'
  const encrypted = encryptToken('example-token', key, binding)
  assert.notEqual(encrypted, encryptToken('example-token', key, binding))
  assert.equal(decryptToken(encrypted, key, binding), 'example-token')
  assert.throws(() => decryptToken(encrypted, key, '12345:99999'))
  assert.throws(() => decryptToken(encrypted, 'b'.repeat(64), binding))
})
test('history uses original direction, date and skips unknown peers', () => {
  const value = { metadata: { display_phone_number: '+62811111111' }, history: [{ metadata: { progress: 100 }, threads: [{ id: '62822222222', messages: [
    { id: 'in', from: '62822222222', timestamp: '1700000000', type: 'text', text: {body:'visitor'} },
    { id: 'out', from: '62811111111', timestamp: '1700000001', type: 'image', image: {caption:'caption'} },
    { id: 'unknown', from: '999', timestamp: '1700000000', type:'text' },
  ] }] }] }
  const result = normalizeSync('history', value)
  assert.deepEqual(result.items.map(i => [i.id,i.role,i.content]), [['in','user','visitor'], ['out','assistant','caption']])
  assert.equal(result.progress, 100); assert.equal(result.skipped, 1)
})
test('contacts and echoes exclude unsupported identifiers; declined history recognized', () => {
  assert.equal(normalizeSync('smb_app_state_sync', {state_sync:[{type:'contact',contact:{phone_number:'62822222222',full_name:'A'}},{type:'contact',contact:{user_id:'abc'}}]}).items.length,1)
  assert.equal(normalizeSync('smb_message_echoes',{message_echoes:[{id:'out',to:'62822222222',timestamp:'1700000000',type:'text',text:{body:'HP'}}]}).items[0].role,'assistant')
  assert.equal(normalizeSync('history',{errors:[{code:2593109}]}).declined,true)
})
