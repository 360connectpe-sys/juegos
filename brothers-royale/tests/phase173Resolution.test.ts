import {describe,it,expect,vi,afterEach} from 'vitest';
import {resolutionBounds,loadResolution,saveResolution} from '@/engine/resolution';
import {QUALITY_TIERS,buildQuality,loadSavedQuality,saveQuality,PerformanceGovernor} from '@/engine/quality';
import {AdaptiveResolution} from '@/engine/AdaptiveResolution';
afterEach(()=>vi.unstubAllGlobals());
describe('17.3: presupuesto de píxeles independiente del HUD',()=>{
 it('Extremo arranca a 240p y Ultra bajo se mantiene entre 360p y 480p',()=>{
  const e=resolutionBounds('auto','extreme',1920,1080,1,false);expect(e.initial*1080).toBeCloseTo(240);expect(e.min*1080).toBeCloseTo(180);expect(e.max*1080).toBeCloseTo(360);
  const u=resolutionBounds('auto','ultra',1920,1080,1,false);expect(u.min*1080).toBeCloseTo(360);expect(u.max*1080).toBeCloseTo(480);
 });
 it.each(['240','360','480','720'] as const)('resolución manual %sp respeta aspecto en horizontal y vertical',mode=>{
  for(const [w,h] of [[1920,1080],[844,390],[390,844]]){const b=resolutionBounds(mode,'normal',w!,h!,3,true);expect(b.min).toBe(b.max);expect(b.initial).toBe(b.max);expect((w!*b.initial)/(h!*b.initial)).toBeCloseTo(w!/h!);expect(Math.min(w!,h!)*b.initial).toBeCloseTo(Number(mode));}
 });
 it('no sobreamplía una ventana pequeña y limita Nativa por área y dimensión GPU',()=>{
  const b=resolutionBounds('native','normal',5000,3000,3,false,2048);expect(5000*b.max).toBeLessThanOrEqual(2048);expect(5000*3000*b.max**2).toBeLessThanOrEqual(4_000_000);
  const tiny=resolutionBounds('720','extreme',320,180,1,false);expect(tiny.max).toBe(1);
 });
 it('Baja y Normal automáticas conservan sus límites previos en pantallas normales',()=>{
  for(const t of ['low','normal'] as const){const q=buildQuality(t,3,true),b=resolutionBounds('auto',t,844,390,3,true);expect(b.max).toBe(q.pixelRatio);expect(b.min).toBe(q.minPixelRatio);}
 });
 it('el descenso adaptativo conserva los nuevos límites y los manuales no oscilan',()=>{
  const b=resolutionBounds('auto','extreme',1920,1080,1,false),a=new AdaptiveResolution(b);expect(a.pixelRatio).toBe(b.initial);for(let i=0;i<120;i++)a.update(.1);expect(a.pixelRatio).toBe(b.min);
  const manual=resolutionBounds('240','normal',1920,1080,1,false),fixed=new AdaptiveResolution(manual);for(let i=0;i<500;i++)expect(fixed.update(i%2?.1:1/60)).toBeNull();expect(fixed.pixelRatio).toBe(manual.max);
 });
 it('las preferencias antiguas y el HUD se conservan y los valores desconocidos son seguros',()=>{
  const data=new Map<string,string>([['br.quality','normal'],['br.hud.v1','personalizado']]);vi.stubGlobal('localStorage',{getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v)});
  expect(loadSavedQuality()).toBe('normal');expect(loadResolution()).toBe('auto');saveResolution('240');saveQuality('ultra');expect(loadResolution()).toBe('240');expect(loadSavedQuality()).toBe('ultra');expect(data.get('br.hud.v1')).toBe('personalizado');data.set('br.resolution.v1','basura');expect(loadResolution()).toBe('auto');
 });
 it('los cuatro niveles están sin sombras/MSAA y el gobernador recomienda bajar por medidas reales',()=>{
  expect(QUALITY_TIERS).toHaveLength(4);for(const t of QUALITY_TIERS){const q=buildQuality(t,2);expect(q.shadows||q.antialias||q.blobShadows).toBe(false);}
  const g=new PerformanceGovernor(2,2);expect(g.feed('low',70,60,.8,.8,1,false)).toBeNull();expect(g.feed('low',70,60,.8,.8,1,false)).toBe('down');expect(g.feed('extreme',70,60,.2,.2,.4,true)).toBeNull();expect(g.feed('ultra',15,60,.4,.2,.4,true)).toBeNull();expect(g.feed('ultra',15,60,.4,.2,.4,true)).toBe('up');
 });
});
