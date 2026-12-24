import test, {beforeEach} from 'node:test'
import assert from 'node:assert/strict'

// Run the actual HTTP client entirely against in-memory browser, storage and fetch fixtures.
const storage = new Map()
const requests = []
const replies = []
const fake = 'offline-test-only'
Object.defineProperty(globalThis, 'location', {configurable: true, value: new URL('https://sillage.invalid/')})
Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
}})
globalThis.fetch = async (url, options) => {
  requests.push({url: new URL(url), ...options})
  if (!replies.length) throw new Error('Unexpected request in offline test')
  return replies.shift()
}
const {api, playlists, loadTracks} = await import('../dist/spotify.js')
beforeEach(() => {
  requests.length = replies.length = 0
  storage.clear()
  sessionStorage.setItem('sillage.spotify.session', JSON.stringify({
    access: fake, refresh: 'offline-refresh-fixture', expires: Date.now() + 3600000
  }))
})

const playBody = {context_uri: 'spotify:playlist:fixture', offset: {position: 1}, position_ms: 77000}
for (const [command, query, payload] of [
  ['transfer', '', {device_ids:['phone'], play:false}],
  ['seek', '?position_ms=77000&device_id=phone', undefined],
  ['play', '?device_id=phone', playBody]
]) {
  for (const [status, response, name] of [
    [204, null, 'empty'],
    [200, 'OK', 'plain-text'],
    [200, ' \t\r\n', 'whitespace'],
    [202, 'Accepted', 'pending']
  ]) {
    test(command + ' accepts a ' + status + ' ' + name + ' acknowledgement without repeating the write', async () => {
      replies.push(new Response(response, {status}))
      const path = command === 'transfer' ? '/me/player' : '/me/player/' + command + query
      await api(path, 'PUT', payload)
      assert.equal(requests.length, 1)
      const req = requests[0]
      assert.equal(req.method, 'PUT')
      assert.equal(req.url.href, 'https://api.spotify.com/v1' + path)
      assert.equal(req.headers.Authorization, 'Bearer ' + fake)
      assert.equal(req.body, JSON.stringify(payload))
    })
  }
}

for (const [status, body] of [[403, 'Forbidden'], [404, '{"error":{"status":404}}'], [401, 'Unauthorized']]) {
  test('HTTP ' + status + ' remains an error and does not replay the command', async () => {
    replies.push(new Response(body, {status}))
    await assert.rejects(api('/me/player/play?device_id=phone', 'PUT', playBody), {status})
    assert.equal(requests.length, 1)
  })
}

test('invalid JSON on a successful playlist GET still fails', async () => {
  replies.push(new Response('{"items":[', {status:200, headers:{'Content-Type':'application/json'}}))
  await assert.rejects(api('/me/playlists'))
  assert.equal(requests.length, 1)
})
test('player state reads still return parsed data after a plain-text command acknowledgement', async () => {
  const snapshot = {device:{id:'phone'}, item:{uri:'spotify:track:second'}, is_playing:true, progress_ms:77321}
  replies.push(new Response('OK'), Response.json(snapshot))
  await api('/me/player/seek?position_ms=77000&device_id=phone', 'PUT')
  assert.deepEqual(await api('/me/player'), snapshot)
  assert.deepEqual(requests.map(r => r.method), ['PUT', 'GET'])
})
test('playlists are paginated using the original offset and support both count fields', async () => {
  const items = Array.from({length:50}, (_, i) => ({id:'list' + i, name:'List ' + i, items:{total:i}}))
  replies.push(Response.json({items, total:51, next:'https://api.spotify.com/v1/me/playlists?offset=50'}),
    Response.json({items:[{id:'last', name:'Last', tracks:{total:74}}], total:51, next:null}))
  const result = await playlists()
  assert.equal(result.length, 51)
  assert.equal(result[49].total, 49)
  assert.equal(result[50].total, 74)
  assert.deepEqual(requests.map(r => r.url.searchParams.get('offset')), ['0', '50'])
})
test('skipped files do not shift playlist offsets, including duplicates on the second page', async () => {
  const track = {id:'sample', uri:'spotify:track:sample', name:'Fixture', duration_ms:121000}
  const items = Array.from({length:50}, () => ({item:null}))
  items[2] = {item:track}
  items[3] = {item:track, is_local:true}
  replies.push(Response.json({items, total:52, next:'https://api.spotify.com/v1/playlists/fixture/items?offset=50'}),
    Response.json({items:[{item:{...track, is_playable:false}}, {track}], total:52, next:null}))
  const result = await loadTracks('fixture')
  assert.deepEqual(result.map(t => [t.uri, t.position]), [[track.uri,2],[track.uri,51]])
  assert.deepEqual(requests.map(r => r.url.pathname), Array(2).fill('/v1/playlists/fixture/items'))
})
test('transient non-JSON playback state is unavailable, the next state is usable',async()=>{
 replies.push(new Response('OK'), Response.json({is_playing:true,progress_ms:77000}))
 assert.equal(await api('/me/player'),null)
 assert.equal((await api('/me/player')).progress_ms,77000)
})
