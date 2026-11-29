// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {Engine} from '@/engine/Engine';
import {buildQuality} from '@/engine/quality';
vi.mock('three',async original=>{
 const actual=await original<typeof import('three')>();
 return {...actual,WebGLRenderer:class{
  shadowMap={};extensions={has:()=>false};info={memory:{geometries:0,textures:0},programs:[],render:{calls:1,triangles:10}};private ratio=1;
  constructor(private options:{canvas:HTMLCanvasElement}){}
  getContext(){const self=this;return {RENDERER:1,MAX_RENDERBUFFER_SIZE:2,MAX_TEXTURE_SIZE:3,getExtension:()=>null,getParameter:(p:number)=>p===1?(self.options.canvas.dataset.renderer||'GPU'):4096,get drawingBufferWidth(){return self.options.canvas.width;},get drawingBufferHeight(){return self.options.canvas.height;},isContextLost:()=>false};}
  setDrawingBufferSize(w:number,h:number,r:number){this.ratio=r;this.options.canvas.width=Math.floor(w*r);this.options.canvas.height=Math.floor(h*r);}
  getPixelRatio(){return this.ratio;}
  render=vi.fn();dispose=vi.fn();
 }};
});
afterEach(()=>{localStorage.clear();vi.unstubAllGlobals();vi.restoreAllMocks();});
it('17.3: cambiar resolución y restaurar contexto conserva canvas CSS, aspecto y selección manual',()=>{
 Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});const canvas=document.createElement('canvas');Object.defineProperties(canvas,{clientWidth:{value:1280},clientHeight:{value:720}});canvas.style.width='1280px';canvas.style.height='720px';
 const e=new Engine(canvas,buildQuality('normal',1,false));try{
  e.setResolution('240');expect(canvas.height).toBe(240);expect(canvas.style.width).toBe('1280px');expect(e.aspect).toBeCloseTo(1280/720);expect(e.frameInfo().renderPixels).toBe(426*240);
  const before=e.drawingBufferResizes;e.setResolution('240');expect(e.drawingBufferResizes).toBe(before);
  e.setQuality(buildQuality('extreme',1,false));expect(canvas.height).toBe(240);expect(e.resolutionMode).toBe('240');
  canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true}));canvas.dispatchEvent(new Event('webglcontextrestored'));expect(canvas.height).toBe(240);expect(e.drawingBufferResizes).toBe(before+1);
 }finally{e.dispose();}
});
it('17.3: los frames largos se registran y eventos visible repetidos no duplican RAF',()=>{
 Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});const callbacks:FrameRequestCallback[]=[];vi.stubGlobal('requestAnimationFrame',vi.fn((cb:FrameRequestCallback)=>{callbacks.push(cb);return callbacks.length;}));const cancel=vi.fn();vi.stubGlobal('cancelAnimationFrame',cancel);
 const canvas=document.createElement('canvas');Object.defineProperties(canvas,{clientWidth:{value:1280},clientHeight:{value:720}});const e=new Engine(canvas,buildQuality('low',1,false));try{
  e.start(()=>{});callbacks[0]!(performance.now()+2000);expect(e.frameInfo().low1Fps).toBeLessThan(1);expect(e.frameInfo().low1Fps).toBeGreaterThan(0);
  document.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('visibilitychange'));expect(cancel).toHaveBeenCalledTimes(2);
 }finally{e.dispose();}
});

it('17.3: la recomendación por software arranca directamente a 240p sin reservar un buffer nativo',()=>{
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});const canvas=document.createElement('canvas');canvas.dataset.renderer='llvmpipe';Object.defineProperties(canvas,{clientWidth:{value:1920},clientHeight:{value:1080}});
 const e=new Engine(canvas,buildQuality('normal',1,false),true);try{expect(e.quality.tier).toBe('extreme');expect(canvas.height).toBe(240);expect(e.drawingBufferResizes).toBe(1);}finally{e.dispose();}
});
