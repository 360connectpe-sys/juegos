import {describe,it,expect} from 'vitest';
import {MatchState} from '@shared/match/MatchState';
import {createInventory} from '@shared/inventory';
describe('17.2 · recogida y consolidación conservadora',()=>{
 it('no mezcla una pila pública con munición recién soltada y no pierde unidades',()=>{
  const m=new MatchState([],1);m.addPlayer('a');const feet={x:0,y:0,z:0};m.dropLoot({kind:'ammo_light',qty:10},feet);const inv=createInventory();inv.ammo.ammo_light=20;m.setInventory('a',inv);
  m.applyOp('a',{op:'dropAmmo',kind:'ammo_light',qty:10},feet);
  expect(m.autoCollect('a',feet)).toBe(1);expect(m.inventory('a')!.ammo.ammo_light).toBe(20);expect(m.totals().ammo_light).toBe(30);
 });
 it('alejarse más de la consulta local libera la protección al regresar',()=>{
  const m=new MatchState([],1);m.addPlayer('a');const inv=createInventory();inv.ammo.ammo_light=20;m.setInventory('a',inv);m.applyOp('a',{op:'dropAmmo',kind:'ammo_light',qty:10},{x:0,y:0,z:0});
  m.autoCollect('a',{x:30,y:0,z:0});expect(m.autoCollect('a',{x:0,y:0,z:0})).toBe(1);expect(m.inventory('a')!.ammo.ammo_light).toBe(20);
 });
});

import {PickupIndex} from '@shared/match/PickupIndex';
describe('17.2 · índice local y presupuesto de recuperación',()=>{
 it('actualiza las celdas al mover, borrar y reiniciar sin candidatos fantasma',()=>{
  const index=new PickupIndex(),p={id:1,item:{kind:'ammo_light' as const,qty:3},x:0,y:0,z:0},out:typeof p[]=[];
  index.set(1,p);index.nearby(0,0,1,out);expect(out).toHaveLength(1);
  p.x=30;index.set(1,p);index.nearby(0,0,1,out);expect(out).toHaveLength(0);index.nearby(30,0,1,out);expect(out).toHaveLength(1);
  index.delete(1);expect(index.nearby(30,0,1,out)).toBe(0);index.set(1,p);index.clear();expect(index.nearby(30,0,1,out)).toBe(0);
 });
 it('no consolida munición a través de un sólido',()=>{
  const m=new MatchState([],2);m.canMerge=()=>false;
  m.dropLoot({kind:'ammo_light',qty:10},{x:0,y:0,z:0});m.dropLoot({kind:'ammo_light',qty:20},{x:.5,y:0,z:0});
  expect(m.pickups.size).toBe(2);expect(m.totals().ammo_light).toBe(30);
 });
 it('reparte una pasada de 256 objetos en consultas de como máximo dos por tick',()=>{
  const m=new MatchState([],2);for(let i=0;i<256;i++)m.dropLoot({kind:'ammo_light',qty:1},{x:i*2,y:0,z:0});
  m.placeItem=d=>d;let checks=0;const stuck=()=>{checks++;return false;};
  m.repairStep(4.9,stuck);expect(checks).toBe(0);
  for(let tick=0;tick<128;tick++){const before=checks;m.repairStep(tick===0?.1:1/30,stuck);expect(checks-before).toBeLessThanOrEqual(2);}
  expect(checks).toBe(256);expect(m.pickups.size).toBe(256);
 });
});
