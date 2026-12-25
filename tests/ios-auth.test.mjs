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
let destination, page, blocked
const location={origin,href:origin+'/',search:'',assign(url){destination=new URL(url);page=null}}
// A page opened beside Sillage. Its address becomes unreadable once it shows Spotify.
// Like Safari, an open page is found by its name and stays behind.
const named=new Map()
const open=(url,name)=>{
 if(blocked)return null
 assert.equal(url,'')
 assert.ok(name)
 if(named.get(name)?.closed===false)return named.get(name)
 page={closed:false,opener:'sillage',close(){this.closed=true},location:{
  away:false,
  get href(){if(this.away)throw new DOMException('Blocked','SecurityError');return 'about:blank'},
  replace(url){destination=new URL(url)}
 }}
 if(name!=='_blank')named.set(name,page)
 return page
}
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
for(const [key,value] of Object.entries({window:globalThis,open,location,history,fetch,sessionStorage:new Storage(),localStorage:new Storage()})){
 Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
}
const auth=await import('../dist/spotify.js')
auth.configure(client)
beforeEach(()=>{
 sessionStorage.clear();localStorage.clear();requests.length=0;destination=page=null;blocked=true;named.clear()
 history.replaceState(null,'','/')
})
function callback(state,fields={code:'fixture-code'}){
 const params=new URLSearchParams(fields)
 if(state!==undefined)params.set('state',state)
 history.replaceState(null,'','/?'+params)
}
async function begin(){
 await auth.authorize()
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
  await assert.rejects(auth.token())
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
 auth.logout()
 assert.ok(!auth.authorized())
})

