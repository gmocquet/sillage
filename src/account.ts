import * as auth from './spotify.js'

// The menu is available even if Spotify temporarily fails to return a profile.
export class Account {
  private name=''
  private serial=0
  private button:HTMLButtonElement
  private text:HTMLElement
  private setup:(message?:string)=>void
  private menu:(name:string)=>void
  private reset:()=>void
  constructor(button:HTMLButtonElement,text:HTMLElement,setup:(message?:string)=>void,menu:(name:string)=>void,reset:()=>void){
    this.button=button
    this.text=text
    this.setup=setup
    this.menu=menu
    this.reset=reset
    button.onclick=()=>this.open()
    this.render()
  }
  render(){
    const connected=auth.authorized()
    if(!connected)this.name=''
    const label=connected?(this.name||auth.cachedName()||'Compte Spotify'):'Se connecter'
    this.text.textContent=label
    this.button.classList.toggle('connected',connected)
    this.button.title=connected?label+' · Compte Spotify':'Se connecter à Spotify'
    this.button.setAttribute('aria-label',this.button.title)
    this.button.disabled=false
  }
  async refresh(){
    const serial=++this.serial
    this.render()
    if(!auth.authorized())return
    try{
      const name=await auth.profile()
      if(serial===this.serial&&auth.authorized())this.name=name
    }catch{
      if(serial===this.serial&&!auth.authorized())this.reset()
    }
    if(serial===this.serial)this.render()
  }
  open(){
    if(!auth.authorized())return this.signIn()
    this.menu(this.name||auth.cachedName()||'Compte Spotify')
  }
  async signIn(){
    if(auth.needsSetup()||window.self!==window.top||/ChatGPT/i.test(navigator.userAgent))return this.setup()
    this.button.disabled=true
    this.text.textContent='Connexion…'
    // Spotify opens beside Sillage: the button stays usable if it is closed early.
    try{await auth.authorize(auth.getClientId());this.render()}
    catch(e){this.render();this.setup((e as Error).message)}
  }
  // The user chose to leave: applies to every tab and to the next login.
  signOut(){this.close(auth.signOut)}
  // The session is no longer usable. Reconnecting can stay a single tap.
  logout(){this.close(auth.logout)}
  private close(end:()=>void){
    ++this.serial
    this.name=''
    end()
    // The local player can fail while returning to the demo. Remove the
    // account label and its accessible name before touching any media.
    this.render()
    this.reset()
  }
}
