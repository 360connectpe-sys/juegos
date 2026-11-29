import type {Pickup} from './MatchState';
/** Índice XZ conservador. El Map sigue siendo la fuente de verdad y conserva el orden de inserción. */
export class PickupIndex extends Map<number,Pickup> {
  private readonly cells=new Map<string,Set<number>>();
  private readonly membership=new Map<number,string>();
  private key(x:number,z:number):string{return Math.floor(x/3)+':'+Math.floor(z/3);}
  override set(id:number,p:Pickup):this {
    const key=this.key(p.x,p.z),old=this.membership.get(id);
    if(old!==key){if(old!==undefined)this.unindex(id,old);let bucket=this.cells.get(key);if(!bucket){bucket=new Set();this.cells.set(key,bucket);}bucket.add(id);this.membership.set(id,key);}
    super.set(id,p);return this;
  }
  private unindex(id:number,key:string):void{const bucket=this.cells.get(key);bucket?.delete(id);if(!bucket?.size)this.cells.delete(key);this.membership.delete(id);}
  override delete(id:number):boolean{const old=this.membership.get(id);if(old!==undefined)this.unindex(id,old);return super.delete(id);}
  override clear():void{this.cells.clear();this.membership.clear();super.clear();}
  /** Devuelve candidatos visitados para comprobaciones locales; no recorre celdas lejanas. */
  nearby(x:number,z:number,r:number,out:Pickup[]):number {
    out.length=0;let visited=0;
    for(let cx=Math.floor((x-r)/3);cx<=Math.floor((x+r)/3);cx++)for(let cz=Math.floor((z-r)/3);cz<=Math.floor((z+r)/3);cz++){
      const bucket=this.cells.get(cx+':'+cz);if(!bucket)continue;
      for(const id of bucket){visited++;const p=super.get(id);if(p&&Math.abs(p.x-x)<=r&&Math.abs(p.z-z)<=r)out.push(p);}
    }
    // Mismo desempate que los IDs crecientes de la autoridad, aun cruzando varias celdas.
    out.sort((a,b)=>a.id-b.id);return visited;
  }
}
