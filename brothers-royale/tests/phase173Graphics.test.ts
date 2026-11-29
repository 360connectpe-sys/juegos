import {describe,it,expect,vi} from 'vitest';
import {Group,Mesh,BoxGeometry,MeshLambertMaterial,ShaderLib,type WebGLRenderer} from 'three';
import {inspectGraphics,graphicsRequirement} from '@/engine/GraphicsCapabilities';
import {SimpleMaterials} from '@/engine/SimpleMaterials';
import {GpuTimer} from '@/engine/GpuTimer';
import {StormView} from '@/game/world/StormView';
import {generateWorldLayout} from '@shared/world/layout';
import {CombatFx} from '@/game/combat/CombatFx';
import {PlayerAvatar} from '@/game/entities/PlayerAvatar';
import {packGear} from '@shared/combat/gear';
import {frameStats,Engine} from '@/engine/Engine';
describe('17.3: shaders, capacidades y trabajo acotado',()=>{
 it('detecta software por capacidad expuesta y tolera información bloqueada',()=>{
  const gl={RENDERER:1,MAX_RENDERBUFFER_SIZE:2,MAX_TEXTURE_SIZE:3,getExtension:()=>null,getParameter:(p:number)=>p===1?'llvmpipe (LLVM)':2048};expect(inspectGraphics(gl as unknown as WebGL2RenderingContext)).toMatchObject({software:true,recommended:'extreme',maxDimension:2048});
  expect(inspectGraphics({getExtension(){throw new Error('privado');}} as unknown as WebGL2RenderingContext).software).toBe(false);
  for(const platform of ['Linux','iPhone','Android'])expect(graphicsRequirement(platform)).toContain('WebGL 2');expect(graphicsRequirement('Linux')).toContain('Mesa');
 });
 it('el shader simple conserva materiales, oclusión y hooks de animación; revierte al cambiar de calidad',()=>{
  const mat=new MeshLambertMaterial({vertexColors:true}),geo=new BoxGeometry(),root=new Group(),mesh=new Mesh(geo,mat);root.add(mesh);const original=(shader:Parameters<typeof mat.onBeforeCompile>[0])=>{shader.vertexShader+='\n//animación';};mat.onBeforeCompile=original;
  const styles=new SimpleMaterials();styles.apply(root,true);const shader={vertexShader:'lambert',fragmentShader:'lights',uniforms:{}} as Parameters<typeof mat.onBeforeCompile>[0];mat.onBeforeCompile(shader,{} as WebGLRenderer);
  expect(shader.fragmentShader).toBe(ShaderLib.basic.fragmentShader);expect(shader.vertexShader).toContain('skinning_vertex');expect(shader.vertexShader).toContain('//animación');expect(mesh.material).toBe(mat);expect(mat.depthTest&&mat.depthWrite).toBe(true);
  styles.apply(root,false);const normal={vertexShader:'original',fragmentShader:'original',uniforms:{}} as typeof shader;mat.onBeforeCompile(normal,{} as WebGLRenderer);expect(normal.fragmentShader).toBe('original');styles.dispose();expect(mat.onBeforeCompile).toBe(original);geo.dispose();mat.dispose();
 });
 it('tormenta simple mantiene geometría y la distinción interior/exterior; impactos conservan el destello',()=>{
  const storm=new StormView(generateWorldLayout().terrain),geo=storm.mesh.geometry;storm.setSimple(true);storm.update({x:0,z:0,radius:30},.01,false,0,0);expect(storm.mesh.geometry).toBe(geo);expect(storm.mesh.material.defines.BR_SIMPLE_STORM).toBe(1);storm.setSimple(false);expect(storm.mesh.material.defines.BR_SIMPLE_STORM).toBeUndefined();storm.dispose();
  const fx=new CombatFx();fx.decorative=false;fx.materialImpact({x:0,y:0,z:0},'wood');expect(fx.active).toBe(1);fx.update(.01);expect(fx.mesh.count).toBe(1);fx.dispose();
 });
 it('las poses lejanas reducen actualizaciones de huesos sin congelar posición ni recarga en primera persona',()=>{
  const a=new PlayerAvatar(0,false),pose=vi.spyOn(a as unknown as {combatPose:(dt:number)=>void},'combatPose');
  a.pushState({id:'a',name:'A',position:{x:4,y:0,z:0},velocity:{x:1,y:0,z:0},yaw:0,grounded:true,locomotion:'run',lastProcessedSeq:1},true);
  for(let i=0;i<60;i++)a.render(1,1/60,true,false,.1);expect(pose.mock.calls.length).toBeLessThanOrEqual(10);expect(a.position.x).toBe(4);
  a.setGear(packGear({held:'rifle',action:'reload',rarity:'common',dead:false}));for(let i=0;i<30;i++)a.render(1,1/60,true,true);expect(a.reloadState.mag).toBeGreaterThan(0);expect(a.reloadState.drop).toBeGreaterThan(0);expect(pose.mock.calls.length).toBeGreaterThan(30);a.dispose();
 });
 it('ocho avatares lejanos conservan movimiento a 60 Hz con hasta 80 poses por segundo',()=>{
  const avatars=Array.from({length:8},()=>new PlayerAvatar(0,false));let poses=0;
  for(const a of avatars)vi.spyOn(a as unknown as {combatPose:(dt:number)=>void},'combatPose').mockImplementation(()=>{poses++;});
  try{for(let frame=0;frame<60;frame++)for(let i=0;i<8;i++){
   const a=avatars[i]!;a.pushState({id:String(i),name:'A',position:{x:i+frame/60,y:0,z:20},velocity:{x:1,y:0,z:0},yaw:0,grounded:true,locomotion:'run',lastProcessedSeq:frame},true);a.render(1,1/60,true,false,.1);expect(a.position.x).toBe(i+frame/60);
  }expect(poses).toBeLessThanOrEqual(80);}finally{for(const a of avatars)a.dispose();}
 });
 it('los frames de un segundo afectan al 1 % low en vez de desaparecer del diagnóstico',()=>{const stats=frameStats([1/60,1/60,1],3);expect(stats.low1Fps).toBe(1);expect(stats.avgFps).toBeLessThan(3);});
 it('start idempotente no crea cadenas RAF duplicadas',()=>{
  vi.stubGlobal('document',{hidden:false});const raf=vi.fn(()=>1);vi.stubGlobal('requestAnimationFrame',raf);const e=Object.assign(Object.create(Engine.prototype),{running:false,timer:{reset:vi.fn()}}) as Engine;e.start(()=>{});e.start(()=>{});expect(raf).toHaveBeenCalledTimes(1);vi.unstubAllGlobals();
 });
 it('un fallo del driver desactiva el tiempo GPU sin propagar errores',()=>{const gl={getExtension:()=>({}),isContextLost(){throw new Error('driver');}};const timer=new GpuTimer(gl as unknown as WebGL2RenderingContext);expect(()=>timer.begin()).not.toThrow();expect(timer.ms).toBeNull();expect(()=>timer.dispose()).not.toThrow();});
 it('tiempo GPU es opcional, asíncrono, con una consulta y descarta disjoint',()=>{
  let ready=false,disjoint=false;const ext={TIME_ELAPSED_EXT:1,GPU_DISJOINT_EXT:2},gl={QUERY_RESULT_AVAILABLE:3,QUERY_RESULT:4,getExtension:()=>ext,isContextLost:()=>false,getParameter:()=>disjoint,createQuery:vi.fn(()=>({})),beginQuery:vi.fn(),endQuery:vi.fn(),deleteQuery:vi.fn(),getQueryParameter:(_q:unknown,p:number)=>p===3?ready:12_000_000};const timer=new GpuTimer(gl as unknown as WebGL2RenderingContext);
  for(let i=0;i<120;i++){timer.begin();timer.end();}expect(gl.createQuery).toHaveBeenCalledTimes(1);expect(timer.ms).toBeNull();ready=true;for(let i=0;i<30;i++){timer.begin();timer.end();}expect(timer.ms).toBe(12);disjoint=true;for(let i=0;i<30;i++){timer.begin();timer.end();}expect(timer.ms).toBeNull();timer.dispose();
 });
});
