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

async function setup(t, { userAgent = iphone, frozen = false, foreignTrack = false, rejectPlay = false } = {}) {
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

  class Player {
    constructor(options) {
      this.options = options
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
      queueMicrotask(() => { if (this.online) this.emit('ready', { device_id: localId }) })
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
    async seek(ms) { events.push(['seek', ms]); this.setState(this.paused, ms) }
    async setVolume() {}
    async getVolume() { return 1 }
  }

  replace(t, 'Spotify', { Player })
  replace(t, 'sillageTest', {
    async api(path, method = 'GET', payload) {
      const url = new URL(path, 'https://api.spotify.com')
      events.push('api')
      calls.push({ path, method, payload, url })
      if (method === 'PUT' && url.pathname === '/me/player/play') {
        if (rejectPlay) throw Object.assign(new Error('Device unavailable'), { status: 404 })
        players.at(-1).setState(false, payload?.position_ms ?? players.at(-1).position)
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
    assert.ok(!events.includes('fetch'), 'Code bypassed the mocked Spotify API')
    for (const { path, url, method, payload } of calls) {
      assert.notEqual(url.pathname, '/me/player/devices', 'No device discovery is necessary')
      if (method === 'GET') continue
      if (url.pathname === '/me/player') {
        assert.equal(method, 'PUT')
        assert.deepEqual(payload, {device_ids:[localId], play:false}, 'Only this SDK can receive a transfer')
      } else assert.equal(url.searchParams.get('device_id'), localId, 'Untargeted or remote command: ' + path)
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
  const { p, events, calls, player, settle } = await setup(t)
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
  ['playback_error', { message: 'Playback unavailable' }],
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
  const {p,player,events,calls,settle}=await setup(t)
  const original=globalThis.sillageTest.api
  globalThis.sillageTest.api=async (...args)=>{
    await original(...args)
    player.setState(true,52000)
    player.emit('autoplay_failed')
  }
  await assert.rejects(settle(p.play([song],52,'mylist')),{kind:'gesture'})
  assert.equal(p.listening,false)
  assert.ok(p.canResumeHere(song,52))
  assert.ok(!p.canResumeHere(song,0))
  assert.ok(!p.canResumeHere({uri:'spotify:track:other'},52))
  events.length=0
  const p2=p.resume(song,52)
  assert.deepEqual(events.slice(0,2),['activate','resume'])
  await settle(p2)
  assert.equal(calls.length,1)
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
  const {p,player,events,calls,settle}=await setup(t)
  const original=globalThis.sillageTest.api
  globalThis.sillageTest.api=async (...args)=>{
    await original(...args)
    player.setState(true,52000)
  }
  const pos=await settle(p.play([song],52,'mylist'))
  assert.ok(pos>52 && p.listening)
  assert.equal(events.filter(x=>x==='resume').length,1)
  assert.equal(calls.length,1)
})

test('Safari refusing async resume leaves a local second tap without another Web API play',async t=>{
  const {p,player,calls,settle}=await setup(t)
  const original=globalThis.sillageTest.api
  globalThis.sillageTest.api=async (...args)=>{
    await original(...args)
    player.setState(true,52000)
  }
  const resume=player.resume
  player.resume=async()=>{throw new Error('NotAllowedError')}
  await assert.rejects(settle(p.play([song],52,'mylist')),{kind:'gesture'})
  assert.ok(p.canResumeHere(song,52))
  player.resume=resume
  await settle(p.resume(song,52))
  assert.equal(calls.length,1)
  assert.ok(p.listening)
})

for (const reason of ['no state','404']){
  test('recovers '+reason+' once using only this SDK id and the actual track URIs',async t=>{
    const {p,player,calls,settle}=await setup(t)
    const original=globalThis.sillageTest.api
    globalThis.sillageTest.api=async(...args)=>{
      await original(...args)
      if(calls.length===1){
        player.hasTrack=false
        if(reason==='404')throw Object.assign(new Error('Inactive'),{status:404})
      }
    }
    const next={...song,uri:'spotify:track:second'}
    const at=await settle(p.play([song,next],52,'mylist'))
    assert.ok(at>52 && p.listening)
    assert.deepEqual(calls.map(c=>c.url.pathname),['/me/player/play','/me/player','/me/player/play'])
    assert.deepEqual(calls[2].payload,{uris:[song.uri,next.uri],position_ms:52000})
  })
}

test('do not transfer or resume a disconnected tab after the user leaves',async t=>{
  const {p,player,advance,calls}=await setup(t)
  const original=globalThis.sillageTest.api
  globalThis.sillageTest.api=async(...args)=>{await original(...args);player.hasTrack=false}
  const error=assert.rejects(p.play([song],52,'mylist'),{cancelled:true})
  await advance(650)
  p.destroy()
  await error
  await advance(2000)
  assert.equal(calls.length,1)
})

test('an ignored position_ms is corrected on the expected SDK track',async t=>{
  const {p,player,settle,calls,events}=await setup(t)
  const original=globalThis.sillageTest.api
  globalThis.sillageTest.api=async(...args)=>{await original(...args);player.setState(true,0)}
  assert.ok(await settle(p.play([song],52,'mylist'))>52)
  assert.ok(events.some(e=>Array.isArray(e)&&e[0]==='seek'&&e[1]===52000))
  assert.equal(calls.length,1)
})
