import {describe,it,expect} from 'vitest';
import {PredictionController} from '@/net/Prediction';
import {sameCharacterState,type CharacterSnapshot} from '@shared/reconciliation';
import {initialMotorState,DEFAULT_MODIFIERS} from '@shared/movement';
import {emptyInput} from '@shared/types';
function snap():CharacterSnapshot{return {position:{x:0,y:0,z:0},velocity:{x:0,y:0,z:0},locomotion:'idle',lastProcessedSeq:1,motor:initialMotorState(),modifiers:{...DEFAULT_MODIFIERS}};}
describe('17.2 · no omitir autoridad',()=>{
 it('compara todos los campos del motor y de la salida pública, aun con diferencias pequeñas',()=>{
  const a=snap();expect(sameCharacterState(a,structuredClone(a))).toBe(true);
  for(const key of Object.keys(a.motor) as (keyof typeof a.motor)[]){const b=structuredClone(a);const v=b.motor[key];(b.motor as unknown as Record<string,unknown>)[key]=typeof v==='boolean'?!v:(v??0)+.0001;expect(sameCharacterState(a,b),key).toBe(false);}
  for(const axis of ['x','y','z'] as const){const b=structuredClone(a);b.velocity[axis]=.01;expect(sameCharacterState(a,b),'velocity '+axis).toBe(false);const c=structuredClone(a);c.position[axis]=.001;expect(sameCharacterState(a,c),'position '+axis).toBe(false);}
  expect(sameCharacterState(a,{...a,locomotion:'vault'})).toBe(false);
 });
 it('una corrección posterior no se compara con la trayectoria anterior a resimular',()=>{
  let x=0,restores=0;const sim={snapshot:()=>({x}),restore:(s:{x:number})=>{x=s.x;restores++;},step:()=>{x++;}};
  const p=new PredictionController(sim,1/30,8,(a,b)=>a.x===b.x);
  for(let seq=1;seq<=3;seq++)p.predict(emptyInput(seq));
  p.reconcile({x:11},1);expect(x).toBe(13);
  p.reconcile({x:2},2);expect(x).toBe(3);expect(restores).toBe(2);
 });
 it('predicciones recalculadas idénticas evitan trabajo y una respuesta vieja no retrocede el estado',()=>{
  let x=0;const p=new PredictionController({snapshot:()=>({x}),restore:s=>{x=s.x;},step:()=>{x++;}},1/30,8,(a,b)=>a.x===b.x);
  for(let seq=1;seq<=3;seq++)p.predict(emptyInput(seq));p.reconcile({x:11},1);
  expect(p.reconcile({x:12},2)).toBe(0);expect(p.skipped).toBe(1);expect(x).toBe(13);
  p.reconcile({x:0},1);expect(x).toBe(13);
 });
});

import {CharacterBody} from '@/physics/CharacterBody';
import {PhysicsWorld,loadRapier} from '@/physics/PhysicsWorld';
it('17.2: los límites del descenso no comparten referencias entre motor e historial',async()=>{
 const physics=new PhysicsWorld(await loadRapier());const body=new CharacterBody(physics,'a','A',{x:0,y:40,z:0});
 try{
  body.modifiers={...DEFAULT_MODIFIERS,air:2,descent:{x:1,z:2,radius:30}};
  const saved=body.snapshot();body.modifiers.descent!.x=8;expect(saved.modifiers.descent!.x).toBe(1);
  body.restore(saved);saved.modifiers.descent!.radius=1;expect(body.modifiers.descent!.radius).toBe(30);
 }finally{body.dispose();physics.dispose();}
});
