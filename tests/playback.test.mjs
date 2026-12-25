import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// The production module runs unchanged. Only its network boundary and the
// browser's Spotify SDK are replaced. No credentials, account or audio needed.
const spotifyDouble = 'data:text/javascript,' + encodeURIComponent(`
  export const api = (...args) => globalThis.sillageTest.api(...args)
  export const token = async () => 'test-only'
`)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\/spotify\.js(?:\?.*)?$/.test(specifier)) {
      return { shortCircuit: true, url: spotifyDouble }
    }
    return nextResolve(specifier, context)
  },
})

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1'
const desktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36'
const song = {
  id: '0123456789ABCDEFGHIJKL', uri: 'spotify:track:0123456789ABCDEFGHIJKL',
  title: 'Seven Nation Army', name: 'Seven Nation Army', artist: 'The White Stripes',
  duration: 232, position: 6,
}
const localId = 'safari-local-device'
const elsewhere = { is_playing: true, device: { id: 'remote-speaker', name: 'Salon' } }
const local = { is_playing: true, device: { id: localId } }

function assertReadOnly(calls, events) {
  assert.ok(calls.some(c => c.method === 'GET' && c.path === '/me/player'), 'Missing playback state check')
  assert.deepEqual(calls.filter(c => c.method !== 'GET'), [], 'Unexpected Spotify write')
  assert.deepEqual(events.filter(e => ['pause', 'resume'].includes(e) || (Array.isArray(e) && e[0] === 'seek')), [],
    'The SDK must not issue transport commands either')
}
const epoch = 1_800_000_000_000
const flush = () => new Promise(resolve => setImmediate(resolve))

function replace(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  })
}

