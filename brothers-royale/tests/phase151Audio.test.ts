import {describe,it,expect,vi,afterEach} from 'vitest';
import {SoundFx} from '@/game/combat/SoundFx';
afterEach(()=>vi.unstubAllGlobals());
describe('recursos de audio 15.1 / 17.1',()=>{
 it('cada fuente se desconecta al terminar; los canales se reutilizan y se liberan al salir',()=>{
  const nodes:{disconnect:ReturnType<typeof vi.fn>;onended:(()=>void)|null}[]=[];
  const param=()=>({value:0,setValueAtTime(){},exponentialRampToValueAtTime(){},linearRampToValueAtTime(){}});
  const node=()=>{const n={connect:(v:unknown)=>v,disconnect:vi.fn(),onended:null as (()=>void)|null,gain:param(),frequency:param(),pan:param(),type:'',start(){},stop(){},buffer:null as unknown};nodes.push(n);return n;};
  class Context{state='running';currentTime=0;sampleRate=8000;destination={};createGain=node;createBufferSource=node;createOscillator=node;createBiquadFilter=node;createStereoPanner=node;createBuffer(_c:number,n:number){return {getChannelData:()=>new Float32Array(n)};}close(){return Promise.resolve();}}
  vi.stubGlobal('AudioContext',Context);
  const listeners=new Map<string,()=>void>(),target={addEventListener:(k:string,fn:()=>void)=>listeners.set(k,fn),removeEventListener:(k:string)=>listeners.delete(k)};
  const fx=new SoundFx(target as unknown as Window);listeners.get('click')!();
  const start=nodes.length;fx.play('sniper');
  const sources=nodes.slice(start).filter(n=>n.onended);expect(sources).toHaveLength(2);
  sources[0]!.onended!();expect(sources[0]!.disconnect).toHaveBeenCalledTimes(1);expect(sources[1]!.disconnect).not.toHaveBeenCalled();
  sources[1]!.onended!();expect(sources[1]!.disconnect).toHaveBeenCalledTimes(1);
  const channelNodes=nodes.slice(start).filter(n=>!sources.includes(n));
  expect(channelNodes.every(n=>n.disconnect.mock.calls.length===0)).toBe(true); // el canal sigue para el siguiente sonido
  const before=nodes.length;fx.play('rifle');expect(nodes.length-before).toBeLessThanOrEqual(2+5); // como mucho un canal nuevo (sonando el anterior)
  fx.dispose();expect(listeners.size).toBe(0);expect(channelNodes.every(n=>n.disconnect.mock.calls.length>=1)).toBe(true);
 });
});
