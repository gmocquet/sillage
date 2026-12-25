import {icon,setIcon} from './icons.js'
import {applyCues,cueTime,maxCue,saveCue} from './cues.js'
import {wave,paint,removeWaves} from './waves.js'
import {Order} from './order.js'
import {Account} from './account.js'
import * as auth from './spotify.js'
import {clientId} from './config.js'
import {Playback,sameSong} from './playback.js'

const $=id=>document.getElementById(id)
const audio=$('sound'), sheet=$('sheet'), body=$('modalBody'), mainWave=$('mainWave')
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const format=s=>Math.floor(Math.max(0,s)/60)+':'+String(Math.floor(Math.max(0,s)%60)).padStart(2,'0')
const amount=n=>n+' titre'+(n>1?'s':'')
const spotifyUrl=(kind,id)=>'https://open.spotify.com/'+kind+'/'+encodeURIComponent(id)
const clean=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase()
const bind=(id,fn)=>$(id).onclick=fn
// The signed-out view must be available even when waves.json fails to load.
const demoMeta=[['Soleil rouge','Malo Rive',49.6],['Palm Springs','June Atlas',48.4293],['Vertige','Nora Vale',47.3143],['Brume','Søren',45.2363],['Reflets','Alba Club',53.0286],['Nuit express','Studio Minuit',45.2363]]
const demo=demoMeta.map(([title,artist,duration],index)=>({
 index,id:'demo'+index,title,artist,duration,cover:'covers/'+(index+1)+'.jpg',src:'audio/'+(index+1)+'.mp3'
}))
const tints=['153,54,23','33,60,130','137,26,38','69,93,76','83,59,135','133,63,20']
let list,order,live=false,playing=false,position=0,stamp=0,repeat=false,ended=false,playlistCache=null,toastTimer,dialogId=0
let nextPoll=0,boundaryPoll=0,started=false,srcId,loadId=0
let starting=false,pendingAction=null,retryRequest=null
const player=new Playback(syncWeb,onStale,notify,outputLabel,outputFailure)
document.querySelectorAll('[data-icon]').forEach(el=>setIcon(el,el.dataset.icon,el.getAttribute('aria-label')))
function notify(text){
 $('toast').textContent=text;$('toast').hidden=false
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,4400)
}
function modal(title,content){
 $('modalTitle').textContent=title;body.innerHTML=content
 if(!sheet.open)sheet.showModal()
 sheet.scrollTop=0;return ++dialogId
}
bind('close',()=>sheet.close())
sheet.addEventListener('click',e=>{if(e.target===sheet){const r=sheet.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)sheet.close()}})
sheet.addEventListener('close',()=>{if(!sheet.open){dialogId++}})
function rowBtn(id,ic,label){return '<button class="row" id="'+id+'">'+icon(ic)+escape(label)+'</button>'}
function showError(message,back){
 modal('Lecture Spotify','<p>'+escape(message)+'</p><button id="back" class="cta secondary">Retour</button>')
 bind('back',back||(()=>sheet.close()))
}
function resetSession(){
 // Invalidate pending playlist loads and remove personal data synchronously.
 ++dialogId
 playlistCache=null
 pendingAction=retryRequest=null
 if(sheet.open)sheet.close()
 body.replaceChildren()
 $('modalTitle').textContent=''
 $('retryPanel').hidden=true
 $('retryReason').textContent=$('retryTitle').textContent=''
 clearTimeout(toastTimer)
 $('toast').hidden=true
 $('toast').textContent=''
 const wasLive=live
 live=false
 player.destroy()
 if(wasLive)openDemo()
}
auth.configure(clientId)
const account=new Account($('account'),$('accountText'),connect,accountMenu,resetSession)
function accountMenu(name){
 modal(name,'<p class="identity"><span data-icon="spotify">'+icon('spotify')+'</span>Compte Spotify connecté</p>'+
 rowBtn('myLists','library','Mes playlists')+
 rowBtn('toDemo','play','Écouter la démo')+
 rowBtn('changeAccount','spotify','Changer de compte Spotify')+
 rowBtn('logout','logout','Se déconnecter')+
 '<p class="sm">Efface aussi tes repères personnels de ce navigateur, puis ferme ta session Spotify.</p>')
 bind('myLists',()=>library())
 bind('toDemo',()=>{openDemo();sheet.close()})
 bind('changeAccount',switchAccount)
 bind('logout',signOut)
}
function signOut(){
 try{account.signOut()}
 finally{auth.endSpotifySession()}
 notify('Toutes tes données Sillage sont effacées de ce navigateur.')
}
async function switchAccount(){
 // End only this Sillage session. Never sign out other Spotify clients.
 account.logout()
 if(window.self!==window.top||/ChatGPT/i.test(navigator.userAgent))return connect()
 try{await auth.authorize(true)}
 catch(e){connect(e.message)}
}
function connect(message=''){
 const embedded=window.self!==window.top||/ChatGPT/i.test(navigator.userAgent)
 const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)
 const openExternally=embedded?
 '<div class="handoff"><strong>Ouvre Sillage V2 dans ton navigateur</strong><p>Utilise le même navigateur pour te connecter et écouter tes titres.</p>'+
 (ios&&location.protocol==='https:'?'<a class="cta secondary" rel="noreferrer" href="x-safari-https://'+escape(auth.redirectURI.slice('https://'.length))+'">Ouvrir dans Safari</a>':'')+
 (window.self!==window.top?'<a class="cta" rel="noopener noreferrer" target="_blank" href="'+escape(auth.redirectURI)+'">Ouvrir dans le navigateur</a>':'')+
 '<button type="button" class="copyLink" id="copyLink">Copier le lien de Sillage V2</button></div>':''
 const setup='<details class="details setup"><summary>Première utilisation ? Configurer Spotify</summary>'+
 '<p class="setup-intro">À faire une seule fois. Dans le <a target="_blank" rel="noopener noreferrer" href="https://developer.spotify.com/dashboard">tableau de bord Spotify</a>, ouvre ton application. Ajoute cette adresse aux <strong>Redirect URIs</strong> sans supprimer les autres, puis enregistre.</p>'+
 '<div class="copy"><code id="redirect" aria-label="Adresse de retour">'+escape(auth.redirectURI)+'</code><button id="copy" type="button">Copier</button></div>'+
 '<p class="setup-help">Vérifie que <strong>Web API</strong> et <strong>Web Playback SDK</strong> sont activés dans cette application.</p></details>'
 modal('Connexion à Spotify',
 (message?'<p role="alert" class="error">'+escape(message)+'</p>':'')+openExternally+
 (window.self!==window.top?'':(
 '<form id="login"><p id="loginError" class="error" role="alert" hidden></p>'+
 '<button type="submit" class="cta"><span data-icon="spotify">'+icon('spotify')+'</span>Continuer avec Spotify</button></form>'+
 '<p class="sm">Ton e-mail et ton mot de passe se saisissent chez Spotify. Compte Premium requis.</p>'+setup)))
 const copy=async button=>{
  try{await navigator.clipboard.writeText(auth.redirectURI);button.textContent='Copié !'}
  catch{
   if(!$('redirect')){button.textContent=auth.redirectURI;return}
   const range=document.createRange()
   range.selectNodeContents($('redirect'))
   const selection=window.getSelection()
   selection.removeAllRanges();selection.addRange(range)
   button.textContent='Sélectionné'
  }
 }
 if($('copyLink'))bind('copyLink',e=>copy(e.currentTarget))
 if(!$('login'))return
 bind('copy',e=>copy(e.currentTarget))
 $('login').onsubmit=async e=>{
  e.preventDefault()
  const btn=$('login').querySelector('button');btn.disabled=true
  $('loginError').hidden=true
  try{await auth.authorize()}
  catch(e){$('loginError').textContent=e.message;$('loginError').hidden=false}
  finally{btn.disabled=false}
 }
}
function playlistRow(p,i){
 return '<button class="row playlist-choice '+(p.id===list?.id?'chosen':'')+'" data-index="'+i+'">'+
 (p.cover?'<img loading="lazy" alt="" src="'+escape(p.cover)+'">':icon('library'))+
 '<span class="song-text"><b>'+escape(p.name)+'</b><small>'+(p.total==null?'Nombre indisponible':amount(p.total))+(p.demo?' · Démo':'')+'</small></span>'+
 (p.id===list?.id?icon('check'):'')+'</button>'
}
function demoInfo(index=0){
 const sets=[['Électro solaire',[0,1,2,3,4,5]],['Nuit magnétique',[2,5,4]],['Au ralenti',[3,1,0]]]
 const [name,ids]=sets[index]
 return {id:'demo-'+index,name,total:ids.length,cover:'covers/'+(ids[0]+1)+'.jpg',demo:true,tracks:ids.map(i=>demo[i])}
}
// Only probe uncertain counts. Serialize requests, stop when the dialog
// changes, and cap work even for accounts with many empty playlists.
async function verifyCounts(items,key){
 let remaining=8
 const current=()=>sheet.open&&key===dialogId
 for(const [i,p] of items.entries()){
  if(p.total!=null)continue
  if(!current()||!auth.authorized()||remaining===0)return
  remaining--
  const label=()=>$('options').querySelector('[data-index="'+i+'"] small')
  const before=label()
  if(before)before.textContent='Vérification…'
  let total=null
  try{total=await auth.playlistCount(p.id)}
  catch(e){if(e.status===429||e.status===401||!e.status)remaining=0}
  if(!current())return
  p.total=total;p.verified=total!=null
  const after=label()
  if(after)after.textContent=total==null?'Nombre indisponible':amount(total)
 }
}
async function library(refresh=false){
 const connected=auth.authorized()
 const key=modal('Mes playlists',connected?'<p role="status">Chargement des playlists…</p>':'')
 let error=''
 if(connected){
  try{
   const fresh=await auth.playlists()
   if(!sheet.open||key!==dialogId)return
   if(!refresh){
    // Reuse a verified count only for the exact same playlist revision.
    const known=new Map((playlistCache||[]).map(p=>[p.id,p]))
    for(const p of fresh){
     const old=known.get(p.id)
     if(p.snapshot&&p.snapshot===old?.snapshot&&old.verified){
      p.total=old.total;p.verified=true
     }
    }
   }
   playlistCache=fresh
  }catch(e){error=e.message;account.render()}
 }
 if(!sheet.open||key!==dialogId)return
 if(connected&&!auth.authorized()){account.logout();connect(error||'Ta session Spotify a expiré.');return}
 const items=connected?(playlistCache||[]):[]
 body.innerHTML=(connected?
  (error?'<p class="error">'+escape(error)+(items.length?' Dernière liste connue.':'')+'</p>':'')+
  (items.length?'<input class="field" type="search" id="playlistQuery" placeholder="Rechercher une playlist" aria-label="Rechercher une playlist">':error?'':'<p>Aucune playlist dans ta bibliothèque Spotify.</p>')+
  '<div id="options"></div>'+rowBtn('refresh','refresh','Actualiser')+
  (!auth.authorized()?rowBtn('again','spotify','Se reconnecter'):'')+'<h3>Sur cet appareil</h3>':
  '<p>Connecte Spotify pour retrouver tes playlists, ou essaie le lecteur avec six morceaux de démo.</p><button class="cta" id="signin"><span data-icon="spotify">'+icon('spotify')+'</span>Se connecter</button>'+rowBtn('configure','settings','Réglages Spotify'))+
  [0,1,2].map(i=>playlistRow(demoInfo(i),-1-i)).join('')
 if(connected){
  const render=()=>{
   const q=clean($('playlistQuery')?.value||'')
   $('options').innerHTML=items.map((p,i)=>clean(p.name).includes(q)?playlistRow(p,i):'').join('')||(q?'<p>Pas de résultat.</p>':'')
  }
  render()
  if(!error)verifyCounts(items,key)
  if($('playlistQuery'))$('playlistQuery').oninput=render
  bind('refresh',()=>library(true))
  if($('again'))bind('again',()=>connect())
 }else{bind('signin',()=>account.signIn());bind('configure',()=>connect())}
 body.querySelectorAll('.playlist-choice[data-index^="-"]').forEach(btn=>{
  btn.classList.add('demo-choice')
  btn.onclick=()=>{const index=-1-Number(btn.dataset.index);if(list?.id!=='demo-'+index)openDemo(index);sheet.close()}
 })
 if(connected)$('options').onclick=e=>{
  const btn=e.target.closest('.playlist-choice')
  if(btn)openPlaylist(items[+btn.dataset.index])
 }
}
async function openPlaylist(p){
 if(live&&p.id===list.id&&p.snapshot===list.snapshot&&(p.total===list.total||(p.total==null&&p.snapshot))){sheet.close();return}
 const key=modal(p.name,'<p id="progress" role="status">Chargement des titres…</p>')
 const ready=player.ready()
 try{
  let rawCount=0
  const tracks=await auth.loadTracks(p.id,(n,total)=>{
   rawCount=n
   if(dialogId===key&&$('progress'))$('progress').textContent=n+' sur '+Math.max(n,total)+' titres…'
  })
  if(!sheet.open||key!==dialogId)return
  // Count every playlist entry, including ones filtered out of playback.
  p.total=rawCount;p.verified=true
  if(!tracks.length)throw new Error('Cette playlist ne contient aucun morceau disponible en streaming.')
  // Show the tracks once a single tap can start them.
  $('progress').textContent='Préparation du lecteur…'
  await ready
  if(!sheet.open||key!==dialogId)return
  setList(p,tracks)
  sheet.close()
  if(tracks.length<p.total)notify('Les fichiers locaux, podcasts et titres indisponibles ont été ignorés.')
 }catch(e){if(sheet.open&&key===dialogId){if(!auth.authorized()){account.logout();connect(e.message)}else showError(e.message,()=>library())}}
}
bind('library',()=>library());bind('change',()=>library())
let reconnectedAt=0,resumedAt=0,wantedUntil=0
// One tap starts at most one track by itself, and only while it is recent.
document.addEventListener('click',()=>{wantedUntil=Date.now()+30000},true)
function startWhenReady(){
 if(!retryRequest?.waiting||retryRequest.idle||!player.webId||player.busy||document.hidden||
    sheet.open||Date.now()>wantedUntil)return
 wantedUntil=0
 retryHere()
}
// Coming back to Safari may find the player disconnected. Reconnect before the
// next tap instead of asking for one, but let a lasting outage show.
function reconnect(){
 if(!live||document.hidden||player.issue!=='retry'||Date.now()-reconnectedAt<30000)return
 reconnectedAt=Date.now()
 player.init()
}
function outputLabel(name){
 $('deviceLabel').textContent=name
 if(player.webError&&!auth.authorized()){account.render()}
 if(!live||!order)return
 if(player.webError&&!player.busy&&!retryRequest){
  retryTrack({target:order.copy(),at:clock(),idle:true},player.webError)
 }
 if(player.webError)queueMicrotask(reconnect)
 // Nothing was playing: once reconnected, there is nothing left to ask.
 if(player.webId&&retryRequest?.idle){retryRequest=null;$('retryPanel').hidden=true}
 if(retryRequest)updateRetry()
 if(player.webId)queueMicrotask(startWhenReady)
 controls()
}
function outputFailure(message,again){
 if(!live||!order)return
 const at=clock(),target=order.copy()
 setTime(at,false)
 // Take up an interrupted track again, unless it keeps failing.
 if(again&&!document.hidden&&Date.now()-resumedAt>60000){
  resumedAt=Date.now();wantedUntil=resumedAt+30000
  if(player.webId)return queueMicrotask(()=>startTrack(target,at))
 }
 retryTrack({target,at},message)
}
bind('info',()=>modal('Onde indicative','<p>Spotify ne fournit pas le signal audio des titres à ce lecteur. Les barres servent de repères visuels. Le curseur et les temps suivent la lecture Spotify.</p><p>Touche un point de l’onde pour aller à cet instant. En démo, les ondes sont calculées à partir des enregistrements.</p>'))