async function setup(t, {
  userAgent = iphone, frozen = false, foreignTrack = false, rejectPlay = false,
  readPlayback = () => null, afterStart,
} = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: epoch })
  t.mock.method(performance, 'now', () => Date.now() - epoch)
  const calls = [], events = [], players = [], failed = [], updates = []
  let cleanup
  t.after(() => cleanup?.())
  const browserEvents = new EventTarget()
  const doc = Object.assign(new EventTarget(), {
    hidden: false, visibilityState: 'visible', getElementById: () => null, querySelector: () => null,
  })
  const localStore = new Map()
  const storage = {
    getItem: key => localStore.get(key) ?? null,
    setItem: (key, value) => localStore.set(key, String(value)),
    removeItem: key => localStore.delete(key),
  }
  for (const [key, value] of Object.entries({
    window: globalThis, document: doc,
    navigator: { userAgent, platform: userAgent === iphone ? 'iPhone' : 'MacIntel', maxTouchPoints: userAgent === iphone ? 5 : 0, onLine: true },
    localStorage: storage, sessionStorage: storage,
    addEventListener: browserEvents.addEventListener.bind(browserEvents),
    removeEventListener: browserEvents.removeEventListener.bind(browserEvents),
    dispatchEvent: browserEvents.dispatchEvent.bind(browserEvents),
    fetch: async () => { events.push('fetch'); throw new Error('Unexpected real network request') },
  })) replace(t, key, value)

  async function advance(ms) {
    await flush()
    while (ms > 0) {
      const dt = Math.min(ms, 100)
      t.mock.timers.tick(dt)
      await flush()
      ms -= dt
    }
  }
  // Await SDK confirmation or the real controller's timeout, using virtual time.
  async function settle(promise) {
    let outcome
    Promise.resolve(promise).then(
      value => { outcome = { value } },
      error => { outcome = { error } },
    )
    await flush()
    for (let n = 0; !outcome && n < 450; n++) await advance(100)
    assert.ok(outcome, 'Operation did not settle within 45 virtual seconds')
    if ('error' in outcome) throw outcome.error
    return outcome.value
  }

  // As in the real SDK, the first player of a page is the only one Spotify
  // knows. Another one reports a new id that every command then answers by 404.
  class Player {
    constructor(options) {
      this.options = options
      this.id = players.length ? 'unknown-' + players.length : localId
      this.handlers = new Map()
      this.online = false
      this.hasTrack = false
      this.paused = true
      this.base = 0
      this.start = 0
      players.push(this)
    }
    addListener(event, callback) {
      if (!this.handlers.has(event)) this.handlers.set(event, new Set())
      this.handlers.get(event).add(callback)
      return true
    }
    on(event, callback) { return this.addListener(event, callback) }
    removeListener(event, callback) {
      return callback ? this.handlers.get(event)?.delete(callback) : this.handlers.delete(event)
    }
    emit(event, data) {
      if (event === 'not_ready') this.online = false
      for (const cb of this.handlers.get(event) || []) cb(data)
    }
    async connect() {
      this.online = true
      queueMicrotask(() => { if (this.online) this.emit('ready', { device_id: this.id }) })
      return true
    }
    disconnect() { events.push('disconnect'); this.online = false }
    async activateElement() { events.push('activate') }
    get position() {
      return this.base + (this.paused || frozen ? 0 : Date.now() - this.start)
    }
    setState(paused, position = this.position) {
      this.hasTrack = true
      this.base = position
      this.start = Date.now()
      this.paused = paused
      setTimeout(() => {
        if (this.online) this.emit('player_state_changed', this.state())
      }, 10)
    }
    state() {
      if (!this.online || !this.hasTrack) return null
      const track = foreignTrack ? { id: 'other', uri: 'spotify:track:other', name: 'Other' } : song
      return {
        paused: this.paused, position: this.position, duration: song.duration * 1000,
        timestamp: Date.now(), context: { uri: 'spotify:playlist:mylist' },
        track_window: {
          current_track: { ...track, duration_ms: song.duration * 1000, artists: [{ name: song.artist }] },
          next_tracks: [], previous_tracks: [],
        },
        disallows: {}, restrictions: {}, repeat_mode: 0, shuffle: false,
      }
    }
    async getCurrentState() { events.push('state'); return this.state() }
    async pause() { events.push('pause'); this.setState(true) }
    async resume() { events.push('resume'); this.setState(false) }
    async seek(ms) {
      events.push(['seek', ms])
      this.setState(this.paused, ms)
      // The SDK tells four times a second where the sound really is.
      if (!this.paused) setTimeout(() => this.emit('progress', { position: ms + 200 }), 250)
    }
    async setVolume() {}
    async getVolume() { return 1 }
  }

  replace(t, 'Spotify', { Player })
  replace(t, 'sillageTest', {
    async api(path, method = 'GET', payload) {
      const url = new URL(path, 'https://api.spotify.com')
      calls.push({ path, method, payload, url })
      if (method === 'GET' && url.pathname === '/me/player') {
        events.push('check')
        return readPlayback()
      }
      events.push('api')
      if (method === 'PUT' && url.pathname === '/me/player/play') {
        const known = players[0].online && url.searchParams.get('device_id') === localId
        if (!known || (typeof rejectPlay === 'function' ? rejectPlay() : rejectPlay)) throw Object.assign(new Error('Device unavailable'), { status: 404 })
        const player = players[0]
        player.setState(false, payload?.position_ms ?? player.position)
        afterStart?.(player)
      }
      // A successful playback command has no JSON response body.
      return null
    },
  })
  const { Playback } = await import('../dist/playback.js')
  const p = new Playback((...args) => updates.push(args), () => {}, () => {}, () => {}, msg => failed.push(msg))
  let destroyed = false
  function destroy() {
    if (destroyed) return
    destroyed = true
    p.stopSync()
    p.destroy()
  }
  function assertLocalOnly() {
    assert.equal(players.length, 1, 'A second player would never be known to Spotify')
    assert.ok(!events.includes('fetch'), 'Code bypassed the mocked Spotify API')
    for (const { path, url, method } of calls) {
      assert.notEqual(url.pathname, '/me/player/devices', 'No device discovery is necessary')
      if (method === 'GET') continue
      assert.notEqual(url.pathname, '/me/player', 'A transfer can interrupt another device, even with play:false')
      assert.equal(url.searchParams.get('device_id'), localId, 'Untargeted or remote command: ' + path)
    }
  }
  cleanup = () => { destroy(); assertLocalOnly() }
  await settle(p.init())
  assert.equal(players.length, 1, 'Expected one local web player')
  assert.equal(players[0].online, true)
  assert.ok(calls.every(c => c.method === 'GET'), 'Opening the page must not start or transfer music')
  return { p, player: players[0], calls, events, failed, updates, advance, settle, destroy }
}

