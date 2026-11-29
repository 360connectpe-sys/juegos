import {describe,it,expect,vi,afterEach} from 'vitest';
import {SoundFx} from '@/game/combat/SoundFx';
import {requestSignal} from '@/net/requestSignal';
import {serverProtocol,wakeServer} from '@/net/config';
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe('17.2 · Safari/Android suspendidos y sin APIs recientes',()=>{
 it('una interrupción pendiente no acumula promesas resume ni fuentes silenciosas',()=>{
  let resumes=0,sources=0;const param=()=>({value:0,setValueAtTime(){},exponentialRampToValueAtTime(){}});const node=()=>({connect:(v:unknown)=>v,disconnect(){},gain:param(),start(){},stop(){},buffer:null});
  class Context{state='suspended';sampleRate=8000;currentTime=0;destination={};resume(){resumes++;return new Promise<void>(()=>{});}close(){return Promise.resolve();}createGain=node;createBufferSource(){sources++;return node();}createBuffer(_c:number,n:number){return {getChannelData:()=>new Float32Array(n)};}}
  vi.stubGlobal('AudioContext',Context);const events=new Map<string,()=>void>(),target={addEventListener:(k:string,f:()=>void)=>events.set(k,f),removeEventListener:(k:string)=>events.delete(k)};
  const fx=new SoundFx(target as unknown as Window);events.get('click')!();for(let i=0;i<100;i++){fx.play('step');events.get('pointerup')!();}
  expect(resumes).toBe(1);expect(sources).toBe(1);expect(fx.activeSources).toBe(1);fx.dispose();expect(fx.activeSources).toBe(0);expect(events.size).toBe(0);
 });
 it('cancela por timeout o señal externa y retira timers/listeners',()=>{vi.useFakeTimers();const parent=new AbortController(),remove=vi.spyOn(parent.signal,'removeEventListener');const a=requestSignal(100,parent.signal);parent.abort();expect(a.signal.aborted).toBe(true);a.dispose();expect(remove).toHaveBeenCalled();const b=requestSignal(100);vi.advanceTimersByTime(100);expect(b.signal.aborted).toBe(true);b.dispose();expect(vi.getTimerCount()).toBe(0);});
 it('consulta la versión y despierta Render sin AbortSignal.any/timeout',async()=>{vi.stubGlobal('AbortSignal',{});const fetch=vi.fn(async()=>({ok:true,json:async()=>({protocol:15})}));vi.stubGlobal('fetch',fetch);expect(await serverProtocol('wss://example.test')).toBe(15);await wakeServer('wss://example.test');expect(fetch).toHaveBeenCalledTimes(2);});
});
