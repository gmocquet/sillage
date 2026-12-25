import {test, beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

// Isolated browser storage and HTTP fixtures. No user credentials or external I/O.
class Storage extends Map {
 getItem(k){return this.get(k)??null}
 setItem(k,v){this.set(k,String(v))}
 removeItem(k){this.delete(k)}
 key(n){return [...this.keys()][n]??null}
 get length(){return this.size}
}
const origin='https://sillage.invalid', client='ab'.repeat(16)
const requests=[]
let destination
const location={origin,href:origin+'/',search:'',assign(url){destination=new URL(url)}}
const history={replaceState(_state,_title,url){
 const clean=new URL(url,origin)
 location.href=clean.href;location.search=clean.search
}}
const fetch=async (url,options)=>{
 requests.push({url:new URL(url),...options})
 if(url==='https://accounts.spotify.com/api/token')
  return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600})
 if(url.startsWith('https://api.spotify.com/v1/me/playlists?'))
  return Response.json({items:[{id:'one',name:'Test',items:{total:74}}],total:1,next:null})
 throw new Error('Unexpected request in offline fixture')
}
for(const [key,value] of Object.entries({window:globalThis,location,history,fetch,sessionStorage:new Storage(),localStorage:new Storage()})){
 Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
}
const auth=await import('../dist/spotify.js')
beforeEach(()=>{
 sessionStorage.clear();localStorage.clear();requests.length=0;destination=null
 history.replaceState(null,'','/')
})
function callback(state,fields={code:'fixture-code'}){
 const params=new URLSearchParams(fields)
 if(state!==undefined)params.set('state',state)
 history.replaceState(null,'','/?'+params)
}
async function begin(){
 await auth.authorize(client)
 assert.equal(destination.origin+destination.pathname,'https://accounts.spotify.com/authorize')
 const p=destination.searchParams
 assert.equal(p.get('client_id'),client)
 assert.equal(p.get('redirect_uri'),auth.redirectURI)
 assert.equal(p.get('code_challenge_method'),'S256')
 assert.ok(p.get('state'))
 assert.ok(!p.has('code_verifier')&&!p.has('client_secret'))
 return p.get('state')
}
for(const newTab of [false,true]){
 test('PKCE login and playlist discovery in '+(newTab?'a fresh same-origin tab':'the original tab'),async()=>{
  const state=await begin()
  if(newTab)sessionStorage.clear()
  callback(state)
  assert.equal(await auth.finishLogin(),true)
  assert.equal(location.search,'')
  assert.equal(auth.authorized(),true)
  assert.equal(requests.length,1)
  const {body,method}=requests[0]
  assert.equal(method,'POST')
  assert.equal(body.get('grant_type'),'authorization_code')
  assert.equal(body.get('code'),'fixture-code')
  assert.equal(body.get('redirect_uri'),auth.redirectURI)
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),destination.searchParams.get('code_challenge'))
  assert.equal((await auth.playlists())[0].total,74)
  assert.equal(requests[1].headers.Authorization,'Bearer fixture-access')
  assert.ok(![...localStorage.values()].some(v=>v.includes(body.get('code_verifier'))||v.includes('fixture-access')||v.includes('fixture-refresh')))
  auth.logout()
  assert.equal(auth.authorized(),false)
  assert.equal(auth.getClientId(),client)
  await assert.rejects(auth.token())
  auth.forget()
  assert.equal(auth.getClientId(),'')
 })
}
for(const reason of ['missing','mismatched','expired','separate storage','denied','signed out']){
 test('callback rejected before exchange when '+reason,async t=>{
  let state=await begin()
  if(reason==='missing')state=undefined
  if(reason==='mismatched')state+='other'
  if(reason==='expired'){
   const later=Date.now()+21*60_000
   t.mock.method(Date,'now',()=>later)
  }
  if(reason==='separate storage'){sessionStorage.clear();localStorage.clear()}
  if(reason==='signed out')auth.logout()
  callback(state,reason==='denied'?{error:'access_denied'}:undefined)
  await assert.rejects(auth.finishLogin())
  assert.equal(location.search,'')
  assert.equal(auth.authorized(),false)
  assert.equal(requests.length,0)
 })
}
test('consumed authorization state cannot be replayed in another tab',async()=>{
 const state=await begin()
 callback(state);await auth.finishLogin()
 sessionStorage.clear();callback(state)
 await assert.rejects(auth.finishLogin())
 assert.equal(requests.length,1)
})