for (const [name, userAgent] of [['iPhone Safari', iphone], ['desktop Chrome', desktop]]) {
  test(name + ' activates audio in the tap, then starts the playlist on this browser at the cue', async t => {
    const { p, events, calls, failed, settle } = await setup(t, { userAgent })
    events.length = 0
    const pending = p.play([song], 52, 'mylist')
    // No microtask or await is allowed before activateElement() on iOS.
    assert.equal(events[0], 'activate')
    await settle(pending)
    assert.ok(events.includes('check') && events.indexOf('check') < events.indexOf('api'))
    const starts = calls.filter(c => c.url.pathname === '/me/player/play')
    assert.equal(starts.length, 1)
    assert.equal(starts[0].method, 'PUT')
    assert.deepEqual(starts[0].payload, {
      context_uri: 'spotify:playlist:mylist', offset: { position: song.position }, position_ms: 52000,
    })
    assert.ok(events.includes('state'), 'A successful PUT alone cannot confirm playback')
    assert.ok(p.listening)
    assert.deepEqual(failed, [])
  })
}

test('pause, resume, seek and repeat remain scoped to the local player', async t => {
  const { p, events, calls, player, settle } = await setup(t, { readPlayback: () => local })
  await settle(p.play([song], 52, 'mylist'))
  await settle(p.pause())
  assert.ok(player.paused)
  events.length = 0
  const resume = p.resume(song, 53)
  assert.equal(events[0], 'activate')
  await settle(resume)
  assert.equal(player.paused, false)
  await settle(p.seek(74, song))
  assert.ok(events.some(e => Array.isArray(e) && e[0] === 'seek' && e[1] === 74000))
  await settle(p.repeat(true))
  assert.ok(calls.some(c => c.method === 'PUT' && c.url.pathname === '/me/player/repeat'))
})

for (const [name, options] of [
  ['a frozen clock despite an unpaused SDK state', { frozen: true }],
  ['another track advancing instead of the selected one', { foreignTrack: true }],
  ['a rejected command without a fallback to the active device', { rejectPlay: true }],
]) {
  test('play rejects ' + name, async t => {
    const { p, failed, settle, calls } = await setup(t, options)
    await assert.rejects(settle(p.play([song], 52, 'mylist')), error => {
      assert.notEqual(error.code, 'ERR_ASSERTION', error.message)
      return true
    })
    assert.ok(calls.some(c => c.url.pathname === '/me/player/play'))
    assert.deepEqual(failed, [], 'The caller handles errors during startup')
  })
}

for (const [event, data] of [
  ['not_ready', { device_id: localId }],
  ['playback_error', { message: 'Playback error' }],
  ['autoplay_failed', undefined],
]) {
  test(event + ' after confirmed playback reports the loss without switching devices', async t => {
    const { p, player, failed, settle, advance, calls } = await setup(t)
    await settle(p.play([song], 52, 'mylist'))
    const before = calls.length
    player.emit(event, data)
    await advance(500)
    assert.ok(failed.some(msg => typeof msg === 'string' && msg.length > 0))
    assert.ok(calls.slice(before).every(c => c.method === 'GET'))
  })
}

test('destroy disconnects the SDK and stops synchronization', async t => {
  const { p, player, events, calls, settle, advance, destroy } = await setup(t)
  await settle(p.play([song], 52, 'mylist'))
  destroy()
  assert.equal(player.online, false)
  assert.ok(events.includes('disconnect'))
  const before = calls.length
  events.length = 0
  await advance(15000)
  assert.equal(calls.length, before)
  assert.ok(!events.includes('state'), 'A polling loop survived destroy()')
})

test('Safari gesture resumes a specific paused cue in place, without a second HTTP start', async t=>{
  const {p,events,calls,settle}=await setup(t, {
    afterStart(player) {
      player.setState(true,52000)
      player.emit('autoplay_failed')
    }
  })
  await assert.rejects(settle(p.play([song],52,'mylist')),{kind:'gesture'})
  assert.equal(p.listening,false)
  assert.ok(p.canResumeHere(song,52))
  assert.ok(!p.canResumeHere(song,0))
  assert.ok(!p.canResumeHere({uri:'spotify:track:other'},52))
  events.length=0
  const p2=p.resume(song,52)
  assert.equal(events[0], 'activate')
  assert.ok(!events.includes('resume'), 'Only audio unlock may precede the check')
  await settle(p2)
  assert.ok(events.includes('check') && events.indexOf('check') < events.indexOf('resume'))
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
  assert.ok(p.listening)
})

