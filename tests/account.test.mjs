import {test, beforeEach} from 'node:test'
import assert from 'node:assert/strict'

// Stand-ins for storage, the account button and Spotify. No live OAuth or data.
class Storage extends Map {
  getItem(key){return this.get(key)??null}
  setItem(key,value){this.set(key,String(value))}
  removeItem(key){this.delete(key)}
  key(index){return [...this.keys()][index]??null}
  get length(){return this.size}
}
const requests=[]
const replies=[]
const sessionKey='sillage.spotify.session'
const clientKey='sillage.spotify.client'
const client='ab'.repeat(16)
const api='https://api.spotify.com/v1/me'
const oauth='https://accounts.spotify.com/api/token'
const fakeFetch=async(url,options)=>{
  requests.push({url,options})
  if(!replies.length)throw Error('Missing fixture')
  return await replies.shift()
}
for(const [key,value] of Object.entries({
  window:globalThis,location:new URL('https://sillage.invalid/'),fetch:fakeFetch,
  sessionStorage:new Storage(),localStorage:new Storage(),navigator:{userAgent:'test browser'}
}))Object.defineProperty(globalThis,key,{configurable:true,value})

const {Account}=await import('../dist/account.js')
const auth=await import('../dist/spotify.js')
beforeEach(()=>{
  requests.length=replies.length=0
  sessionStorage.clear()
  localStorage.clear()
})
function signedIn(expired=false){
  localStorage.setItem(clientKey,client)
  localStorage.setItem('sillage.spotify.link','sample-link')
  sessionStorage.setItem(sessionKey,JSON.stringify({
    id:client,link:'sample-link',access:'sample-access',refresh:'sample-refresh',expires:Date.now()+(expired?-1:3600000)
  }))
}
function controls(reset){
  const flags=new Set()
  const button={
    disabled:false,
    classList:{toggle(name,on){if(on)flags.add(name);else flags.delete(name)}},
    setAttribute(name,val){this[name]=val}
  }
  const text={textContent:''}, actions=[]
  const account=new Account(button,text,()=>actions.push('setup'),name=>actions.push(['menu',name]),reset??(()=>actions.push('reset')))
  return {account,button,text,actions,flags}
}
test('signed-out control reads Se connecter and opens first-use setup without network activity',async()=>{
  const {button,text,actions,flags}=controls()
  assert.equal(text.textContent,'Se connecter')
  assert.equal(flags.has('connected'),false)
  await button.onclick()
  assert.deepEqual(actions,['setup'])
  assert.equal(requests.length,0)
})
test('sign-out removes the profile from the header before a failing media reset',async()=>{
  signedIn()
  const {account,button,text,flags}=controls(()=>{
    assert.equal(auth.authorized(),false)
    assert.equal(auth.cachedName(),'')
    assert.equal(text.textContent,'Se connecter')
    assert.equal(button['aria-label'],'Se connecter à Spotify')
    assert.equal(button.title,'Se connecter à Spotify')
    assert.ok(!flags.has('connected'))
    throw new DOMException('Cannot seek before metadata','InvalidStateError')
  })
  replies.push(Response.json({display_name:'Test'}))
  await account.refresh()
  assert.equal(text.textContent,'Test')
  assert.throws(()=>account.logout(),{name:'InvalidStateError'})
  assert.equal(text.textContent,'Se connecter')
  assert.equal(controls().text.textContent,'Se connecter')
  assert.equal(sessionStorage.getItem('sillage.spotify.name'),null)
  assert.equal(sessionStorage.getItem(sessionKey),null)
  assert.equal(auth.getClientId(),client)
  assert.equal(requests.length,1)
})
test('a late playlist response cannot restore a signed-out library, including after reload',async()=>{
  signedIn()
  const {account,text}=controls()
  const response=Promise.withResolvers()
  replies.push(response.promise)
  const lists=auth.playlists()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(requests[0].url,api+'/playlists?limit=50&offset=0')
  account.logout()
  response.resolve(Response.json({items:[{id:'p',name:'Private fixture'}],next:null}))
  await assert.rejects(lists,/Session Spotify fermée/)
  assert.equal(text.textContent,'Se connecter')
  const restored=await import('../dist/spotify.js?reload-after-logout')
  assert.equal(restored.authorized(),false)
  await assert.rejects(restored.playlists(),{status:401})
  assert.equal(requests.length,1)
})
test('restoring an old page after logout clears a cached display name and its menu',async()=>{
  signedIn()
  const cached=controls()
  replies.push(Response.json({display_name:'Ancien profil'}))
  await cached.account.refresh()
  assert.equal(cached.text.textContent,'Ancien profil')
  controls().account.logout()
  cached.account.render()
  assert.equal(cached.text.textContent,'Se connecter')
  assert.equal(cached.button.title,'Se connecter à Spotify')
  assert.ok(!cached.flags.has('connected'))
  assert.equal(auth.cachedName(),'')
})
test('GET /me supplies the label and account menu, and only the label is cached for reload',async()=>{
  signedIn()
  const {account,button,text,actions,flags}=controls()
  replies.push(Response.json({display_name:'  Éloïse D.  ',id:'sample-id',email:'private@example.invalid'}))
  await account.refresh()
  assert.equal(requests.length,1)
  assert.equal(requests[0].url,api)
  assert.equal(requests[0].options.method,'GET')
  assert.equal(requests[0].options.headers.Authorization,'Bearer sample-access')
  assert.equal(text.textContent,'Éloïse D.')
  assert.ok(flags.has('connected'))
  await button.onclick()
  assert.deepEqual(actions,[['menu','Éloïse D.']])
  assert.equal(controls().text.textContent,'Éloïse D.')
  assert.ok(![...sessionStorage.values(),...localStorage.values()].some(s=>s.includes('private@example.invalid')))
  assert.ok(![...localStorage.values()].some(s=>s.includes('Éloïse D.')))
  account.logout()
  assert.equal(auth.cachedName(),'')
  assert.equal(auth.authorized(),false)
  assert.equal(auth.getClientId(),client)
  assert.equal(text.textContent,'Se connecter')
  assert.equal(actions.at(-1),'reset')
})
test('an absent display name falls back to the profile id',async()=>{
  signedIn()
  replies.push(Response.json({display_name:null,id:'listener-42'}))
  const {account,text}=controls()
  await account.refresh()
  assert.equal(text.textContent,'listener-42')
})
test('a profile outage preserves the current label, session and sign-out menu',async()=>{
  signedIn()
  replies.push(Response.json({display_name:'Test'}),new Response(null,{status:503}))
  const {account,button,actions,text}=controls()
  await account.refresh()
  await account.refresh()
  assert.equal(text.textContent,'Test')
  assert.equal(auth.authorized(),true)
  await button.onclick()
  assert.deepEqual(actions,[['menu','Test']])
})
test('concurrent profile and player token requests renew the session once and retain the rotated token',async()=>{
  signedIn(true)
  replies.push(Response.json({access_token:'fresh',refresh_token:'rotated',expires_in:3600}),Response.json({display_name:'Nina'}))
  const {account,text}=controls()
  const [,token]=await Promise.all([account.refresh(),auth.token()])
  assert.equal(token,'fresh')
  assert.equal(text.textContent,'Nina')
  assert.deepEqual(requests.map(r=>r.url),[oauth,api])
  assert.equal(requests[0].options.body.get('grant_type'),'refresh_token')
  assert.equal(requests[1].options.headers.Authorization,'Bearer fresh')
  assert.equal(JSON.parse(sessionStorage.getItem(sessionKey)).refresh,'rotated')
})
for(const [phase,expired] of [['profile loading',false],['token renewal',true]]){
  test('sign-out during '+phase+' prevents stale requests from restoring account details',async()=>{
    signedIn(expired)
    let finish
    replies.push(new Promise(resolve=>{finish=resolve}))
    const {account,text,actions}=controls()
    const pending=account.refresh()
    await new Promise(resolve=>setImmediate(resolve))
    assert.deepEqual(requests.map(r=>r.url),[expired?oauth:api])
    account.logout()
    finish(Response.json(expired?{access_token:'late',refresh_token:'late-refresh',expires_in:3600}:{display_name:'Late profile'}))
    await pending
    assert.equal(auth.authorized(),false)
    assert.equal(auth.cachedName(),'')
    assert.equal(text.textContent,'Se connecter')
    assert.deepEqual(actions,['reset'])
    assert.equal(requests.length,1)
  })
}
test('invalid refresh credentials clear the profile and reset the player',async()=>{
  signedIn(true)
  replies.push(Response.json({error:'invalid_grant'},{status:400}))
  const {account,text,actions}=controls()
  await account.refresh()
  assert.equal(text.textContent,'Se connecter')
  assert.equal(auth.authorized(),false)
  assert.deepEqual(actions,['reset'])
})
test('the menu sign-out forgets the Client ID, unlike the cleanup of an expired session',()=>{
  signedIn()
  const {account,text,actions}=controls()
  account.logout()
  assert.equal(auth.getClientId(),client)
  signedIn()
  account.signOut()
  assert.equal(localStorage.length+sessionStorage.length,0)
  assert.equal(auth.authorized(),false)
  assert.equal(text.textContent,'Se connecter')
  assert.deepEqual(actions,['reset','reset'])
})
