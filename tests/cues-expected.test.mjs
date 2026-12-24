import test from 'node:test'
import assert from 'node:assert/strict'
import {castorsCues} from '../dist/cues.js'

// Independently transcribed from the requested Départ column.
// A dash means "à l’oreille". An explicit 0:00 is a numeric time.
const reference = `
0:52 Seven Nation Army
0:13 Song 2
1:14 Chelsea Dagger
- Kernkraft 400 (Hardstyle)
1:32 Enter Sandman
0:57 Freed from Desire
0:40 Another One Bites the Dust
0:33 Black Betty
0:53 T.N.T.
1:13 Jump
0:39 Welcome to the Jungle
1:06 Rasputin
1:01 Lonely Boy
0:12 Barbra Streisand
0:36 Ace of Spades
0:22 Basket Case
0:03 Pretty Fly
0:44 I Believe in a Thing Called Love
1:03 Supermassive Black Hole
0:29 One More Time
1:22 Uprising
0:13 Satisfaction
- Walk This Way
1:00 Should I Stay or Should I Go
0:39 Hey Boy Hey Girl
0:13 Paint It, Black
0:55 Uptown Funk
0:56 The Kids Aren't Alright
0:52 You Shook Me All Night Long
0:09 Come Out and Play
0:37 Fat Lip
1:26 Hells Bells
1:04 Beat It
1:43 Master of Puppets
- Pjanoo
0:58 Can't Stop the Feeling!
0:27 I Gotta Feeling
0:47 The Boys Are Back in Town
0:55 Poker Face
1:00 Right Here, Right Now
0:16 Bad Romance
0:48 Where's Your Head At
0:36 We Found Love
0:35 Jumpin' Jack Flash
0:46 Don't Start Now
1:03 Self Esteem
0:33 The Rockafeller Skank
0:27 Show Me Love
0:52 Take Me Out
0:27 Hung Up
0:20 London Calling
0:24 A Little Less Conversation
0:53 One Kiss
0:34 Call Me
1:10 Groove Is in the Heart
0:46 Telephone
0:45 Music Sounds Better with You
1:11 Sexy Bitch
1:18 Don't Stop the Music
0:44 Lady (Hear Me Tonight)
0:33 Fortunate Son
0:39 This Girl
0:19 Paradise City
0:45 Titanium
1:19 Don't Stop 'Til You Get Enough
0:50 Fly Away
0:59 Blinding Lights
1:28 Thriller
0:15 Barbie Girl (Tiësto)
0:00 Who Let the Dogs Out
1:07 Bad
0:53 Tainted Love
0:42 Love Is Gone
0:46 Smooth Criminal
`.trim().split('\n').map(line => {
  const [stamp, ...words] = line.split(' ')
  const [minutes, seconds] = stamp.split(':').map(Number)
  return {title: words.join(' '), seconds: stamp === '-' ? null : minutes * 60 + seconds}
})

const normalize = title => title.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '')

test('Hockey Castors – Match has 74 ordered cues, including three manual cues and a real zero', () => {
  assert.equal(reference.length, 74)
  assert.equal(castorsCues.length, 74)
  assert.deepEqual(castorsCues.flatMap((cue, i) => cue.seconds === null ? [i + 1] : []), [4, 23, 35])
  assert.deepEqual(castorsCues.flatMap((cue, i) => cue.seconds === 0 ? [i + 1] : []), [70])
  assert.equal(castorsCues.filter(cue => Number.isInteger(cue.seconds)).length, 71)
})

test('All Castors titles and start times match the supplied Départ column in order', () => {
  for (const [i, expected] of reference.entries()) {
    const actual = castorsCues[i]
    const label = '#' + (i + 1) + ' ' + expected.title
    assert.equal(normalize(actual.title), normalize(expected.title), label + ' title')
    assert.equal(actual.seconds, expected.seconds, label + ' start time in seconds')
  }
})

import {applyCues,castorsId,cueTime,saveCue} from '../dist/cues.js'
import {Order} from '../dist/order.js'
globalThis.location=new URL('https://sillage.invalid/')
const {playBody}=await import('../dist/playback.js')

const song=i=>({id:castorsCues[i].id,uri:'spotify:track:'+castorsCues[i].id,duration:200,position:i})
const list={id:castorsId}
test('every timestamp is sent in milliseconds at the original playlist index',()=>{
 const tracks=castorsCues.map((_,i)=>song(i))
 applyCues(list,tracks)
 assert.equal(new Set(tracks.map(t=>t.id)).size,74)
 for(const [i,t] of tracks.entries()){
  const body=playBody([t],cueTime(t),list.id)
  assert.equal(body.offset.position,i)
  assert.equal(body.position_ms,(reference[i].seconds??({3:38,22:4,34:30})[i])*1000)
  assert.equal(playBody([t],0,list.id).position_ms,0)
 }
})
test('cue follows recording ID through unavailable tracks, reorder, shuffle and history',()=>{
 const tracks=[song(2),song(0),song(1),song(69),{...song(3),id:'market',originalUri:song(3).uri}]
 applyCues(list,tracks)
 assert.deepEqual(tracks.map(cueTime),[74,52,13,0,38])
 const o=new Order(tracks)
 o.now();o.jump(tracks[1]);o.now()
 assert.equal(cueTime(o.history[0]),74)
 o.shuffle();o.first(tracks[2])
 assert.equal(cueTime(o.next[0]),13)
 o.jump(o.history[0],true)
 assert.equal(cueTime(o.current),74)
 applyCues({id:'another playlist'},tracks)
 assert.deepEqual(tracks.map(cueTime),[0,0,0,0,0])
})
test('a provisional start can be adjusted, saved at zero and reset on this browser',()=>{
 const store=new Map()
 globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
 const tracks=[song(3),song(3),song(0)]
 applyCues(list,tracks)
 assert.equal(saveCue(tracks[0],39),true)
 assert.equal(cueTime(tracks[1]),39)
 applyCues(list,tracks)
 assert.equal(tracks[0].cue.custom,true)
 assert.equal(cueTime(tracks[0]),39)
 saveCue(tracks[0],0);applyCues(list,tracks)
 assert.equal(cueTime(tracks[0]),0)
 saveCue(tracks[0],null);applyCues(list,tracks)
 assert.equal(cueTime(tracks[0]),38)
 assert.equal(cueTime(tracks[2]),52)
 assert.equal(tracks[0].cue.custom,false)
 delete globalThis.localStorage
})