test('old SDK events cannot restart the player after sign out',async t=>{
  const {p,player,failed,updates,settle,destroy}=await setup(t)
  await settle(p.play([song],52,'mylist'))
  const state=player.state()
  destroy()
  player.emit('ready',{device_id:'old'})
  player.emit('player_state_changed',state)
  player.emit('playback_error')
  assert.equal(p.webId,'')
  assert.deepEqual(updates,[])
  assert.deepEqual(failed,[])
})

test('a web player silently paused on the right song resumes without relaunching the playlist', async t=>{
  const {p,events,calls,settle}=await setup(t, { afterStart: player => player.setState(true,52000) })
  const pos=await settle(p.play([song],52,'mylist'))
  assert.ok(pos>52 && p.listening)
  assert.equal(events.filter(x=>x==='resume').length,1)
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
})

test('Safari refusing async resume leaves a local second tap without another Web API play',async t=>{
  const {p,player,calls,settle}=await setup(t, { afterStart: player => player.setState(true,52000) })
  const resume=player.resume
  player.resume=async()=>{throw new Error('NotAllowedError')}
  await assert.rejects(settle(p.play([song],52,'mylist')),{kind:'gesture'})
  assert.ok(p.canResumeHere(song,52))
  player.resume=resume
  await settle(p.resume(song,52))
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
  assert.ok(p.listening)
})

for (const reason of ['no state','404']){
  test('recovers '+reason+' once using only this SDK id and the actual track URIs',async t=>{
    let attempted=false
    const {p,calls,settle}=await setup(t, {
      afterStart(player) {
        if(attempted)return
        attempted=true
        player.hasTrack=false
        if(reason==='404')throw Object.assign(new Error('Inactive'),{status:404})
      }
    })
    const next={...song,uri:'spotify:track:second'}
    const at=await settle(p.play([song,next],52,'mylist'))
    assert.ok(at>52 && p.listening)
    assert.deepEqual(calls.map(c=>c.method+' '+c.url.pathname), [
      'GET /me/player','PUT /me/player/play','GET /me/player','PUT /me/player/play',
    ])
    assert.deepEqual(calls[3].payload,{uris:[song.uri,next.uri],position_ms:52000})
  })
}

test('do not transfer or resume a disconnected tab after the user leaves',async t=>{
  const {p,advance,calls}=await setup(t, { afterStart(player) { player.hasTrack=false } })
  const error=assert.rejects(p.play([song],52,'mylist'),{cancelled:true})
  await advance(650)
  p.destroy()
  await error
  await advance(2000)
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
})

test('an ignored position_ms is corrected on the expected SDK track',async t=>{
  const {p,settle,calls,events}=await setup(t, { afterStart: player => player.setState(true,0) })
  assert.ok(await settle(p.play([song],52,'mylist'))>52)
  assert.ok(events.some(e=>Array.isArray(e)&&e[0]==='seek'&&e[1]===52000))
  assert.equal(calls.filter(c=>c.method==='PUT').length,1)
})

test('iPhone play leaves an ongoing stream untouched and only starts after a fresh check finds it paused', async t => {
  let state = elsewhere
  const { p, calls, events, settle, advance } = await setup(t, { readPlayback: () => state })
  await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'elsewhere' })
  assert.equal(p.listening, false)
  await advance(20000)
  assertReadOnly(calls, events)
  state = { ...elsewhere, is_playing: false }
  const before = calls.length
  assert.ok(await settle(p.play([song], 52, 'mylist')) > 52)
  assert.deepEqual(calls.slice(before).map(c => c.method), ['GET', 'PUT'])
  assert.equal(calls.at(-1).payload.position_ms, 52000)
})

for (const [reason, readPlayback, error] of [
  ['active stream without a device', () => ({ is_playing: true }), { kind: 'elsewhere' }],
  ['active stream with a null device ID', () => ({ is_playing: true, device: { id: null } }), { kind: 'elsewhere' }],
  ['missing playback flag', () => ({ device: { id: localId } })],
  ['invalid playback flag', () => ({ is_playing: 'false' })],
  ['network error', () => { throw new Error('offline') }],
  ['missing playback scope', () => { throw Object.assign(new Error('Forbidden'), { status: 403 }) }, { kind: 'auth' }],
  ['rate limit', () => { throw Object.assign(new Error('Slow down'), { status: 429 }) }, { status: 429 }],
]) {
  test('play cannot take over an unverified session: ' + reason, async t => {
    const { p, settle, events, calls } = await setup(t, { readPlayback })
    await assert.rejects(settle(p.play([song], 52, 'mylist')), error ?? { kind: 'unverified' })
    assertReadOnly(calls, events)
    assert.equal(p.listening, false)
  })
}

