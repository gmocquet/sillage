// A track is identified by its playlist occurrence. Repeated songs stay distinct.
export class Order {
 constructor(tracks){
  this.all=tracks;this.current=tracks[0];this.next=tracks.slice(1);this.history=[]
  this.shuffled=false;this.visited=false;this.custom=false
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
   const at=this.next.indexOf(song)
   if(at>=0)this.next=[...this.next.slice(at+1),...this.next.slice(0,at)]
   if(!this.visited&&!this.next.includes(old))this.next.push(old)
  }
  this.current=song;this.visited=false
 }
 first(song){
  this.custom=true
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
   this.custom=false
   const n=this.all.length
   const pos=this.all.indexOf(this.current)
   const ranks=new Map(this.all.map((x,i)=>[x,(i+n-pos)%n]))
   q.sort((a,b)=>ranks.get(a)-ranks.get(b))
  }
 }
 copy(){const o=new Order(this.all);Object.assign(o,this,{next:this.next.slice(),history:this.history.slice()});return o}
}
