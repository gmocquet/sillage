import test from 'node:test'
import assert from 'node:assert/strict'
import {Order} from '../dist/order.js'

const start=()=>new Order(['one','two','three','four','five','six'])
const playing=()=>{const order=start();order.now();return order}
const pick=(order,song)=>{order.jump(song);order.now()}
const next=order=>pick(order,order.next[0])

test('the playlist resumes where it was after a track picked further down',()=>{
 const order=playing()
 pick(order,'four')
 assert.deepEqual(order.next,['two','three','five','six'])
 next(order)
 assert.equal(order.current,'two')
 next(order);next(order)
 assert.equal(order.current,'five')
})

test('several picks in a row still lead back to the playlist',()=>{
 const order=playing()
 pick(order,'four');pick(order,'six')
 assert.deepEqual(order.next,['two','three','five'])
 assert.deepEqual(order.history,['four','one'])
})

test('a first pick in an untouched playlist leads back to its first track',()=>{
 const order=start()
 pick(order,'three')
 assert.deepEqual(order.next,['one','two','four','five','six'])
})

test('a pick replaced before it plays returns to its place',()=>{
 const order=playing()
 order.jump('four');order.jump('six')
 assert.deepEqual(order.next,['two','three','four','five'])
})

test('skipping quickly never comes back to the skipped track',()=>{
 const order=playing()
 order.jump('two');order.jump('three')
 assert.deepEqual(order.next,['four','five','six','two'])
})

test('a pick keeps the shuffled order, and the playlist order comes back after it',()=>{
 const order=playing()
 order.shuffle();order.next=['five','two','six','four','three']
 pick(order,'six')
 assert.deepEqual(order.next,['five','two','four','three'])
 order.shuffle()
 assert.deepEqual(order.next,['two','three','four','five'])
})

test('an already played track leads back to the interrupted one',()=>{
 const order=playing()
 next(order)
 order.jump('one',true);order.now()
 assert.deepEqual(order.next,['two','three','four','five','six'])
})

// Spotify follows long playlists by itself. It must not once a track was picked.
test('Spotify is given the exact order as soon as it differs from the playlist',()=>{
 const order=playing()
 assert.equal(order.custom,false)
 next(order)
 assert.equal(order.custom,false)
 pick(order,'five')
 assert.equal(order.custom,true)
 next(order)
 assert.equal(order.custom,true)
 assert.equal(order.copy().custom,true)
 const queued=playing()
 queued.first('four')
 assert.equal(queued.custom,true)
})