const nextSong = { ...song, uri: 'spotify:track:next', title: 'Next', position: 7 }
for (const [action, invoke] of [
  ['manual track change', p => p.play([nextSong], 13, 'mylist')],
  ['automatic track change', p => p.play([nextSong], 13, 'mylist', true)],
  ['resume', p => p.resume(song, 52)],
  ['waveform seek', p => p.seek(96, song)],
  ['pause', p => p.pause()],
  ['repeat', p => p.repeat(true)],
]) {
  test(action + ' rechecks ownership even if the SDK still reports a local track', async t => {
    let state = null
    const { p, calls, events, settle } = await setup(t, { readPlayback: () => state })
    await settle(p.play([song], 52, 'mylist'))
    state = elsewhere
    const before = calls.length
    events.length = 0
    await assert.rejects(settle(invoke(p)), { kind: 'elsewhere' })
    assertReadOnly(calls.slice(before), events)
  })
}

test('Safari second tap cannot resume a cued track after another device starts', async t => {
  let state = null
  const { p, calls, events, settle } = await setup(t, {
    readPlayback: () => state,
    afterStart(player) {
      player.setState(true, 52000)
      player.emit('autoplay_failed')
    },
  })
  await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'gesture' })
  assert.ok(p.canResumeHere(song, 52))
  state = elsewhere
  const before = calls.length
  events.length = 0
  await assert.rejects(settle(p.resume(song, 52)), { kind: 'elsewhere' })
  assertReadOnly(calls.slice(before), events)
})

for (const [recovery, simulate] of [
  ['404 retry', () => { throw Object.assign(new Error('Inactive'), { status: 404 }) }],
  ['no SDK state retry', player => { player.hasTrack = false }],
  ['paused startup resume', player => player.setState(true, 52000)],
  ['lost cue correction', player => player.setState(true, 0)],
]) {
  test(recovery + ' is skipped when another device starts during the first request', async t => {
    let state = null
    const { p, calls, events, settle } = await setup(t, {
      readPlayback: () => state,
      afterStart(player) {
        state = elsewhere
        simulate(player)
      },
    })
    await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'elsewhere' })
    const start = calls.findIndex(c => c.url.pathname === '/me/player/play')
    assert.ok(start > 0)
    assertReadOnly(calls.slice(start + 1), events)
  })
}

for (const abort of ['sign out', 'timeout']) {
  test('a late idle response after ' + abort + ' cannot authorize a start', async t => {
    const pending = Promise.withResolvers()
    const { p, events, calls, advance, destroy } = await setup(t, { readPlayback: () => pending.promise })
    const rejected = assert.rejects(p.play([song], 52, 'mylist'), abort === 'sign out' ? { cancelled: true } : Error)
    await advance(100)
    assertReadOnly(calls, events)
    if (abort === 'sign out') destroy()
    else await advance(20000)
    await rejected
    pending.resolve(null)
    await advance(2000)
    assertReadOnly(calls, events)
  })
}

test('a late idle response cannot override a newer refusal on a second tap', async t => {
  const first = Promise.withResolvers()
  let state = first.promise
  const { p, calls, events, advance, settle } = await setup(t, { readPlayback: () => state })
  const cancelled = assert.rejects(p.play([song], 52, 'mylist'), { cancelled: true })
  await advance(100)
  state = elsewhere
  await assert.rejects(settle(p.play([nextSong], 13, 'mylist')), { kind: 'elsewhere' })
  first.resolve(null)
  await cancelled
  await advance(2000)
  assertReadOnly(calls, events)
})

for (const [output, state, pauses] of [['the browser', local, 1], ['another device', elsewhere, 0]]) {
  test('failed startup cleanup rechecks the output when Spotify reports ' + output, async t => {
    let current = null
    const { p, calls, events, advance, settle } = await setup(t, {
      frozen: true,
      readPlayback: () => current,
      afterStart() { current = state },
    })
    await assert.rejects(settle(p.play([song], 52, 'mylist')))
    await advance(100)
    assert.equal(calls.at(-1).method, 'GET')
    assert.equal(events.filter(e => e === 'pause').length, pauses)
  })
}

