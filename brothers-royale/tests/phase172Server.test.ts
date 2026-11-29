import {describe,it,expect,vi} from 'vitest';
import {BrothersRoom} from '../server/BrothersRoom';
import {ServerWorld} from '../server/ServerWorld';
import {createInventory} from '@shared/inventory';
describe('17.2 · autoridad y tráfico de servidor',()=>{
 it('ocho recogidas simultáneas por cliente transmiten un solo inventario final y conservan avisos',()=>{
  const clients=Array.from({length:8},(_,i)=>({sessionId:String(i),send:vi.fn()})),events:unknown[]=[];
  for(const c of clients)for(let i=1;i<=8;i++){const inventory=createInventory();inventory.ammo.ammo_light=i;events.push({type:'inventory',playerId:c.sessionId,inventory});}
  events.push({type:'notice',playerId:'0',code:'too_far'});
  const fake={world:{tick:1,drainMatchEvents:()=>events},clients,meta:new Map(clients.map(c=>[c.sessionId,{ready:true}])),broadcast:vi.fn()};
  (BrothersRoom.prototype as unknown as {sendMatchEvents:()=>void}).sendMatchEvents.call(fake);
  for(const c of clients){const sent=c.send.mock.calls.filter(args=>args[0]==='inventory');expect(sent).toHaveLength(1);expect(sent[0]![1].ammo.ammo_light).toBe(8);}
  expect(clients[0]!.send).toHaveBeenCalledWith('notice',{code:'too_far'});
 });
 it('dos mundos independientes procesan 16 jugadores a paso fijo y rechazan novenos y duplicados',async()=>{
  const worlds:ServerWorld[]=[];
  try{
   for(let room=0;room<2;room++){const world=await ServerWorld.create(undefined,172+room);worlds.push(world);for(let i=0;i<8;i++)world.addPlayer(String(i),'Jugador '+i);expect(()=>world.addPlayer('9','Noveno')).toThrow('Sala llena');}
   for(let seq=1;seq<=60;seq++)for(const world of worlds){for(const [id] of world.players){const input={seq,moveX:0,moveZ:0,aimYaw:0,buttons:0};expect(world.queueInput(id,input)).toBe('queued');expect(world.queueInput(id,input)).toBe('invalid');}world.step(1/30);}
   for(const world of worlds){expect(world.tick).toBe(60);for(const p of world.players.values()){expect(p.body.state.lastProcessedSeq).toBe(60);expect(Object.values(p.body.state.position).every(Number.isFinite)).toBe(true);expect(p.queue).toHaveLength(0);}}
  }finally{for(const world of worlds)world.dispose();}
 });
});