test('SDK login uses PKCE, this exact origin and the web player permissions',async()=>{
 const state=await begin()
 const scopes=destination.searchParams.get('scope').split(' ')
 for(const name of ['streaming','user-read-private','user-read-email','playlist-read-private','user-read-playback-state','user-modify-playback-state'])assert.ok(scopes.includes(name))
 assert.ok(!scopes.includes('app-remote-control'))
 assert.equal(destination.searchParams.get('redirect_uri'),location.origin+'/')
 callback(state)
 await auth.finishLogin()
 assert.equal(auth.needsSetup(),false)
 auth.logout()
 assert.equal(auth.needsSetup(),false)
 assert.ok(!auth.authorized())
})

test('switching asks Spotify to show consent again without any player request',async()=>{
 const state=await begin()
 callback(state)
 await auth.finishLogin()
 assert.equal(auth.authorized(),true)
 await auth.authorize(auth.getClientId(),true)
 assert.equal(auth.authorized(),false)
 assert.equal(destination.searchParams.get('show_dialog'),'true')
 assert.notEqual(destination.searchParams.get('state'),state)
 assert.equal(requests.length,1)
 assert.equal(requests[0].url.pathname,'/api/token')
})

async function signIn(){
 callback(await begin())
 await auth.finishLogin()
 assert.equal(auth.authorized(),true)
}
const dialog=()=>destination.searchParams.get('show_dialog')

test('after a sign-out Spotify must show the account until a login succeeds',async()=>{
 await signIn()
 assert.equal(dialog(),null)
 auth.signOut()
 assert.equal(auth.authorized(),false)
 assert.equal(auth.getClientId(),client)
 // Going back without choosing an account must not restore the silent login.
 await begin()
 assert.equal(dialog(),'true')
 callback(await begin(),{error:'access_denied'})
 await assert.rejects(auth.finishLogin())
 await signIn()
 assert.equal(dialog(),'true')
 // An expired session is not a sign-out: reconnecting stays a single tap.
 auth.logout()
 await begin()
 assert.equal(dialog(),null)
})

test('leaving the account switch halfway still asks which account to use',async()=>{
 await signIn()
 await auth.authorize(client,true)
 await begin()
 assert.equal(dialog(),'true')
})

for(const [name,edit] of [['current',s=>s],['pre-update',({since,...s})=>s]]){
 test('a sign-out reaches another tab holding a '+name+' session without breaking a new login',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000})
  await signIn()
  // Each tab has its own sessionStorage and module instance, and shares localStorage.
  const copy=JSON.stringify(edit(JSON.parse(sessionStorage.getItem('sillage.spotify.session'))))
  sessionStorage.setItem('sillage.spotify.session',copy)
  const other=await import('../dist/spotify.js?tab='+name)
  assert.equal(other.authorized(),true)
  t.mock.timers.tick(1000)
  auth.signOut()
  const state=await begin()
  sessionStorage.setItem('sillage.spotify.session',copy)
  sessionStorage.setItem('sillage.spotify.name','"Test"')
  requests.length=0
  assert.equal(other.authorized(),false)
  assert.equal(other.cachedName(),'')
  await assert.rejects(other.playlists(),{status:401})
  assert.equal(sessionStorage.getItem('sillage.spotify.session'),null)
  assert.equal(sessionStorage.getItem('sillage.spotify.name'),null)
  assert.equal(requests.length,0)
  t.mock.timers.tick(1000)
  callback(state)
  assert.equal(await auth.finishLogin(),true)
  assert.equal(auth.authorized(),true)
 })
}

test('renewing a token does not outlive a sign-out made in another tab',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000})
 await signIn()
 const other=await import('../dist/spotify.js?tab=renewal')
 t.mock.timers.tick(3_600_000)
 const renewal=other.token()
 localStorage.setItem('sillage.spotify.signedOut',String(Date.now()))
 t.mock.timers.tick(1000)
 await assert.rejects(renewal)
 assert.equal(other.authorized(),false)
})

test('sign-out still clears this tab when shared storage is unavailable',async t=>{
 await signIn()
 t.mock.method(localStorage,'setItem',()=>{throw new DOMException('Full','QuotaExceededError')})
 auth.signOut()
 assert.equal(auth.authorized(),false)
})
