import test from 'node:test'
import assert from 'node:assert/strict'

globalThis.location = new URL('https://sillage.invalid/')
globalThis.sessionStorage = {
  getItem: key => key === 'sillage.spotify.session'
    ? JSON.stringify({link: 'offline-link', access: 'test-only', expires: Date.now() + 3600000})
    : null
}
Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {getItem: () => 'offline-link'}})
const {playlists, playlistCount, loadTracks} = await import('../dist/spotify.js')
const item = {item: {id:'track', uri:'spotify:track:track', duration_ms:125000}}

function fixture(...pages) {
  const calls = []
  globalThis.fetch = async (url, opts) => {
    const {pathname, search} = new URL(url)
    calls.push(pathname + search)
    assert.equal(opts.cache, 'no-store')
    assert.equal(opts.method, 'GET')
    const page = pages.shift()
    return page instanceof Response ? page : Response.json(page)
  }
  return calls
}

test('a stale zero summary is verified against the items endpoint, and the next opening reads fresh data', async () => {
  const calls = fixture(
    {items:[{id:'p4', items:{total:0}, snapshot_id:'rev1'}]},
    {total:2, items:[item], next:'page2'},
    {items:[{id:'p4', items:{total:3}, snapshot_id:'rev2'}]}
  )
  const [first] = await playlists()
  assert.equal(first.total, null)
  assert.equal(await playlistCount(first.id), 2)
  const [second] = await playlists()
  assert.equal(second.total, 3)
  assert.notEqual(first.snapshot, second.snapshot)
  assert.deepEqual(calls, [
    '/v1/me/playlists?limit=50&offset=0',
    '/v1/playlists/p4/items?limit=1',
    '/v1/me/playlists?limit=50&offset=0'
  ])
})

test('unknown, contradictory, empty, and unavailable counts stay distinct', async () => {
  fixture(
    {items:[{id:'p4'}, {id:'p5',tracks:{total:74}}]},
    {items:[item], next:'more', total:0},
    {items:[], next:null, total:0},
    {items:[item], next:null},
    new Response(null, {status:403})
  )
  assert.deepEqual((await playlists()).map(p=>p.total), [null, 74])
  assert.equal(await playlistCount('p4'), null)
  assert.equal(await playlistCount('empty'), 0)
  assert.equal(await playlistCount('one'), 1)
  await assert.rejects(playlistCount('private'), {status:403})
})

test('fully loaded playlist size includes unavailable entries omitted from playback', async () => {
  fixture({items:[item, {item:null}], total:0, next:null})
  let raw
  const tracks = await loadTracks('p4', n=>{ raw = n })
  assert.equal(tracks.length, 1)
  assert.equal(raw, 2)
})

test('count checks respect Spotify rate limits and do not retry during cooldown', async () => {
  const calls = fixture(new Response(null, {status:429, headers:{'Retry-After':'60'}}))
  await assert.rejects(playlistCount('one'), {status:429})
  await assert.rejects(playlistCount('two'), {status:429})
  assert.equal(calls.length, 1)
})