test('switching asks Spotify to show consent again without any player request',async()=>{
 const state=await begin()
 callback(state)
 await auth.finishLogin()
 assert.equal(auth.authorized(),true)
 await auth.authorize(true)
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
 auth.signOut()
 assert.equal(auth.authorized(),false)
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

test('sign-out leaves no Sillage data behind and spares the other sites of this origin',async()=>{
 await signIn()
 sessionStorage.setItem('sillage.spotify.name','"Test"')
 for(const key of ['sillage.cue.list.track','sillage.spotify.signedOut','other.site'])localStorage.setItem(key,'12')
 sessionStorage.setItem('other.site','12')
 await begin()
 auth.signOut()
 assert.deepEqual([...localStorage.keys()],['other.site'])
 assert.deepEqual([...sessionStorage.keys()],['other.site'])
})

test('the Client ID comes from the configuration and is never stored',async()=>{
 localStorage.setItem('sillage.spotify.client','cd'.repeat(16))
 auth.configure(client)
 assert.equal(localStorage.getItem('sillage.spotify.client'),null)
 await signIn()
 assert.equal(destination.searchParams.get('client_id'),client)
 assert.ok(![...localStorage.values()].some(value=>value.includes(client)))
})

test('the browser session of Spotify is ended beside Sillage, on a page that closes once it is done',t=>{
 t.mock.timers.enable({apis:['setInterval','setTimeout']})
 blocked=false
 auth.endSpotifySession()
 assert.equal(destination.href,'https://accounts.spotify.com/logout')
 assert.ok(page.opener,'the browser only closes a page that still has its opener')
 // Nothing says yet that Spotify has answered, whatever the network speed.
 t.mock.timers.tick(20_000)
 assert.equal(page.closed,false)
 page.location.away=true
 t.mock.timers.tick(300)
 assert.equal(page.closed,false)
 t.mock.timers.tick(1_500)
 assert.equal(page.closed,true)
})

test('without a second page, Spotify still ends its session in this one',()=>{
 auth.endSpotifySession()
 assert.equal(page,null)
 assert.equal(destination.href,'https://accounts.spotify.com/logout')
})

// The tab that asked keeps its own storage while Spotify answers in another one.
async function beside(fields){
 blocked=false
 const login=auth.authorize()
 assert.ok(page,'Safari only allows a page opened by the tap itself')
 await login
 assert.ok(page.opener,'the browser only closes a page that still has its opener')
 const asking=[...sessionStorage]
 const other=await import('../dist/spotify.js?tab=answer')
 sessionStorage.clear()
 callback(destination.searchParams.get('state'),fields)
 assert.equal(other.handOff(),true)
 assert.equal(location.search,'')
 assert.equal(other.loginReady(),false)
 assert.equal(await other.finishLogin(),false)
 assert.equal(requests.length,0)
 for(const [key,value] of asking)sessionStorage.setItem(key,value)
}

test('Spotify opens beside Sillage and its answer signs in the tab that asked',async()=>{
 await beside()
 assert.equal(auth.loginReady(),true)
 const login=auth.finishLogin()
 // The storage event and the return to the tab can both report the same answer.
 assert.equal(auth.loginReady(),false)
 assert.equal(await login,true)
 assert.equal(page.closed,true)
 assert.equal(auth.authorized(),true)
 assert.equal(requests.length,1)
 assert.equal(await auth.finishLogin(),false)
 assert.deepEqual([...localStorage.keys()].sort(),['sillage.spotify.link'])
})

test('asking again shows Spotify in front, not the page left behind',async()=>{
 blocked=false
 await auth.authorize()
 const left=page
 await auth.authorize()
 assert.notEqual(page,left)
 assert.equal(left.closed,true)
 assert.equal(page.closed,false)
 auth.endSpotifySession()
 assert.equal(page.closed,false)
 page.close()
})

test('a login refused beside Sillage is reported in the tab that asked',async()=>{
 await beside({error:'access_denied'})
 await assert.rejects(auth.finishLogin(),/annulé/)
 assert.equal(auth.authorized(),false)
 assert.equal(auth.loginReady(),false)
 assert.equal(requests.length,0)
})

test('the page that comes back can continue alone when the first tab is gone',async()=>{
 await beside()
 sessionStorage.clear()
 auth.adoptLogin()
 assert.equal(await auth.finishLogin(),true)
 assert.equal(auth.authorized(),true)
})

test('only the expected answer is handed to another tab',async()=>{
 blocked=false
 await auth.authorize()
 const state=destination.searchParams.get('state')
 for(const [value,fields] of [[state+'other'],[undefined],[state,{}]]){
  callback(value,fields)
  assert.equal(auth.handOff(),false)
 }
 callback(state+'other')
 await assert.rejects(auth.finishLogin())
 // Without a second page, the answer belongs to this tab.
 blocked=true
 callback(await begin())
 assert.equal(auth.handOff(),false)
 assert.equal(await auth.finishLogin(),true)
})

test('a login that cannot start leaves no empty page behind',async t=>{
 blocked=false
 t.mock.method(localStorage,'setItem',()=>{throw new DOMException('Full','QuotaExceededError')})
 await assert.rejects(auth.authorize(),/stockage/)
 assert.equal(page.closed,true)
 page=null
 const unset=await import('../dist/spotify.js?tab=unset')
 await assert.rejects(unset.authorize(),/SPOTIFY_CLIENT_ID/)
 assert.equal(page,null)
})

test('leaving the account switch halfway still asks which account to use',async()=>{
 await signIn()
 await auth.authorize(true)
 await begin()
 assert.equal(dialog(),'true')
})

test('a sign-out reaches another tab without breaking a new login',async()=>{
 await signIn()
 // Each tab has its own sessionStorage and module instance, and shares localStorage.
 const copy=sessionStorage.getItem('sillage.spotify.session')
 const other=await import('../dist/spotify.js?tab=other')
 assert.equal(other.authorized(),true)
 auth.signOut()
 const inOtherTab=()=>{
  sessionStorage.setItem('sillage.spotify.session',copy)
  sessionStorage.setItem('sillage.spotify.name','"Test"')
 }
 inOtherTab()
 requests.length=0
 assert.equal(other.authorized(),false)
 assert.equal(other.cachedName(),'')
 await assert.rejects(other.playlists(),{status:401})
 assert.equal(sessionStorage.getItem('sillage.spotify.session'),null)
 assert.equal(sessionStorage.getItem('sillage.spotify.name'),null)
 assert.equal(requests.length,0)
 // A frozen tab can wake up only after someone else has signed in.
 await signIn()
 const current=sessionStorage.getItem('sillage.spotify.session')
 inOtherTab()
 assert.equal(other.authorized(),false)
 sessionStorage.setItem('sillage.spotify.session',current)
 assert.equal(auth.authorized(),true)
})

test('signing in from a second tab keeps the first one connected',async()=>{
 await signIn()
 const first=sessionStorage.getItem('sillage.spotify.session')
 sessionStorage.clear()
 await signIn()
 sessionStorage.setItem('sillage.spotify.session',first)
 assert.equal(auth.authorized(),true)
})

test('a session saved before this version has to sign in again',async()=>{
 sessionStorage.setItem('sillage.spotify.session',JSON.stringify({
  id:client,since:Date.now(),access:'old',refresh:'old',expires:Date.now()+3_600_000
 }))
 assert.equal(auth.authorized(),false)
 assert.equal(sessionStorage.getItem('sillage.spotify.session'),null)
})

test('renewing a token does not outlive a sign-out made in another tab',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000})
 await signIn()
 const other=await import('../dist/spotify.js?tab=renewal')
 t.mock.timers.tick(3_600_000)
 const renewal=other.token()
 localStorage.clear()
 await assert.rejects(renewal)
 assert.equal(other.authorized(),false)
 assert.equal(sessionStorage.getItem('sillage.spotify.session'),null)
})

test('sign-out still clears this tab when shared storage is unavailable',async t=>{
 await signIn()
 t.mock.method(localStorage,'removeItem',()=>{throw new DOMException('Blocked','SecurityError')})
 auth.signOut()
 assert.equal(auth.authorized(),false)
 assert.equal(sessionStorage.length,0)
})
