import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {configModule} from '../config.mjs'

const id='ab'.repeat(16)
const load=async env=>(await import('data:text/javascript,'+encodeURIComponent(configModule(env)))).clientId

test('the Client ID of the environment reaches the site',async()=>{
 assert.equal(await load({SPOTIFY_CLIENT_ID:' '+id.toUpperCase()+'\n'}),id)
})
test('a build without configuration stays usable for the demo',async()=>{
 assert.equal(await load({}),'')
})
test('a missing or wrong secret stops the deployment without revealing it',()=>{
 for(const value of ['','secret-value',id+'0',"'+alert(1)+'"]){
  assert.throws(()=>configModule({SPOTIFY_CLIENT_ID:value}),error=>
   /SPOTIFY_CLIENT_ID/.test(error.message)&&(!value||!error.message.includes(value)))
 }
})
test('the generated file cannot be committed',async()=>{
 const ignored=await readFile(new URL('../.gitignore',import.meta.url),'utf8')
 assert.ok(ignored.split('\n').includes('dist/config.js'))
})
