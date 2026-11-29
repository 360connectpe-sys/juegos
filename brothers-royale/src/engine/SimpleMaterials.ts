import {Material,Mesh,MeshLambertMaterial,ShaderLib,type Object3D} from 'three';
/** Variante sin iluminación por fragmento. Conserva materiales, alfa, fog, skinning y hooks (zombis). */
export class SimpleMaterials {
 private simple=false;
 private readonly tracked=new Map<Material,{compile:Material['onBeforeCompile'];key:Material['customProgramCacheKey'];remove:()=>void}>();
 apply(root:Object3D,simple:boolean):void {
  if(simple!==this.simple){this.simple=simple;for(const m of this.tracked.keys())m.needsUpdate=true;}
  root.traverse(o=>{if(!(o instanceof Mesh))return;for(const m of Array.isArray(o.material)?o.material:[o.material]){
   if(!(m instanceof MeshLambertMaterial)||this.tracked.has(m))continue;
   const compile=m.onBeforeCompile,key=m.customProgramCacheKey,owner=this;
   const remove=()=>{m.onBeforeCompile=compile;m.customProgramCacheKey=key;m.removeEventListener('dispose',remove);this.tracked.delete(m);};
   this.tracked.set(m,{compile,key,remove});m.addEventListener('dispose',remove);
   m.onBeforeCompile=function(shader,renderer){if(owner.simple){shader.vertexShader=ShaderLib.basic.vertexShader;shader.fragmentShader=ShaderLib.basic.fragmentShader;}compile.call(this,shader,renderer);};
   m.customProgramCacheKey=function(){return key.call(this)+(owner.simple?':br-simple':':br-lit');};m.needsUpdate=true;
  }});
 }
 dispose():void {for(const [m,e] of this.tracked){e.remove();m.needsUpdate=true;}this.tracked.clear();}
}
