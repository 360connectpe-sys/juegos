interface TimerExtension {TIME_ELAPSED_EXT:number;GPU_DISJOINT_EXT:number}
/** Una consulta asíncrona a la vez, como máximo cada 30 frames, solo con diagnóstico activo. */
export class GpuTimer {
 private ext:TimerExtension|null;
 private query:WebGLQuery|null=null;
 private active=false;
 private frame=0;
 private stamp=0;
 private value:number|null=null;
 private measuredAt=0;
 get ms():number|null{return performance.now()-this.measuredAt<=2000?this.value:null;}
 constructor(private readonly gl:WebGL2RenderingContext){this.ext=gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension|null;}
 begin():void {try{this.sample();}catch{this.clear();this.ext=null;}}
 private sample():void {
  const gl=this.gl,e=this.ext;if(!e||gl.isContextLost()||++this.frame%30)return;
  if(gl.getParameter(e.GPU_DISJOINT_EXT)){this.clear();return;}
  if(this.query){
   if(performance.now()-this.stamp>2000)this.clear();
   else if(gl.getQueryParameter(this.query,gl.QUERY_RESULT_AVAILABLE)){
    const ns=Number(gl.getQueryParameter(this.query,gl.QUERY_RESULT));this.value=Number.isFinite(ns)&&ns>0&&ns<2e9?ns/1e6:null;this.measuredAt=performance.now();gl.deleteQuery(this.query);this.query=null;
   }
   if(this.query)return;
  }
  this.query=gl.createQuery();if(!this.query)return;this.stamp=performance.now();gl.beginQuery(e.TIME_ELAPSED_EXT,this.query);this.active=true;
 }
 end():void {if(this.active&&this.ext){try{this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);}catch{this.value=null;this.ext=null;}this.active=false;}}
 clear(lost=false):void {try{if(!lost){this.end();if(this.query)this.gl.deleteQuery(this.query);}}catch{/* Driver/contexto no disponible. */}this.query=null;this.active=false;this.value=null;}
 dispose():void{let lost=true;try{lost=this.gl.isContextLost();}catch{/* contexto inaccesible */}this.clear(lost);this.ext=null;}
}
