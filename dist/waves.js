// Spotify does not expose the signal. Its timeline uses a deterministic ornamental envelope.
function indicative(id){
 let seed=1;
 for(const c of id) seed=(Math.imul(seed,31)+c.charCodeAt(0))>>>0
 const rand=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
 let level=.55
 return Array.from({length:480},(_,i)=>{
  if(i%24===0) level=.28+rand()*.66
  return level*(.35+.65*rand())*Math.min(1,(480-i)/20,(i+2)/12)
 })
}
function draw(el){
 const canvas=el.querySelector('canvas'), w=el.clientWidth, h=el.clientHeight
 if(!w||!h||!el.song)return
 const data=el.song.peaks||indicative(el.song.id)
 const scale=Math.min(3,window.devicePixelRatio||1)
 const big=el.id==='mainWave'
 canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
 const ctx=canvas.getContext('2d')
 if(!ctx)return
 ctx.scale(scale,scale)
 const gap=big? (w<360?3.5:4) : (w<150?2.45:3.35)
 const count=Math.floor(w/gap), width=w/count, bar=width*(big?.64:.63)
 const mid=h/2
 ctx.lineCap='round'
 ctx.lineWidth=bar
 ctx.beginPath()
 for(let i=0;i<count;i++){
  const start=Math.floor(i*data.length/count),end=Math.floor((i+1)*data.length/count)
  const slice=data.slice(start,Math.max(end,start+1))
  const peak=Math.max(...slice), v=peak*.37+slice[Math.floor(slice.length/2)]*.63
  const size=Math.max(.4, Math.pow(v,1.22)*mid*(big?.94:.85))
  const x=(i+.5)*width
  ctx.moveTo(x,mid-size);ctx.lineTo(x,mid+size)
 }
 ctx.strokeStyle=big?'#a29a99':'#7a7984'
 ctx.stroke()
 if(big){ctx.globalCompositeOperation='source-atop';ctx.fillStyle='#ff7846';ctx.fillRect(0,0,w*el.fraction,h)}
}
const resizer=new ResizeObserver(entries=>entries.forEach(e=>draw(e.target)))
export function wave(el,song,onSeek,format,big=false){
 el.song=song;el.fraction=0;resizer.observe(el)
 if(el.bound){draw(el);return}
 el.bound=true
 const ratio=e=>{const r=el.getBoundingClientRect();return Math.min(1,Math.max(0,(e.clientX-r.left)/r.width))}
 let held=false,handledAt=-Infinity
 const peek=document.getElementById('peek')
 const preview=e=>{
  if(!big)return
  const part=ratio(e)
  peek.hidden=false;peek.style.left=Math.max(.07,Math.min(.93,part))*100+'%'
  peek.textContent=format(part*el.song.duration)
  if(held){el.scrubbing=true;paint(el,part*el.song.duration,format)}
 }
 const cancel=()=>{held=false;el.scrubbing=false;if(big)peek.hidden=true}
 el.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0)return
  el.before=el.fraction*el.song.duration;held=true;el.setPointerCapture(e.pointerId);preview(e)
 })
 el.addEventListener('pointermove',preview)
 el.addEventListener('pointercancel',()=>{cancel();if(big)paint(el,el.before,format)})
 el.addEventListener('pointerleave',()=>{if(!held&&big)peek.hidden=true})
 el.addEventListener('pointerup',e=>{
  if(!held||!e.isPrimary)return
  const time=ratio(e)*el.song.duration;handledAt=performance.now();cancel();onSeek(time)
 })
 el.addEventListener('click',e=>{
  // Safari and assistive controls can deliver click alone. Deduplicate
  // clicks synthesized just after the pointerup on the same waveform.
  if(performance.now()-handledAt<480)return
  if(e.detail===0&&e.clientX===0)onSeek(big?el.fraction*el.song.duration:0)
  else onSeek(ratio(e)*el.song.duration)
 })
 if(big)el.addEventListener('keydown',e=>{
  const seconds=el.song.duration*el.fraction
  const actions={ArrowLeft:seconds-5,ArrowRight:seconds+5,ArrowUp:seconds+5,ArrowDown:seconds-5,Home:0,End:el.song.duration-.5}
  if(e.key in actions){e.preventDefault();onSeek(Math.max(0,Math.min(el.song.duration,actions[e.key])))}
 })
}
export function paint(el,seconds,format){
 if(!el.song)return
 const part=Math.max(0,Math.min(1,seconds/el.song.duration))
 el.style.setProperty('--pct',(part*100)+'%')
 document.getElementById('mini').style.setProperty('--progress',part*100+'%')
 document.getElementById('elapsed').textContent=format(seconds)
 el.setAttribute('aria-valuenow',Math.round(part*100))
 el.setAttribute('aria-valuetext',format(seconds)+' sur '+format(el.song.duration))
 if(el.fraction!==part){el.fraction=part;draw(el)}
}
export function removeWaves(root){root.querySelectorAll('.small-wave').forEach(el=>resizer.unobserve(el))}
