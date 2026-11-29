import {describe,it,expect} from 'vitest';
import {writeFileSync} from 'node:fs';
import {MatchState} from '@shared/match/MatchState';
describe('17.2 · medida dirigida de trabajo (sin benchmark prolongado)',()=>{
 it('cuenta consultas y candidatos en un escenario fijo de 256 objetos y ocho clientes',()=>{
  const m=new MatchState([],7);for(let i=0;i<256;i++)m.dropLoot({kind:'ammo_light',qty:1},{x:(i%16)*6-45,y:0,z:Math.floor(i/16)*6-45});
  const pickups=m.pickups as Map<number,unknown>&{nearby?:(x:number,z:number,r:number,out:unknown[])=>number};const original=m.pickups.values.bind(m.pickups);let fullVisited=0,spatialVisited=0;
  m.pickups.values=function*(){for(const p of original()){fullVisited++;yield p;}return undefined;};
  if(pickups.nearby){const originalQuery=pickups.nearby.bind(pickups);pickups.nearby=(x,z,r,out)=>{const n=originalQuery(x,z,r,out);spatialVisited+=n;return n;};}
  const t=performance.now();for(let i=0;i<8;i++){m.addPlayer('p'+i);m.autoCollect('p'+i,{x:i*6-45,y:10,z:-45});}
  const autoMs=performance.now()-t;let repairChecks=0;m.placeItem=d=>d;m.relocateStuck(()=>{repairChecks++;return true;});
  const result={objects:m.pickups.size,clients:8,fullVisited,spatialVisited,autoMs,legacyRepairBatch:repairChecks};
  if(process.env.BR_172_MEASURE)writeFileSync('/tmp/br172-'+process.env.BR_172_MEASURE+'.json',JSON.stringify(result,null,2));
  expect(m.totals().ammo_light).toBe(256);
 });
});