test('a player that Spotify does not know yet still starts from the first tap', async t => {
  let opened
  const { p, calls, events, settle } = await setup(t, { rejectPlay: () => Date.now() - (opened ??= Date.now()) < 3000 })
  events.length = 0
  const seconds = await settle(p.play([song], 38, 'mylist'))
  assert.ok(seconds >= 38 && seconds < 40, 'Started at ' + seconds)
  assert.ok(p.listening)
  assert.ok(!events.includes('disconnect'), 'A new player would need another tap')
  assert.equal(events.filter(e => e === 'activate').length, 1)
  // Another device may start while Sillage insists: look before every attempt.
  const order = events.filter(e => e === 'check' || e === 'api')
  assert.ok(order.length >= 6)
  order.forEach((event, i) => assert.equal(event, i % 2 ? 'api' : 'check'))
  assert.ok(calls.filter(c => c.method === 'PUT').every(c => c.payload.position_ms === 38000))
})

test('Sillage stops insisting as soon as another device plays', async t => {
  let attempts = 0
  const { p, settle } = await setup(t, {
    rejectPlay: () => ++attempts > 0, readPlayback: () => attempts > 1 ? elsewhere : null,
  })
  await assert.rejects(settle(p.play([song], 38, 'mylist')), { kind: 'elsewhere' })
  assert.equal(attempts, 2)
})

test('changing playlist stops the music but keeps the player ready for the next tap', async t => {
  const { p, player, events, settle, advance } = await setup(t, { readPlayback: () => local })
  await settle(p.play([song], 52, 'mylist'))
  const id = p.webId
  events.length = 0
  await settle(p.leavePlaylist())
  assert.ok(player.paused)
  assert.equal(p.listening, false)
  assert.equal(p.webId, id)
  assert.ok(await settle(p.play([song], 38, 'other')) >= 38)
  await advance(1000)
  assert.equal(player.paused, false)
  assert.ok(!events.includes('disconnect'))
})

test('a tap made while the previous playlist stops is never paused', async t => {
  const { p, player, settle, advance } = await setup(t, { readPlayback: () => local })
  await settle(p.play([song], 52, 'mylist'))
  const leaving = p.leavePlaylist()
  await settle(p.play([song], 38, 'other'))
  await settle(leaving)
  await advance(1000)
  assert.equal(player.paused, false)
  assert.ok(p.listening)
})

for (const [name, state, stays] of [
  ['another device is playing', () => elsewhere, true],
  ['Spotify cannot confirm where the music plays', () => { throw Object.assign(new Error('Offline'), { status: 503 }) }, false],
]) {
  test('changing playlist sends no pause when ' + name, async t => {
    let left = false
    const { p, events, settle } = await setup(t, { readPlayback: () => left ? state() : null })
    await settle(p.play([song], 52, 'mylist'))
    left = true
    events.length = 0
    await settle(p.leavePlaylist())
    assert.ok(!events.includes('pause'))
    // Without an answer, only a disconnection is sure to stop the old music.
    assert.equal(events.includes('disconnect'), !stays)
    assert.ok(await settle(p.ready()), 'The next tap needs a player')
  })
}

test('changing playlist during a start cannot let the old track begin', async t => {
  const { p, events, settle } = await setup(t)
  const start = p.play([song], 52, 'mylist')
  const outcome = assert.rejects(settle(start), { cancelled: true })
  await p.leavePlaylist()
  await outcome
  assert.ok(events.includes('disconnect'))
  assert.ok(await settle(p.ready()))
})

test('a playlist waits for the player, but not forever', async t => {
  const { p, settle, destroy } = await setup(t)
  assert.equal(await settle(p.ready()), true)
  destroy()
  const { connect } = window.Spotify.Player.prototype
  window.Spotify.Player.prototype.connect = async () => true
  const before = Date.now()
  assert.equal(await settle(p.ready(5000)), false)
  assert.ok(Date.now() - before <= 5200)
  window.Spotify.Player.prototype.connect = connect
})

for (const [name, lose] of [
  ['the connection is cut', ({ player }) => player.emit('not_ready', { device_id: localId })],
  ['the user signs out and in again', ({ p }) => p.destroy()],
]) {
  test('one tap plays after ' + name, async t => {
    const context = await setup(t)
    const { p, events, settle } = context
    await settle(p.play([song], 52, 'mylist'))
    lose(context)
    assert.equal(p.webId, '')
    assert.ok(await settle(p.ready()))
    events.length = 0
    assert.ok(await settle(p.play([song], 38, 'mylist')) >= 38)
    assert.equal(events.filter(e => e === 'api').length, 1, 'Spotify knows this player at once')
  })
}

