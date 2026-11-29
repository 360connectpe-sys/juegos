import {describe,it,expect,vi} from 'vitest';
import {AdaptiveResolution} from '@/engine/AdaptiveResolution';
import {Engine} from '@/engine/Engine';
describe('17.2 · degradación y buffer GPU',()=>{
 it('una caída sostenida a frames de un segundo sigue activando adaptación; un tirón aislado se ignora',()=>{
  const a=new AdaptiveResolution({min:.8,max:1.5});for(let i=0;i<24;i++)a.update(1);
  expect(a.windows).toBeGreaterThan(0);expect(a.pixelRatio).toBe(.8);
  const b=new AdaptiveResolution({min:.8,max:1.5});b.update(1);for(let i=0;i<120;i++)b.update(1/60);expect(b.pixelRatio).toBe(1.5);
 });
 it('un resize real escribe el buffer una vez; notificaciones repetidas no lo reescriben',()=>{
  const draw=vi.fn(),size=vi.fn(),ratio=vi.fn(),iso={resize:vi.fn()};
  const e=Object.assign(Object.create(Engine.prototype),{canvas:{clientWidth:844,clientHeight:390},renderer:{setDrawingBufferSize:draw,setSize:size,setPixelRatio:ratio,getPixelRatio:()=>1},viewSize:{width:1,height:1},iso,drawingBufferResizes:0}) as Engine;
  const resize=(e as unknown as {resize:(ratio?:number,force?:boolean)=>void}).resize.bind(e);
  resize(1.5);resize(1.5);expect(draw).toHaveBeenCalledTimes(1);expect(draw).toHaveBeenCalledWith(844,390,1.5);expect(size).not.toHaveBeenCalled();expect(ratio).not.toHaveBeenCalled();
  resize(1.5,true);expect(draw).toHaveBeenCalledTimes(2);
 });
});
