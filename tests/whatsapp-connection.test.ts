import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectWhatsAppConnection, subscribeWhatsAppAccount } from '../server/services/whatsapp-connection.ts'

const cfg = { whatsappBusinessAccountId: '123456', whatsappAppId: '234567', whatsappPhoneNumberId: '345678', whatsappAppSecret: 'fake-secret', whatsappAccessToken: 'fake-token' }
test('verifies target before writing, and checks subscription after', async (t) => {
  let connected = false
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:cfg.whatsappAppId,scopes:['whatsapp_business_management','whatsapp_business_messaging']}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:[{id:cfg.whatsappPhoneNumberId}]})
    if (options.method === 'POST') { connected = true; return Response.json({success:true}) }
    return Response.json({data:connected ? [{whatsapp_business_api_data:{id:cfg.whatsappAppId}}] : []})
  })
  assert.equal((await inspectWhatsAppConnection(cfg)).canSubscribe, true)
  const result = await subscribeWhatsAppAccount(cfg)
  assert.equal(result.verified, true)
  assert.equal(result.changed, true)
})
test('wrong app token cannot subscribe', async (t) => {
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (options.method === 'POST') writes++
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:'999999',scopes:['whatsapp_business_management']}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:[{id:cfg.whatsappPhoneNumberId}]})
    return Response.json({data:[]})
  })
  assert.equal((await subscribeWhatsAppAccount(cfg)).verified, false)
  assert.equal(writes, 0)
})
test('expired and inaccessible Graph data are reported without raw credentials', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({error:{code:190,message:'fake-token'}},{status:400}))
  const result = await inspectWhatsAppConnection(cfg)
  assert.equal(result.canSubscribe,false)
  assert.equal(result.errors.token?.code,190)
  assert.equal(JSON.stringify(result).includes('fake-token'),false)
})

test('sandbox-only phone is recognized for the expected WABA', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:cfg.whatsappAppId,scopes:['whatsapp_business_management'],granular_scopes:[{scope:'whatsapp_business_management',target_ids:[cfg.whatsappBusinessAccountId]}]}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:url.searchParams.has('filtering') ? [{id:cfg.whatsappPhoneNumberId}] : []})
    if (url.pathname.endsWith(cfg.whatsappPhoneNumberId)) return Response.json({id:cfg.whatsappPhoneNumberId})
    return Response.json({data:[]})
  })
  const result = await inspectWhatsAppConnection(cfg)
  assert.equal(result.phoneLinkedNormal,false)
  assert.equal(result.phoneLinkedSandbox,true)
  assert.equal(result.canSubscribe,true)
  assert.deepEqual(result.tokenWabaIds,[cfg.whatsappBusinessAccountId])
})
test('failed sandbox lookup cannot prove that phone is absent', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.searchParams.has('filtering')) return Response.json({error:{code:100}},{status:400})
    return Response.json({data:[]})
  })
  const result = await inspectWhatsAppConnection(cfg)
  assert.equal(result.phoneLinked,null)
  assert.equal(result.canSubscribe,false)
})

test('digit-only runtime config values match string Meta identifiers', async (t) => {
  const numericConfig = { ...cfg, whatsappBusinessAccountId: 1477051987869585, whatsappAppId: 1071610865964354, whatsappPhoneNumberId: 1446764941861101 }
  let connected = false
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:'1071610865964354',scopes:['whatsapp_business_management','whatsapp_business_messaging']}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:[{id:'1446764941861101'}]})
    if (url.pathname.endsWith('1446764941861101')) return Response.json({id:'1446764941861101'})
    if (options.method === 'POST') { assert.ok(url.pathname.endsWith('1477051987869585/subscribed_apps')); connected = true; return Response.json({success:true}) }
    return Response.json({data:connected ? [{whatsapp_business_api_data:{id:'1071610865964354'}}] : []})
  })
  const result = await inspectWhatsAppConnection(numericConfig)
  assert.equal(result.phoneAccessible,true)
  assert.equal(result.phoneLinked,true)
  assert.equal(result.tokenAppMatches,true)
  assert.equal(result.canSubscribe,true)
  assert.equal((await subscribeWhatsAppAccount(numericConfig)).verified,true)
})
test('unsafe numeric runtime IDs are rejected before calling Graph', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({data:[]}) })
  const result = await inspectWhatsAppConnection({...cfg, whatsappPhoneNumberId: Number.MAX_SAFE_INTEGER + 1})
  assert.equal(result.configured,false)
  assert.equal(result.canSubscribe,false)
  assert.equal(calls,0)
})


test('recognizes coexistence only when both fields are confirmed', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.searchParams.get('fields') === 'is_on_biz_app,platform_type') {
      assert.ok(url.pathname.startsWith('/v27.0/'))
      return Response.json({is_on_biz_app:true,platform_type:'CLOUD_API'})
    }
    return Response.json({data:[]})
  })
  const result = await inspectWhatsAppConnection(cfg)
  assert.equal(result.coexistence,true)
  assert.equal(result.businessAppConnected,true)
  assert.equal(result.cloudApi,true)
})
test('ordinary Cloud API number is not coexistence', async (t) => {
  t.mock.method(globalThis,'fetch',async (url:URL) => url.searchParams.get('fields') === 'is_on_biz_app,platform_type' ? Response.json({is_on_biz_app:false,platform_type:'CLOUD_API'}) : Response.json({data:[]}))
  assert.equal((await inspectWhatsAppConnection(cfg)).coexistence,false)
})
test('unsupported coexistence fields do not break existing connection checks', async (t) => {
  t.mock.method(globalThis,'fetch',async (url:URL) => {
    if (url.searchParams.get('fields') === 'is_on_biz_app,platform_type') return Response.json({error:{code:100}},{status:400})
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:cfg.whatsappAppId,scopes:['whatsapp_business_management']}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:[{id:cfg.whatsappPhoneNumberId}]})
    return Response.json({data:[]})
  })
  const result = await inspectWhatsAppConnection(cfg)
  assert.equal(result.coexistence,null)
  assert.equal(result.canSubscribe,true)
  assert.equal(result.errors.coexistence?.code,100)
})

test('v5 onboarding uses Graph v27 for all reads and WABA subscription', async (t) => {
  let subscribed = false
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.ok(url.pathname.startsWith('/v27.0/'), url.pathname)
    if (url.pathname.endsWith('debug_token')) return Response.json({data:{is_valid:true,app_id:cfg.whatsappAppId,scopes:['whatsapp_business_management','whatsapp_business_messaging']}})
    if (url.pathname.endsWith('phone_numbers')) return Response.json({data:[{id:cfg.whatsappPhoneNumberId}]})
    if (url.searchParams.get('fields') === 'is_on_biz_app,platform_type') return Response.json({is_on_biz_app:true,platform_type:'CLOUD_API'})
    if (url.pathname.endsWith(cfg.whatsappPhoneNumberId)) return Response.json({id:cfg.whatsappPhoneNumberId})
    if (options.method === 'POST') { subscribed = true; return Response.json({success:true}) }
    return Response.json({data:subscribed ? [{whatsapp_business_api_data:{id:cfg.whatsappAppId}}] : []})
  })
  const graph = 'https://graph.facebook.com/v27.0'
  const status = await inspectWhatsAppConnection(cfg, graph)
  assert.equal(status.coexistence,true)
  assert.equal(status.phoneLinkedNormal,true)
  assert.equal((await subscribeWhatsAppAccount(cfg,graph)).verified,true)
})
