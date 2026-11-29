import {describe,it,expect,vi} from 'vitest';
import {Frustum,Vector3,Group,BufferAttribute} from 'three';
import {PickupView} from '@/game/world/Loot';
import {SupplyView} from '@/game/world/SupplyView';
import {MergedInteriors,PrefabView} from '@/game/world/PrefabView';
import {generateWorldLayout} from '@shared/world/layout';
import type {Pickup} from '@shared/match/MatchState';
describe('17.2 · culling y liberación gráfica',()=>{
 it('solo anima los objetos en cámara y no pierde los que superan 256 instancias',()=>{
  const view=new PickupView(),pickups:Pickup[]=Array.from({length:300},(_,id)=>({id:id+1,item:{kind:'ammo_light',qty:1},x:id<299?40:0,y:0,z:0}));view.reset(pickups);
  const frustum=new Frustum();
  // Semiespacios explícitos de una caja para que la prueba sea independiente de cámaras.
  const planes=frustum.planes;planes[0]!.set(new Vector3(1,0,0),2);planes[1]!.set(new Vector3(-1,0,0),2);planes[2]!.set(new Vector3(0,1,0),2);planes[3]!.set(new Vector3(0,-1,0),2);planes[4]!.set(new Vector3(0,0,1),2);planes[5]!.set(new Vector3(0,0,-1),2);
  view.animate(.016,frustum,{x:0,y:0,z:0});expect(view.size).toBe(300);expect(view.animated).toBe(1);expect(view.meshes.ammo.count).toBe(1);
  expect(view.meshes.ammo.instanceMatrix.updateRanges).toEqual([{start:0,count:16}]);
  view.animate(.016,frustum,{x:0,y:0,z:0},false);expect(view.animated).toBe(0);expect(Object.values(view.meshes).every(m=>!m.visible)).toBe(true);
  for(const m of Object.values(view.meshes)){m.geometry.dispose();(m.material as {dispose:()=>void}).dispose();m.dispose();}
 });
 it('los cambios de dos edificios antes del render conservan ambos rangos GPU',()=>{
  const all=generateWorldLayout().structures.filter(p=>p.def.interior).slice(0,2),batch=new MergedInteriors(all,false);
  const attr=batch.mesh.geometry.getAttribute('position') as BufferAttribute;batch.setVisible(0,false);batch.setVisible(1,false);expect(attr.updateRanges).toHaveLength(2);
  batch.mesh.geometry.dispose();(batch.mesh.material as {dispose:()=>void}).dispose();
 });
 it('un interior estable no reescribe opacidades por frame ni desaparece al terminar una transición',()=>{
  const house=generateWorldLayout().structures.find(p=>p.def.interior)!;const v=new PrefabView(house,false);v.update(house.x,house.y,house.z,1);
  const before=v.visibleMeshes;expect(before).toBeGreaterThan(0);v.update(house.x,house.y,house.z,.016);expect(v.visibleMeshes).toBe(before);
  v.root.traverse(o=>{if('geometry' in o)(o.geometry as {dispose:()=>void}).dispose();if('material'in o)(o.material as {dispose:()=>void}).dispose();});
 });
 it('libera también el buffer instanciado de suministros',()=>{const view=new SupplyView(),disposed=vi.fn();view.mesh.addEventListener('dispose',disposed);new Group().add(view.mesh);view.dispose();expect(disposed).toHaveBeenCalledTimes(1);expect(view.mesh.parent).toBeNull();});
});