function openDemo(index=0){
 const p=demoInfo(index)
 setList(p,p.tracks)
}
function setList(p,tracks){
 ++loadId;starting=false;retryRequest=pendingAction=null;$('retryPanel').hidden=true
 if(!p.demo)player.leavePlaylist()
 else if(live||player.webId)player.destroy()
 else player.stopSync()
 applyCues(p,tracks)
 order=new Order(tracks);list=p;live=!p.demo;started=false;ended=false;repeat=false
 position=p.id==='demo-0'?15:cueTime(order.current);playing=false
 searchMode(false,false)
 $('deviceLabel').textContent=player.label
 $('playlist').textContent=p.name;$('demoTag').hidden=live
 $('change').title='Changer de playlist'
 $('info').hidden=!live;$('device').hidden=!live;document.querySelector('.volume').hidden=live
 document.body.classList.toggle('live',live)
 document.querySelector('.player').classList.toggle('live',live)
 summary();render()
 window.scrollTo(0,0)
 // The old playlist has already left the screen, even if audio setup fails.
 audio.pause()
 audio.loop=false
 if(live){
  if(srcId){srcId=null;audio.removeAttribute('src');audio.load()}
  if(!player.webError)player.init()
  if(player.webError&&!retryRequest)retryTrack({target:order.copy(),at:position},player.webError)
 }
 else prepareAudio(order.current,position)
}
function summary(){
 if(!order)return
 const seconds=Math.floor(order.all.reduce((sum,t)=>sum+t.duration,0)), total=Math.floor(seconds/60)
 $('summary').textContent=amount(live?list.total:order.all.length)+(innerWidth<=380||live&&innerWidth<641?'':' · '+(total>=60?Math.floor(total/60)+' h ':'')+(total?(total%60)+' min':seconds+' s'))
}
addEventListener('resize',summary)
function render(){
 const s=order.current
 $('cover').src=$('miniArt').src=s.cover||'logo.svg'
 $('cover').alt='Pochette de '+s.title
 document.querySelector('.player').style.setProperty('--tint',live?'74,65,66':tints[s.index])
 $('title').textContent=$('miniTitle').textContent=s.title
 $('title').parentElement.classList.toggle('long',s.title.length>16)
 $('title').title=s.title
 $('artist').textContent=$('miniArtist').textContent=s.artist
 $('artist').title=s.artist
 ;['title','art'].forEach(id=>{
  if(live)$(id).href=spotifyUrl('track',s.id)
  else $(id).removeAttribute('href')
 })
 $('duration').textContent=format(s.duration)
 document.title=s.title+' — '+s.artist+' · Sillage V2'
 renderCue(s)
 wave(mainWave,s,at=>seek(at,true),format,true)
 updateModes();controls();draw();renderRows()
}
const provisional=song=>song.cue?.seconds===null&&!song.cue.custom
const cueLabel=song=>(provisional(song)?'≈ ':'')+format(cueTime(song))
function markCue(element,song){
 element.classList.toggle('has-cue',!!song.cue)
 element.style.setProperty('--cue',100*cueTime(song)/song.duration+'%')
}
function renderCue(song){
 const btn=$('cue')
 btn.hidden=!song.cue
 $('info').hidden=!live
 $('info').classList.toggle('compact',!!song.cue)
 markCue(mainWave,song)
 if(!song.cue)return
 btn.innerHTML=icon('flag')+'Départ '+cueLabel(song)
 btn.ariaLabel='Régler le départ à '+cueLabel(song)
}
bind('cue',()=>editCue(order.current,false))
function editCue(song,past){
 const cue=song.cue
 if(!cue)return
 const max=maxCue(song)
 const here=order.current===song&&started?Math.floor(clock()):null
 let value=cue.time
 modal('Point de départ',
  '<div class="retry-song"><img alt="" src="'+escape(song.cover||'logo.svg')+'"><div><strong>'+escape(song.title)+'</strong><br><span>'+escape(song.artist)+'</span></div></div>'+
  '<p class="cue-moment">'+(provisional(song)?'<strong>Départ provisoire</strong> · ':'')+escape(cue.moment)+'</p>'+
  '<div class="cue-adjust"><button id="minus" aria-label="Retirer une seconde">−1 s</button><output id="cueTime" aria-live="polite"></output><button id="plus" aria-label="Ajouter une seconde">+1 s</button></div>'+
  '<input type="range" min="0" max="'+max+'" step="1" id="cueRange" aria-label="Début du titre">'+
  '<div class="cue-scale"><span>0:00</span><span>'+format(song.duration)+'</span></div>'+
  (here===null?'':'<button id="cueHere">Prendre la position à l’ouverture · '+format(here)+'</button>')+
  '<button class="cta here" id="cueTry">'+icon('play')+'Enregistrer et lire</button>'+
  '<button class="cta secondary" id="cueSave">Enregistrer sans lire</button>'+
  '<div class="cue-footer"><button id="cueReset">Rétablir '+format(cue.initial)+'</button><span>Dans ce navigateur</span></div>')
 const update=at=>{
  value=Math.max(0,Math.min(max,at))
  $('cueTime').textContent=format(value)
  $('cueRange').value=value
  $('cueRange').setAttribute('aria-valuetext',format(value))
  $('cueRange').style.setProperty('--vol',100*value/(max||1)+'%')
  $('minus').disabled=value===0;$('plus').disabled=value===max
 }
 const commit=(time,listen)=>{
  const saved=saveCue(song,time)
  sheet.close()
  if(order.current===song&&!started&&!playing&&!starting)position=cue.time
  renderCue(order.current);draw();renderRows()
  if(!saved)notify('Départ modifié pour cette session seulement.')
  else if(!listen)notify('Départ enregistré à '+format(cue.time)+'.')
  if(listen)playAt(song,cue.time,past)
 }
 bind('minus',()=>update(value-1));bind('plus',()=>update(value+1))
 $('cueRange').oninput=e=>update(Number(e.target.value))
 if(here!==null)bind('cueHere',()=>update(here))
 bind('cueSave',()=>commit(value,false));bind('cueTry',()=>commit(value,true))
 bind('cueReset',()=>commit(null,false))
 update(value)
}
function updateModes(){
 $('repeat').setAttribute('aria-pressed',repeat)
 $('repeat').title=repeat?'Désactiver la répétition':'Répéter le titre'
 $('repeat').ariaLabel=$('repeat').title
 $('shuffle').setAttribute('aria-pressed',order.shuffled)
 $('shuffle').title=order.shuffled?'Revenir à l’ordre de la playlist':'Mélanger les titres à suivre'
 $('shuffle').disabled=order.next.length<2&&!order.shuffled
}
function controls(){
 const preparing=live&&!player.webId&&!player.webError
 const wait=live&&(starting||preparing)
 for(const id of ['toggle','miniToggle','prev','shuffle','repeat']){
  $(id).disabled=wait||(id==='shuffle'&&order.next.length<2&&!order.shuffled)
 }
 document.querySelector('.player').classList.toggle('starting',wait)
 for(const id of ['toggle','miniToggle'])setIcon($(id),playing?'pause':'play',wait?'Connexion en cours':playing?'Pause':ended?'Réécouter':'Lire')
 $('next').disabled=$('miniNext').disabled=wait||!order.next.length
 $('status').textContent=preparing?'Connexion…':starting?'Démarrage…':ended?'Terminé':playing?'En lecture':started?'En pause':'Prêt'
 document.querySelector('.player').classList.toggle('playing',playing)
}
function renderRows(){
 const q=clean($('query').value)
 for(const name of ['queue','history']){
  const root=$(name),past=name==='history'
  const songs=past?order.history:order.next
  $(name+'Count').textContent=songs.length
  removeWaves(root);root.replaceChildren()
  const keep=q?songs.filter(x=>clean(x.title+' '+x.artist).includes(q)):songs
  if(!keep.length){
   root.innerHTML='<p class="empty">'+(q?'Aucun titre correspondant.':past?'Les titres que tu as écoutés apparaîtront ici.':'Fin de la playlist.')+'</p>'
   continue
  }
  let visible=0
  function append(){
   root.querySelector('.more-rows')?.remove()
   const fragment=document.createDocumentFragment()
   for(const song of keep.slice(visible,visible+40)){
    const row=document.createElement('div')
    row.className='track'
    const label=escape(song.title+' — '+song.artist)
    const cue=song.cue?'<span class="row-cue" aria-label="Départ '+cueLabel(song)+'">'+(provisional(song)?'≈':'')+format(cueTime(song))+'</span>':''
    row.innerHTML='<button class="song-button" aria-label="Lire '+label+'"><span class="thumb"><img loading="lazy" src="'+escape(song.cover||'logo.svg')+'" alt=""><span>'+icon('play')+'</span></span>'+
     '<span class="song-text"><b>'+escape(song.title)+'</b><small>'+escape(song.artist)+'</small></span></button>'+
     '<button class="small-wave" aria-label="Lire '+label+' à cet endroit"><canvas></canvas></button>'+
     '<span class="length">'+cue+format(song.duration)+'</span><button aria-label="Options pour '+label+'" class="icon more">'+icon('more')+'</button>'
    row.querySelector('.song-button').onclick=()=>playAt(song,cueTime(song),past)
    row.querySelector('.more').onclick=()=>options(song,past)
    markCue(row.querySelector('.small-wave'),song)
    wave(row.querySelector('.small-wave'),song,t=>playAt(song,t,past),format)
    fragment.append(row)
   }
   visible+=40;root.append(fragment)
   if(visible<keep.length){
    const btn=document.createElement('button');btn.className='cta secondary more-rows';btn.textContent='Afficher plus de titres';btn.onclick=append;root.append(btn)
   }
  }
  append()
 }
}
function options(song,past){
 modal(song.title,'<p>'+escape(song.artist)+' · '+format(song.duration)+'</p>'+rowBtn('now','play',past?'Réécouter':'Lire maintenant')+
 (song.cue?rowBtn('editCue','flag','Régler le départ · '+cueLabel(song)):'')+
 (order.next[0]!==song?rowBtn('first','queue','Lire juste après'):'')+
 (live?'<a class="row" rel="noopener noreferrer" target="_blank" href="'+spotifyUrl('track',song.id)+'"><span data-icon="spotify">'+icon('spotify')+'</span>Ouvrir dans Spotify</a>':''))
 bind('now',()=>{sheet.close();playAt(song,cueTime(song),past)})
 if(song.cue)bind('editCue',()=>editCue(song,past))
 if($('first'))bind('first',()=>{sheet.close();editQueue(o=>o.first(song),'Prochain titre · '+song.title)})
}
function searchMode(open,redraw=true){
 $('searchBox').classList.toggle('active',open)
 $('search').setAttribute('aria-expanded',open)
 $('query').hidden=$('clear').hidden=!open
 if(open)$('query').focus()
 else{$('query').value='';if(redraw&&order)renderRows()}
}
bind('search',()=>searchMode(true));bind('clear',()=>searchMode(false))
$('query').oninput=renderRows
$('query').onkeydown=e=>{if(e.key==='Escape')searchMode(false)}
bind('showHistory',()=>{
 $('history').hidden=!$('history').hidden
 $('showHistory').setAttribute('aria-expanded',!$('history').hidden)
})
bind('toTop',()=>window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}))
new IntersectionObserver(([entry])=>{$('mini').hidden=entry.boundingClientRect.bottom>0||entry.isIntersecting}).observe(document.querySelector('.player'))

