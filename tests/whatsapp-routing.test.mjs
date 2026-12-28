import test from 'node:test'
import assert from 'node:assert/strict'
import { routeFor,matchesRoute,outboxMatchesRoute,findRoute } from '../server/services/whatsapp-routing.ts'
const testRoute=routeFor('1477051987869585','1446764941861101')
const actualRoute=routeFor('1841088763862164','1445884345284058')
test('only exact WABA and phone match',()=>{
  assert.equal(matchesRoute(actualRoute,'1841088763862164','1445884345284058'),true)
  assert.equal(matchesRoute(actualRoute,testRoute.wabaId,testRoute.phoneNumberId),false)
  assert.equal(matchesRoute(actualRoute,actualRoute.wabaId,testRoute.phoneNumberId),false)
  assert.equal(matchesRoute(actualRoute,undefined,actualRoute.phoneNumberId),false)
  assert.equal(matchesRoute(null,actualRoute.wabaId,actualRoute.phoneNumberId),false)
})
test('legacy and other-account jobs cannot be retried',()=>{
  assert.equal(outboxMatchesRoute(actualRoute,{}),false)
  assert.equal(outboxMatchesRoute(actualRoute,{routing:testRoute}),false)
  assert.equal(outboxMatchesRoute(actualRoute,{routing:actualRoute}),true)
})
test('unsafe numeric IDs fail closed',()=>{
  assert.equal(routeFor(Number.MAX_SAFE_INTEGER+1,'123456789'),null)
  assert.deepEqual(routeFor(1841088763862164,1445884345284058),actualRoute)
})

test('multiple active routes match exact WABA and phone; no fallback for unconfigured route',()=>{
  assert.deepEqual(findRoute([testRoute,actualRoute], actualRoute.wabaId, actualRoute.phoneNumberId),actualRoute)
  assert.equal(findRoute([testRoute],actualRoute.wabaId,actualRoute.phoneNumberId),null)
  assert.equal(findRoute([testRoute,actualRoute],testRoute.wabaId,actualRoute.phoneNumberId),null)
  assert.equal(findRoute([actualRoute],undefined,actualRoute.phoneNumberId),null)
})
