export interface GraphicsCapabilities {renderer:string;software:boolean;maxDimension:number;recommended:'extreme'|'normal'}
export function inspectGraphics(gl:WebGL2RenderingContext):GraphicsCapabilities {
 let renderer='No disponible',maxDimension=4096;
 try{const ext=gl.getExtension('WEBGL_debug_renderer_info');renderer=String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)||renderer);maxDimension=Math.min(4096,Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))||4096,Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))||4096);}catch{/* El navegador puede ocultar la información. */}
 const software=/swiftshader|llvmpipe|softpipe|swrast|software raster|lavapipe/i.test(renderer);
 return {renderer,software,maxDimension,recommended:software?'extreme':'normal'};
}
export function graphicsRequirement(platform:string):string {
 const advice=/iPhone|iPad|iPod/i.test(platform)?'Actualiza iOS y prueba Safari.':/Android/i.test(platform)?'Actualiza Chrome y los componentes del sistema Android.':/Linux/i.test(platform)?'Actualiza Firefox o Chrome y los controladores gráficos Mesa de tu distribución.':'Actualiza el navegador y los controladores gráficos del sistema.';
 return `Brothers Royale requiere WebGL 2. WebGL 1 u OpenGL 2.1 por sí solos no bastan. ${advice} Si el equipo no ofrece WebGL 2, utiliza otro dispositivo compatible. Un renderizador por software que ofrezca WebGL 2 puede funcionar con rendimiento limitado. No es necesario desactivar protecciones del navegador.`;
}
