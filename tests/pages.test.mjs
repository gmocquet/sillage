import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { castorsCues, applyCues, castorsId } from '../dist/cues.js'
const site = 'https://gmocquet.github.io/sillage/'
const dir = new URL('../dist/',import.meta.url)
const read = path => readFile(new URL(path,dir),'utf8')
test('Spotify returns to the Pages directory without the OAuth query or fragment',async()=>{
 for(const route of ['', 'index.html', '?code=fixture&state=state', '#connexion']){
  globalThis.location=new URL(site+route)
  const {redirectURI}=await import('../dist/spotify.js?fixture='+encodeURIComponent(route))
  assert.equal(redirectURI,site)
 }
 assert.ok((await read('app.js')).includes("auth.redirectURI.slice('https://'.length)"))
})
test('links and asset references stay under the project and resolve locally',async()=>{
 const files=await readdir(dir,{recursive:true})
 for(const file of files.filter(f=>/\.(js|html|css)$/.test(f))){
  const content=await read(file)
  const paths=file.endsWith('.html')?[...content.matchAll(/(?:href|src)="([^"]+)"/g)]:
    file.endsWith('.js')?[...content.matchAll(/from ['"](\.\/[^'"]+)['"]/g)]:
    [...content.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)]
  for(const [,path] of paths){
   if(path.startsWith('data:'))continue
   const ref=new URL(path,new URL(file,site))
   assert.ok(ref.href.startsWith(site),path)
   assert.ok((await stat(new URL(ref.pathname.slice(new URL(site).pathname.length),dir))).size>0,path)
  }
 }
})
test('all six demo recordings have artwork and waveform metadata',async()=>{
 const waves=JSON.parse(await read('audio/waves.json'))
 assert.equal(waves.length,6)
 for(let i=1;i<=6;i++){
  assert.ok(waves[i-1].duration>0)
  for(const file of ['audio/'+i+'.mp3','covers/'+i+'.jpg'])assert.ok((await stat(new URL(file,dir))).size>1000)
 }
})
test('Castors presets are only applied to the matching Spotify playlist',()=>{
 const tracks=castorsCues.map(c=>({id:c.id,duration:900}))
 assert.equal(tracks.length,74)
 applyCues({id:castorsId},tracks)
 assert.ok(tracks.every(t=>Number.isFinite(t.cue.time)))
 for(const list of [{id:castorsId,demo:true},{id:'other'}]){
  applyCues(list,tracks)
  assert.ok(tracks.every(t=>!t.cue))
 }
})
