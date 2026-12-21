import { readFileSync } from 'node:fs'
import { createUber, type UberFetch } from '../src/ubereats.js'

export const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/uber/${n}.json`, import.meta.url), 'utf8'))
export const STORE = 'df8f9cc5-3db4-59e2-9983-d3b8560c967c', ITEM = '83fa5491-dfe9-51f8-bb17-e9a376aa94da', GROUP = '5be3cb63-cc58-51e5-b156-3ae18146a974', LARGE = 'c47997c1-eb9e-502d-8d85-b109715948aa'
const OPS: Record<string, string> = { getSearchSuggestionsV1: 'suggest', getStoreV1: 'store', getMenuItemV1: 'menuitem', getDraftOrdersByEaterUuidV1: 'drafts' }

// A fake Uber: records every op + body, answers from the fixtures. `over` replaces one op's reply.
// A made-up delivery place: a test of the Uber code never relies on a default place.
export const PLACE = { UBER_LAT: '51.5', UBER_LNG: '-0.12' }
export const fakeUber = (over: Record<string, unknown> = {}, env: Record<string, string | undefined> = { UBER_COOKIE: 'sid=secret', ...PLACE }) => {
  const sent: { op: string; body: any; headers: Record<string, string>; url: string }[] = []
  const f: UberFetch = async (url, init) => {
    const op = url.split('/').pop()!.split('?')[0]
    sent.push({ op, body: JSON.parse(init.body), headers: init.headers, url })
    const reply = over[op] ?? (OPS[op] ? fx(OPS[op]) : { status: 'success', data: {} })
    return { ok: true, status: 200, text: async () => JSON.stringify(reply) }
  }
  return { sent, ops: () => sent.map((s) => s.op), u: createUber(f, env) }
}
