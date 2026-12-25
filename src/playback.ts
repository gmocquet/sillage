// The SDK is the only output. Targeting it is necessary but not sufficient:
// Spotify would still interrupt playback elsewhere on the same account.
import {api, token} from './spotify.js'

type Song = {
  uri: string, originalUri?: string, title?: string, artist?: string,
  duration?: number, position?: number
}
type State = {
  position: number, paused: boolean, loading?: boolean, duration?: number,
  track_window?: {current_track?: {
    id?: string, uri?: string, name?: string, artists?: {name: string}[],
    linked_from?: {uri?: string}, duration_ms?: number
  }}
}
type Sample = Song & {seconds: number, paused: boolean, playing: boolean, loading: boolean}
interface Events {
  ready: {device_id: string}
  not_ready: {device_id?: string} | undefined
  player_state_changed: State | null
  autoplay_failed: void
  progress: {position: number}
  playback_error: unknown
  initialization_error: unknown
  authentication_error: unknown
  account_error: unknown
}
interface Player {
  connect(): Promise<boolean>
  disconnect(): void
  addListener<K extends keyof Events>(name:K, fn:(data:Events[K])=>void): void
  getCurrentState(): Promise<State|null>
  activateElement(): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  seek(ms:number): Promise<void>
}
declare global {
  interface Window {
    Spotify?: {Player:new (opts:{name:string,volume:number,getOAuthToken:(callback:(access:string)=>void)=>void})=>Player}
    onSpotifyWebPlaybackSDKReady?: ()=>void
  }
}
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
const cancelled=()=>Object.assign(new Error('Commande annulée.'),{cancelled:true})
const gesture='Touche « Lire ici » pour autoriser le son dans cet onglet.'
const disconnected='Le lecteur web est déconnecté. Réessaie dans cet onglet.'
const unplayable='Spotify n’arrive pas à lire ce titre dans ce navigateur.'
const unverified='Impossible de vérifier si ce compte joue ailleurs. Sillage a bloqué la commande. Réessaie dans un instant.'
const near=(actual:number, expected:number, sent:number)=>
  actual>=expected-2 && actual<=expected+(Date.now()-sent)/1000+2
const tagged=(message:string,kind='retry')=>Object.assign(new Error(message), {kind})
const ms=(seconds:number)=>Math.max(0,Math.round(seconds*1000))

export function sameSong(song?:Song|null, state?:Song|null):boolean {
  if(!state||!song)return false
  if(state.uri===song.uri||state.originalUri===song.uri||
    (song.originalUri&&(state.uri===song.originalUri||state.originalUri===song.originalUri)))return true
  return !!(song.title&&song.artist&&state.title===song.title&&state.artist===song.artist&&
     state.duration&&song.duration&&Math.abs(state.duration-song.duration)<2)
}
export function playBody(tracks:Song[],seconds:number,playlistId?:string|null){
  const first=tracks[0], position_ms=ms(seconds)
  if(playlistId && Number.isInteger(first.position) && first.position! >= 0)
    return {context_uri:'spotify:playlist:'+playlistId,offset:{position:first.position},position_ms}
  return {uris:tracks.slice(0,100).map(s=>s.uri),position_ms}
}
function snapshot(data:State|null):Sample|null{
  const item=data?.track_window?.current_track
  const uri=item?.uri||(item?.id?'spotify:track:'+item.id:null)
  if(!item||!data||!uri||!Number.isFinite(data.position))return null
  return {uri, originalUri:item.linked_from?.uri, title:item.name,
    artist:item.artists?.map(a=>a.name).join(', '), duration:(item.duration_ms||data.duration||0)/1000,
    seconds:data.position/1000, paused:data.paused, playing:!data.paused&&!data.loading, loading:!!data.loading}
}