test('a track that fails to load is tried again on the same player', async t => {
  let failures = 2
  const { p, events, failed, calls, settle } = await setup(t, {
    readPlayback: () => local,
    afterStart(player) { if (failures-- > 0) player.emit('playback_error', { message: 'Playback error' }) },
  })
  events.length = 0
  assert.ok(await settle(p.play([song], 52, 'mylist')) >= 52)
  assert.ok(p.listening)
  assert.ok(!events.includes('disconnect'))
  assert.ok(!events.includes('pause'), 'A new attempt must not be stopped by the previous one')
  assert.equal(calls.filter(c => c.method === 'PUT').length, 3)
  assert.deepEqual(failed, [])
})

test('a track that never loads is reported, and the next one is not left playing', async t => {
  const { p, player, events, advance, settle } = await setup(t, {
    readPlayback: () => local,
    // Spotify moves on to the next track by itself after an error.
    afterStart: player => player.emit('playback_error', { message: 'Playback error' }),
  })
  events.length = 0
  await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'playback' })
  await advance(500)
  assert.equal(p.listening, false)
  assert.ok(player.paused)
  assert.ok(!events.includes('disconnect'))
  assert.ok(p.webId, 'The player stays available for another track')
  assert.equal(p.webError, '')
})

test('a new tap replaces the attempts of a failing track', async t => {
  let failing = true
  const { p, calls, advance, settle } = await setup(t, {
    readPlayback: () => local,
    afterStart(player) { if (failing) player.emit('playback_error', { message: 'Playback error' }) },
  })
  const first = assert.rejects(p.play([song], 52, 'mylist'), { cancelled: true })
  await advance(300)
  failing = false
  assert.ok(await settle(p.play([song], 13, 'mylist')) >= 13)
  await advance(3000)
  await first
  assert.equal(calls.filter(c => c.method === 'PUT').at(-1).payload.position_ms, 13000)
  assert.ok(p.listening)
})

test('a failed track stays silent even if Spotify resumes after the first pause', async t => {
  const { p, player, events, advance, settle } = await setup(t, {
    readPlayback: () => local,
    afterStart: player => player.emit('playback_error', { message: 'Playback error' }),
  })
  const { pause } = player
  let pauses = 0
  player.pause = async () => {
    await pause.call(player)
    // The next track was still loading: it starts after the pause.
    if (++pauses === 1) setTimeout(() => player.setState(false), 200)
  }
  await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'playback' })
  await advance(3000)
  assert.ok(player.paused)
  assert.equal(pauses, 2, 'No pause once the player is silent')
  events.length = 0
  await advance(5000)
  assert.deepEqual(events, [], 'The watch ends')
})

test('silencing a failed track never touches the next choice', async t => {
  let failing = true
  const { p, player, advance, settle } = await setup(t, {
    readPlayback: () => local,
    afterStart(player) { if (failing) player.emit('playback_error', { message: 'Playback error' }) },
  })
  await assert.rejects(settle(p.play([song], 52, 'mylist')), { kind: 'playback' })
  failing = false
  await settle(p.play([song], 13, 'mylist'))
  await advance(3000)
  assert.equal(player.paused, false)
  assert.ok(p.listening)
})

test('a move within a track is confirmed as soon as the sound moves', async t => {
  const { p, settle } = await setup(t, { readPlayback: () => local })
  await settle(p.play([song], 52, 'mylist'))
  const before = Date.now()
  assert.equal(await settle(p.seek(96, song)), 96.2)
  assert.ok(Date.now() - before <= 400)
})

test('a move that the browser never finishes is not waited for twice', async t => {
  const { p, player, events, settle } = await setup(t, { readPlayback: () => local })
  await settle(p.play([song], 52, 'mylist'))
  // Safari can accept the new position and stay there without any sound. The
  // state of the player then keeps counting from the old position.
  player.seek = async ms => { events.push(['seek', ms]) }
  let before = Date.now()
  assert.equal(await settle(p.seek(53, song)), null, 'Even close to the current position')
  assert.ok(Date.now() - before <= 1100)
  assert.ok(p.listening)
  events.length = 0
  before = Date.now()
  assert.equal(await settle(p.seek(96, song)), null)
  assert.ok(Date.now() - before <= 100)
  assert.deepEqual(events, [])
})
