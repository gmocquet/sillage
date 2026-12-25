// A track is identified by its playlist occurrence. Repeated songs stay distinct.
export class Order {
 constructor(tracks){
  this.all=tracks;this.current=tracks[0];this.next=tracks.slice(1);this.history=[]
  this.shuffled=false;this.visited=false
 }
 rank(song){return this.all.indexOf(song)}
 // True once the tracks to come are no longer simply the rest of the playlist.
 get custom(){
  const rest=this.all.slice(this.rank(this.current)+1)
  return rest.length!==this.next.length||rest.some((song,i)=>song!==this.next[i])
 }
 now(){this.visited=true}
 jump(song,fromHistory=false){
  if(song===this.current)return
  const old=this.current
  if(fromHistory){
   this.history=this.history.filter(x=>x!==song)
   this.next=[old,...this.next.filter(x=>x!==song)]
  }else{
   if(this.visited)this.history=[old,...this.history.filter(x=>x!==old)]
   const skipped=song===this.next[0]
   // A track picked further down is an aside: the playlist then resumes where it was.
   this.next=this.next.filter(x=>x!==song)
   if(!this.visited&&!this.next.includes(old)){
    const later=skipped?-1:this.next.findIndex(x=>this.rank(x)>this.rank(old))
    this.next.splice(later<0?this.next.length:later,0,old)
   }
  }
  this.current=song;this.visited=false
 }
 first(song){
  this.next=[song,...this.next.filter(x=>x!==song)]
  this.history=this.history.filter(x=>x!==song)
 }
 shuffle(){
  this.shuffled=!this.shuffled
  const q=this.next
  if(this.shuffled){
   for(let i=q.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));[q[i],q[j]]=[q[j],q[i]]
   }
  }else{
   const ranks=new Map(this.all.map((x,i)=>[x,i]))
   q.sort((a,b)=>ranks.get(a)-ranks.get(b))
  }
 }
 copy(){const o=new Order(this.all);Object.assign(o,this,{next:this.next.slice(),history:this.history.slice()});return o}
}