let requestedTime=0
function applyDemoPosition(){
 if(live||!order||Math.abs(audio.currentTime-requestedTime)<.05)return
 try{audio.currentTime=requestedTime}
 catch{
  // Some browsers reject seeking before metadata is available.
  if(audio.readyState>0)notify('Position indisponible sur ce morceau de démo.')
 }
}
audio.addEventListener('loadedmetadata',applyDemoPosition)
function prepareAudio(song,at){
 requestedTime=at
 ++loadId
 if(song.id!==srcId){srcId=song.id;audio.src=song.src;audio.load()}
 applyDemoPosition()
}
function clock(){
 if(!order)return 0
 if(!live&&playing)return Math.min(audio.currentTime,order.current.duration)
 return Math.min(order.current.duration,position+(playing?(performance.now()-stamp)/1000:0))
}
function draw(){if(!mainWave.scrubbing)paint(mainWave,clock(),format)}
function setTime(at,running){
 position=at;playing=running;stamp=performance.now()
 if(running){order.now();started=true;ended=false}
 controls();draw()
}
function onStale(){if(live)setTime(clock(),false)}
function advance(song){
 if(!song||player.busy||!player.listening||pendingAction)return
 const target=order.copy()
 if(song!==target.current)target.jump(song)
 return startTrack(target,cueTime(song),{automatic:true})
}
function syncWeb(state){
 if(!live||state.loading)return
 const s=order.current
 const atEnd=clock()>s.duration-1.6
 const following=repeat?s:order.next[0]
 const same=sameSong(s,state)
 const wrapped=atEnd&&state.playing&&state.seconds<2&&same&&sameSong(following,state)
 if(!same||wrapped){
  const next=wrapped?following:order.next.find(x=>sameSong(x,state))
  const previous=next?null:order.history.find(x=>sameSong(x,state))
  if(!next&&!previous){player.stopSync();player.pause().catch(()=>{});onStale();return}
  const arrived=next||previous
  order.jump(arrived,!next);started=false;ended=false
  setTime(state.seconds,state.playing);render()
  // Spotify may have handed off to the next item before a foreground
  // end check, especially after returning from the lock screen.
  if(state.playing&&arrived===following&&state.seconds<12&&state.seconds+.1<cueTime(arrived)){
   seek(cueTime(arrived),true,true)
  }
  return
 }
 if(state.playing&&playing&&!document.hidden&&cueTime(following)>0&&
    state.seconds>=s.duration-.18&&!mainWave.scrubbing){
  advance(following);return
 }
 if(atEnd&&playing&&!state.playing&&(state.seconds<.7||state.seconds>=s.duration-.5)){
  if(following)advance(following)
  else{ended=true;player.stopSync();setTime(s.duration,false)}
 }else setTime(state.seconds,state.playing)
}
// A late Spotify acknowledgement must not silently discard the user's last tap.
function afterCommand(action){
 if(!live||!player.busy)return false
 pendingAction=action
 return true
}
function updateRetry(){
 if(!retryRequest)return
 const needAuth=retryRequest.kind==='auth'||player.issue==='auth'||!auth.authorized()
 const waiting=!player.webId&&!player.webError
 $('directPlay').disabled=waiting&&!needAuth
 $('otherAccount').hidden=needAuth||retryRequest.kind!=='elsewhere'
 const recheck=['elsewhere','unverified'].includes(retryRequest.kind)
 $('directPlay').textContent=needAuth?'Se reconnecter':player.webId?(recheck?'Vérifier et lire ici':retryRequest.kind==='playback'?'Réessayer':'Lire ici'):waiting?'Connexion…':'Reconnecter le lecteur'
 if(player.webError)$('retryReason').textContent=player.webError
 else if(waiting)$('retryReason').textContent='Préparation du lecteur de cet onglet…'
 else if(retryRequest.waiting)$('retryReason').textContent='Le lecteur est prêt. Touche « Lire ici » pour démarrer.'
}
function retryTrack(request,message){
 const song=request.target.current
 retryRequest={...request,waiting:!player.webId}
 $('retryTitle').textContent=song.title+' · '+format(request.at)
 $('retryReason').textContent=message
 $('retryPanel').hidden=false
 updateRetry()
 const bounds=$('retryPanel').getBoundingClientRect()
 if(bounds.top<0||bounds.bottom>innerHeight)$('retryPanel').scrollIntoView({block:'nearest'})
}
function retryHere(){
 if(!retryRequest||player.busy)return
 const {target,at}=retryRequest
 if(retryRequest.kind==='auth'||player.issue==='auth'||!auth.authorized()){
  account.logout()
  return account.signIn()
 }
 if(!player.webId){player.init();return}
 return startTrack(target,at,{resume:player.canResumeHere(target.current,at)})
}
bind('directPlay',retryHere)
bind('otherAccount',switchAccount)
bind('dismissRetry',()=>{retryRequest=null;$('retryPanel').hidden=true})
async function webCommand(action,request=null){
 if(player.busy)return
 const session=list
 player.busy=true
 if(request&&!request.seek){retryRequest=null;$('retryPanel').hidden=true;starting=true;setTime(clock(),false)}
 try{
  await action();nextPoll=Date.now()+1800
 }catch(e){
  if(session!==list||e.cancelled)return
  if(e.kind==='elsewhere'){
   player.stopSync()
   onStale()
  }
  if(['elsewhere','unverified','auth'].includes(e.kind))pendingAction=null
  if(e.status===401||!auth.authorized()||e.kind==='auth'&&!request){
   account.logout();connect(e.message)
  }else if(request&&!pendingAction){
   onStale()
   retryTrack({...request,kind:e.kind},e.message||'La lecture n’a pas démarré.')
   if(!player.webId&&!player.webError)player.init()
  }else if(!pendingAction)notify(e.message||'La commande Spotify a échoué.')
  nextPoll=Date.now()+1200
 }finally{
  player.busy=false
  if(request&&session===list){starting=false;controls()}
  const next=pendingAction;pendingAction=null
  if(next&&session===list&&!sheet.open)queueMicrotask(next)
 }
}
function startTrack(target,at,{resume=false,msg='',automatic=false}={}){
 const session=list
 if(!player.webId){
  if(!player.webError||player.issue==='retry')player.init()
  retryTrack({target,at},player.webError||'Préparation du lecteur…')
  return
 }
 return webCommand(async()=>{
  // Explicit URIs avoid stale playlist contexts for short, recently edited lists.
  const context=target.custom||target.shuffled||target.all.length<=100?null:session.id
  const tracks=[target.current,...target.next]
  const play=()=>player.play(tracks,at,context,automatic)
  const confirmed=resume?await player.resume(target.current,at).catch(e=>{
   if(e.kind==='playback')return play()
   throw e
  }):await play()
  if(list!==session||!player.listening)return
  order=target;starting=false;setTime(confirmed,true);render()
  if(msg)notify(msg)
  if(repeat&&!resume)try{await player.repeat(true)}catch(e){repeat=false;updateModes();notify(e.message)}
 },{target,at})
}
function playAt(song,at=cueTime(song),past=false){
 if(!song||afterCommand(()=>playAt(song,at,past)))return
 at=Math.min(song.duration-.15,Math.max(0,at))
 const changed=song!==order.current
 const target=order.copy()
 if(changed)target.jump(song,past)
 if(live)return startTrack(target,at)
 order=target
 prepareAudio(song,at)
 const attempt=loadId
 position=at;playing=false;started=false;ended=false
 const promise=audio.play()
 render()
 promise?.catch(e=>{
  if(attempt!==loadId||live||e.name==='AbortError')return
  setTime(at,false);notify('Lecture interrompue. Touche Lecture pour réessayer.')
 })
}
function toggle(){
 if(!order||afterCommand(toggle))return
 const time=clock()
 if(live){
  if(retryRequest)return retryHere()
  if(player.webError){retryTrack({target:order.copy(),at:time},player.webError);return retryHere()}
  if(!player.listening||ended)return playAt(order.current,ended?cueTime(order.current):time)
  if(!playing)return startTrack(order.copy(),time,{resume:true})
  const session=list
  return webCommand(async()=>{await player.pause();if(list===session)setTime(clock(),false)})
 }
 if(playing){audio.pause();setTime(time,false)}
 else playAt(order.current,ended?0:time)
}
function seek(at,listen=false,automatic=false){
 if(!order)return
 const requestedSong=order.current
 if(afterCommand(()=>order.current===requestedSong?seek(at,listen):playAt(requestedSong,at,order.history.includes(requestedSong)))){draw();return}
 at=Math.max(0,Math.min(order.current.duration-.12,at))
 ended=false
 // A tap on the wave means play from here, even before the first Play
 // or after pausing. Do not send a standalone seek to an idle player.
 if(listen&&(!playing||(live&&!player.listening)))return playAt(order.current,at)
 if(live&&player.listening){
  const before=clock(),was=playing,session=list,song=order.current
  setTime(at,was)
  return webCommand(async()=>{
   try{
    const confirmed=await player.seek(at,listen?song:null)
    if(list!==session||order.current!==song||pendingAction)return
    if(confirmed===null){
     // The selected device is paused or has not moved to the requested point.
     setTime(at,false)
     if(automatic){
      player.stopSync();notify('Spotify n’a pas confirmé le départ. Touche Lecture pour reprendre.')
     }else pendingAction=()=>playAt(song,at)
    }else if(confirmed!==undefined)setTime(confirmed,was)
   }catch(e){
    if(session===list&&!e.cancelled)setTime(before,was)
    throw e
   }
  },listen?{target:order.copy(),at,seek:true}:null)
 }
 if(!live){audio.currentTime=at;requestedTime=at}
 setTime(at,playing)
}
function editQueue(action,msg){
 if(starting)return
 const updated=order.copy();action(updated)
 const commit=()=>{order=updated;renderRows();updateModes();controls();if(msg)notify(msg)}
 if(live&&player.listening&&playing){
  startTrack(updated,clock(),{msg})
 }else{
  if(live)player.stopSync()
  commit()
 }
}
function next(){if(order?.next.length)playAt(order.next[0])}
function previous(){
 if(!order)return
 if(order.history.length)playAt(order.history[0],cueTime(order.history[0]),true)
 else seek(cueTime(order.current))
}
bind('toggle',toggle);bind('miniToggle',toggle);bind('prev',previous);bind('next',next);bind('miniNext',next)
bind('shuffle',()=>{if(order)editQueue(o=>o.shuffle(),order.shuffled?'Ordre de la playlist rétabli.':'Titres à suivre mélangés.')})
bind('repeat',()=>{
 if(!order)return
 const update=()=>{repeat=!repeat;audio.loop=!live&&repeat;updateModes();notify(repeat?'Répétition du titre activée.':'Répétition désactivée.')}
 if(live&&player.listening)webCommand(async()=>{await player.repeat(!repeat);update()})
 else update()
})
let previousVolume=75
function volume(n){
 $('volume').value=n;$('volume').style.setProperty('--vol',n+'%')
 audio.volume=n/100;audio.muted=n===0
 setIcon($('mute'),n?'volume':'muted',n?'Couper le son':'Réactiver le son')
 if(n)previousVolume=n
}
volume(75)
$('volume').oninput=e=>volume(+e.target.value)
bind('mute',()=>volume(+$('volume').value===0?previousVolume:0))
audio.addEventListener('playing',()=>{if(!live&&order)setTime(audio.currentTime,true)})
audio.addEventListener('pause',()=>{if(!live&&order&&!audio.ended&&audio.paused&&playing)setTime(audio.currentTime,false)})
audio.addEventListener('ended',()=>{
 if(live)return
 if(order.next.length)next()
 else{ended=true;setTime(order.current.duration,false)}
})
audio.addEventListener('error',()=>{if(!live&&order){setTime(position,false);notify('Morceau indisponible. Recharge la page ou essaie le suivant.')}})
document.addEventListener('keydown',e=>{
 if(sheet.open||e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input,button,[role=slider],a'))return
 if(e.code==='Space'){e.preventDefault();toggle()}
 if(e.code==='ArrowRight')seek(clock()+5)
 if(e.code==='ArrowLeft')seek(clock()-5)
})
setInterval(()=>{
 if(!order)return
 if(playing&&!document.hidden)draw()
 if(live&&player.listening&&playing&&!document.hidden&&!player.busy&&!player.polling&&
    cueTime(repeat?order.current:order.next[0])>0&&Date.now()>boundaryPoll&&
    order.current.duration-clock()<.16){
  boundaryPoll=Date.now()+1100
  player.poll()
 }
 if(live&&player.listening&&Date.now()>nextPoll&&!document.hidden){
  nextPoll=Date.now()+(playing?1900:5000)
  if(playing&&order.current.duration-clock()<9)nextPoll=Math.min(nextPoll,Date.now()+Math.max(1500,(order.current.duration-clock())*1000+400))
  player.poll()
 }
},85)
// Another tab may have signed out while this one was hidden or frozen.
function checkSession(){
 if(auth.authorized())return
 account.render()
 if(live||playlistCache||$('logout')||$('options')||$('progress'))resetSession()
}
// Spotify has answered on the page opened beside this one.
function checkLogin(){
 checkSession()
 if(auth.loginReady())completeLogin()
}
addEventListener('storage',checkLogin)
document.addEventListener('visibilitychange',()=>{if(!document.hidden){checkLogin();draw();reconnect();if(live)player.poll()}})
async function completeLogin(){
 const login=auth.finishLogin().then(()=>null,error=>error)
 $('account').disabled=true
 const error=await login
 account.render()
 if(error)connect(error.message)
 else if(auth.authorized()){
  account.refresh()
  player.init()
  library()
 }else if(location.hash==='#connexion')connect()
}
// This page only carries the answer of Spotify back to Sillage.
function leave(){
 window.close()
 // Still open: the browser did not let Sillage close it.
 setTimeout(()=>{
  modal('Connexion à Spotify','<p>C’est terminé ici. Ferme cette page pour revenir à Sillage.</p><button id="stay" class="cta secondary">Continuer sur cette page</button>')
  bind('stay',()=>{sheet.close();auth.adoptLogin();start()})
 },700)
}
function start(){
 if(auth.handOff())return leave()
 const login=completeLogin()
 openDemo()
 fetch('./audio/waves.json').then(res=>res.json()).then(data=>{
  demo.forEach((track,i)=>{if(data[i]?.peaks?.length)track.peaks=data[i].peaks})
  if(!live&&order)render()
 }).catch(()=>{/* Keep the built-in demo and its indicative waves. */})
 return login
}
addEventListener('pageshow',e=>{
 if(e.persisted){
  checkLogin()
  if(auth.authorized())account.refresh()
  if($('login'))$('login').querySelector('button').disabled=false
 }
})
start()