export class Playback {
  // One player for the whole life of the page. The SDK gives a second one a new
  // id but keeps registering the first with Spotify: "Device not found" forever.
  private player:Player|null=null
  // The same player, only while it is connected or connecting.
  private sdk:Player|null=null
  private script:HTMLScriptElement|null=null
  private loading:Promise<void>|null=null
  private finishSetup:(()=>void)|null=null
  private epoch=0
  private command=0
  private interrupt:((error:Error)=>void)|null=null
  private pausedAt:{id:string,song:Song,seconds:number,until:number}|null=null
  private blocked=false
  private misses=0
  // Last position reported by the audio, and whether moves get stuck here.
  private heard:number|null=null
  private stuck=false
  private ignoreUntil=0
  private update:(value:Sample)=>void
  private stale:()=>void
  private notify:(message:string)=>void
  private output:(name:string)=>void
  private failed:(message:string,again:boolean)=>void
  webId=''
  webError=''
  issue=''
  busy=false
  listening=false
  polling=false
  constructor(update:(s:Sample)=>void,stale:()=>void,notify:(message:string)=>void,output:(name:string)=>void,failed:(message:string,again:boolean)=>void){
    this.update=update
    this.stale=stale
    this.notify=notify
    this.output=output
    this.failed=failed
  }
  get label(){
    if(this.webError)return 'Lecteur indisponible'
    if(!this.webId)return this.loading?'Préparation du lecteur…':'Ce navigateur'
    return /Safari\//.test(navigator.userAgent)&&!/CriOS|FxiOS|EdgiOS|Chrome|Android/.test(navigator.userAgent)
      ?'Dans Safari':'Dans ce navigateur'
  }
  init():Promise<void>{
    if(this.loading)return this.loading
    const epoch=++this.epoch
    const current=()=>this.epoch===epoch
    this.issue=this.webError=''
    let done!:()=>void
    const ready=this.loading=new Promise<void>(resolve=>{done=resolve})
    const timer=setTimeout(()=>this.lose('Le lecteur met trop de temps à se connecter. Vérifie le réseau et réessaie.'),16000)
    this.finishSetup=()=>{clearTimeout(timer);done()}
    const launch=()=>{
      if(!current()||this.sdk)return
      try{
        this.sdk=this.player??=this.create()
        this.sdk.connect().then(ok=>ok,()=>false).then(ok=>{if(!ok&&current())this.lose(disconnected)})
      }catch{this.lose('Impossible de préparer le lecteur Spotify dans ce navigateur.')}
    }
    this.output(this.label)
    if(window.Spotify?.Player)launch()
    else{
      window.onSpotifyWebPlaybackSDKReady=launch
      if(!this.script){
        const script=this.script=document.createElement('script')
        script.src='https://sdk.scdn.co/spotify-player.js'
        script.async=true
        script.onerror=()=>{
          script.remove()
          this.script=null
          if(this.loading&&!this.sdk)this.lose('Le lecteur Spotify n’a pas pu se charger. Vérifie le réseau et les bloqueurs de contenu.')
        }
        document.head.appendChild(script)
      }
    }
    return ready
  }
  private create(){
    const sdk=new window.Spotify!.Player({
      name:'Sillage V2 · Navigateur', volume:0.8,
      getOAuthToken:cb=>{
        const epoch=this.epoch
        token().then(cb).catch(e=>{
          // Always answer: the player waits for this before it can reconnect.
          cb('')
          if(epoch===this.epoch&&this.sdk)
            this.lose(e.message||'Reconnecte ton compte Spotify.',e.status===401?'auth':'retry')
        })
      }
    })
    // Released: the last events of the previous session are of no interest.
    const on=<K extends keyof Events>(name:K,fn:(data:Events[K])=>void)=>
      sdk.addListener(name,data=>{if(this.sdk)fn(data)})
    on('ready',({device_id})=>{
      if(!device_id)return
      if(this.webId&&this.webId!==device_id){
        this.stopSync()
        this.stale()
      }
      this.webId=device_id
      this.finishSetup?.()
      this.output(this.label)
    })
    on('not_ready',data=>{
      if(data?.device_id&&this.webId&&data.device_id!==this.webId)return
      this.lose(disconnected)
    })
    on('player_state_changed',state=>{
      if(this.pausedAt&&(!state?.paused||!sameSong(this.pausedAt.song,snapshot(state))))this.pausedAt=null
      this.sample(state)
    })
    on('autoplay_failed',()=>{
      this.blocked=true
      // During a start, wait for the SDK to identify the paused track.
      if(this.listening&&!this.interrupt){this.stopSync();this.failed(gesture,false)}
    })
    on('progress',({position})=>{this.heard=position/1000})
    // The track failed, not the player: keep it, still registered and unlocked.
    on('playback_error',()=>{
      if(this.interrupt)this.interrupt(tagged(unplayable,'playback'))
      else if(this.listening){this.stopSync();this.failed(unplayable,true)}
    })
    on('initialization_error',()=>this.lose('Ce navigateur ne permet pas la lecture protégée. Ouvre la page directement dans Safari ou Chrome et autorise les contenus protégés.','drm'))
    on('account_error',()=>this.lose('Le lecteur web nécessite un compte Spotify Premium.','auth'))
    on('authentication_error',()=>this.lose('Spotify a refusé la connexion au lecteur. Reconnecte-toi.','auth'))
    return sdk
  }
  private lose(message:string,kind='retry'){
    this.webError=message
    this.issue=kind
    const wasPlaying=this.listening
    this.interrupt?.(tagged(message,kind))
    this.release()
    this.output(this.label)
    if(wasPlaying)this.failed(message,kind==='retry')
  }
  // Whether a tap can start the music now. Safari only allows sound from a tap
  // made on a connected player, so wait for it before offering the tracks.
  async ready(limit=8000){
    await Promise.race([this.init(),sleep(limit)])
    return !!this.webId
  }
  // Stop the current playlist but keep the player. A new one would miss the
  // first taps while it connects.
  async leavePlaylist(){
    const starting=!!this.interrupt, playing=this.listening, sdk=this.sdk
    this.stopSync()
    const command=this.command
    if(!starting){
      if(!playing||!sdk)return
      try{
        if(await this.verifyOutput())await sdk.pause()
        return
      }catch(e){
        const {kind,cancelled:replaced}=e as {kind?:string,cancelled?:boolean}
        if(replaced||kind==='elsewhere'||command!==this.command)return
      }
    }
    // The old track may still be on its way, or its state is unknown.
    // Only a disconnection is sure to silence it.
    this.release()
    void this.init()
  }
  private release(){
    ++this.epoch
    // The same player comes back with the same id: outdate its commands.
    ++this.command
    const sdk=this.sdk
    this.finishSetup?.()
    this.finishSetup=null
    this.loading=null
    this.sdk=null
    this.pausedAt=null
    this.listening=false
    this.webId=''
    try{sdk?.disconnect()}catch{}
  }
  private local(){
    if(!this.sdk||!this.webId)throw tagged(this.webError||disconnected,this.issue||'retry')
    return this.sdk
  }
  // Never reuse a previous result, including across retries and automatic cues.
  // Only an actual HTTP 204 maps to null. A failed read is not an idle account.
  private async verifyOutput(){
    const sdk=this.local(), id=this.webId, command=this.command
    const check=()=>{
      if(command!==this.command||sdk!==this.sdk||id!==this.webId)throw cancelled()
    }
    let state: {is_playing?:unknown,device?:{id?:unknown,name?:unknown}}|null
    try{
      state=await api('/me/player') as typeof state
    }catch(error){
      check()
      const {status} = error as {status?:number}
      if(status===401||status===403)
        throw tagged('Reconnecte Spotify pour autoriser Sillage à vérifier si ce compte joue déjà sur un autre appareil.','auth')
      if(status===429)throw error
      throw tagged(unverified,'unverified')
    }
    check()
    if(state===null)return false
    if(typeof state?.is_playing!=='boolean')throw tagged(unverified,'unverified')
    const here=state.device?.id===id
    if(state.is_playing&&!here){
      const name=state.device?.name
      const where=typeof name==='string'&&name.trim()?'sur « '+name.trim()+' »':'sur un autre appareil'
      throw tagged('Ce compte joue déjà '+where+'. Sillage laisse cette écoute continuer. Pour écouter les deux playlists en même temps, utilise un autre compte Premium.','elsewhere')
    }
    return here
  }
  canResumeHere(song:Song,at:number){
    const paused=this.pausedAt
    return !!(paused&&paused.id===this.webId&&Date.now()<paused.until&&sameSong(song,paused.song)&&Math.abs(paused.seconds-at)<0.6)
  }
  // A track may fail to load once. Try again on the same player: the tap has
  // already unlocked its sound.
  async play(list:Song[],at:number,playlistId?:string|null,automatic=false){
    for(const wait of [0,600,1500]){
      try{return await this.start(list[0],at,playBody(list,at,playlistId),automatic,list)}
      catch(error){
        if((error as {kind?:string}).kind!=='playback')throw error
        const command=this.command
        if(wait===1500){
          // Spotify moves on to the next track by itself after an error.
          void this.quiet()
          throw error
        }
        await sleep(wait)
        if(command!==this.command)throw cancelled()
        automatic=false
      }
    }
    throw cancelled()
  }
  // Pause only if Spotify confirms that this tab is the one playing. The next
  // track may still be loading and start after the pause: look again.
  private async quiet(){
    const sdk=this.sdk, id=this.webId, command=this.command
    const same=()=>this.command===command&&this.sdk===sdk&&this.webId===id
    try{
      for(const wait of [0,500,1000]){
        if(wait)await sleep(wait)
        if(!sdk||!same())return
        if(wait&&(await sdk.getCurrentState())?.paused!==false)continue
        if(!await this.verifyOutput()||!same())return
        await sdk.pause()
      }
    }catch{/* An unknown state is never a reason to send a command. */}
  }
  resume(song:Song,at:number){
    return this.start(song,at,null,false)
  }
  private async start(song:Song,at:number,payload:ReturnType<typeof playBody>|null,automatic:boolean,list:Song[]=[song]):Promise<number>{
    if(automatic&&(!this.listening||!this.webId))throw cancelled()
    if(!this.webId||!this.sdk){
      // A late SDK load cannot inherit a browser gesture.
      if(!this.loading&&!this.webError)this.init()
      throw tagged(this.webError||'Le lecteur se prépare. Touche Lecture dès qu’il est prêt.',this.issue||'prepare')
    }
    const sdk=this.sdk, id=this.webId
    this.stopSync()
    this.blocked=false
    const command=this.command
    const check=()=>{if(command!==this.command||sdk!==this.sdk||id!==this.webId)throw cancelled()}
    let timer:ReturnType<typeof setTimeout>|undefined
    const interrupted=new Promise<never>((_,reject)=>{
      this.interrupt=reject
      timer=setTimeout(()=>reject(tagged('Le lecteur ne répond pas. Relance la lecture ici.')),15500)
    })
    let dispatched=false
    const execute=async()=>{
      // Unlock the local HTML audio element in the gesture on iOS. Never send
      // resume, play or transfer while the account state is still unknown.
      if(!automatic){
        try{await sdk.activateElement()}catch{throw tagged(gesture,'gesture')}
        check()
      }
      await this.verifyOutput();check()
      if(!automatic){
        try{
          const session=(navigator as Navigator & {audioSession?:{type:string}}).audioSession
          if(session&&session.type==='auto')session.type='playback'
        }catch{/* optional browser API */}
      }
      let sent=Date.now()
      const path='/me/player/play?device_id='+encodeURIComponent(id)
      let recovered=false
      // Spotify may take a few seconds to know a new player. Insist on this
      // exact SDK, already unlocked by the tap, without transferring the
      // account's context.
      const retryLocal=async()=>{
        check()
        recovered=true
        let unknown:unknown
        for(const wait of [350,700,1400,2400]){
          await sleep(wait);check()
          await this.verifyOutput();check()
          try{
            sent=Date.now()
            await api(path,'PUT',playBody(list,at))
            check()
            return
          }catch(e){
            check()
            if((e as {status?:number}).status!==404)throw e
            unknown=e
          }
        }
        this.release();this.output(this.label)
        throw unknown
      }
      dispatched=true
      if(payload){
        try{await api(path,'PUT',payload)}
        catch(e){
          check()
          if((e as {status?:number}).status!==404||automatic)throw e
          await retryLocal()
        }
        check()
      }else{
        try{await sdk.resume()}catch{check();throw tagged(gesture,'gesture')}
        check()
      }
      let previous:number|null=null, paused=0, matched=false, moving=false
      let triedResume=false, triesWithoutState=0, corrected=false
      const requestGesture=()=>{
        this.pausedAt={id,song,seconds:at,until:Date.now()+60000}
        return tagged(gesture,'gesture')
      }
      for(const wait of [100,160,240,360,540,700,400,480,640,950,1250,1700]){
        await sleep(wait);check()
        const data=await sdk.getCurrentState();check()
        const state=snapshot(data)
        if(!data&&!matched&&!recovered&&payload&&!automatic&&!this.blocked){
          if(++triesWithoutState>=5){await retryLocal();triesWithoutState=0}
        }else triesWithoutState=0
        if(!state||state.loading||!sameSong(song,state)){
          previous=null;paused=0;continue
        }
        matched=true
        if(!near(state.seconds,at,sent)){
          // Some mobile starts load the right recording but lose position_ms.
          if(!corrected&&payload&&Date.now()-sent>=450){
            corrected=true
            await this.verifyOutput();check()
            await sdk.seek(ms(at));check()
            sent=Date.now()
          }
          previous=null;paused=0;continue
        }
        if(state.paused){
          previous=null
          if(this.blocked)throw requestGesture()
          if(++paused<2)continue
          if(triedResume||!payload)throw requestGesture()
          // Only resume a confirmed local load of the requested track and cue.
          // If the browser requires a fresh gesture, leave the track cued.
          triedResume=true
          paused=0
          await this.verifyOutput();check()
          try{await sdk.resume()}catch{check();throw requestGesture()}
          check()
          continue
        }
        paused=0
        moving=true
        if(previous!==null&&state.seconds>previous+.04)return state.seconds
        previous=state.seconds
      }
      if(this.blocked)throw tagged(gesture,'gesture')
      if(!matched)throw tagged('Le lecteur web n’a pas confirmé le titre demandé.')
      throw tagged(moving?'La lecture reste bloquée dans cet onglet.':'Le lecteur n’a pas atteint le point de départ demandé.')
    }
    try{
      const seconds=await Promise.race([interrupted,execute()])
      check()
      this.listening=true
      this.misses=0
      this.ignoreUntil=Date.now()+200
      return seconds
    }catch(error){
      if(this.command===command){
        this.command++
        this.listening=false
        // Never pause as a side effect of a refused or inconclusive check.
        // Clean up a failed start only if Spotify still identifies this tab.
        const {kind,status}=error as {kind?:string,status?:number}
        if(dispatched&&this.sdk===sdk&&!this.pausedAt&&!this.blocked&&
            kind!=='elsewhere'&&kind!=='unverified'&&kind!=='auth'&&kind!=='playback'&&status!==429)void this.quiet()
      }
      throw error
    }finally{
      clearTimeout(timer)
      if(this.command===command||this.command===command+1)this.interrupt=null
    }
  }
  async pause(){
    await this.verifyOutput()
    await this.local().pause()
    this.ignoreUntil=Date.now()+350
  }
  // Move within the track. Returns null when the sound did not follow: the
  // caller then starts the track again at this point.
  async seek(at:number,song?:Song|null){
    const sdk=this.local(), command=++this.command
    if(song&&this.stuck)return null
    await this.verifyOutput()
    if(command!==this.command||this.sdk!==sdk)throw cancelled()
    this.heard=null
    const sent=Date.now()
    await sdk.seek(ms(at))
    this.ignoreUntil=Date.now()+450
    if(!song)return at
    // The state of the player counts on even when the sound is stuck. Only its
    // progress events come from the audio itself.
    while(Date.now()-sent<900){
      await sleep(50)
      if(command!==this.command||this.sdk!==sdk)throw cancelled()
      const moved=(this.heard??NaN)-at
      if(moved>=-.3&&moved<=(Date.now()-sent)/1000+.5)return this.heard
    }
    this.stuck=true
    return null
  }
  async repeat(enabled:boolean){
    await this.verifyOutput()
    await api('/me/player/repeat?state='+(enabled?'track':'off')+'&device_id='+encodeURIComponent(this.webId),'PUT')
  }
  private sample(data:State|null){
    if(!this.listening||this.busy||Date.now()<this.ignoreUntil)return
    const state=snapshot(data)
    if(!state){
      if(++this.misses>=2){this.stopSync();this.stale()}
      return
    }
    this.misses=0
    this.update(state)
  }
  async poll(){
    if(!this.listening||this.polling||this.busy||Date.now()<this.ignoreUntil)return
    const command=this.command
    this.polling=true
    try{
      const state=await this.local().getCurrentState()
      if(command===this.command)this.sample(state)
    }catch{
      if(command===this.command){this.stopSync();this.stale();this.notify(disconnected)}
    }finally{this.polling=false}
  }
  stopSync(){
    this.interrupt?.(cancelled())
    this.interrupt=null
    this.pausedAt=null
    this.command++
    this.listening=false
  }
  destroy(){
    this.stopSync()
    this.release()
    this.webError=this.issue=''
    this.output(this.label)
  }
}
