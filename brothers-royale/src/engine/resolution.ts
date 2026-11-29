import {buildQuality,type QualityTier} from './quality';
export type ResolutionMode='auto'|'240'|'360'|'480'|'720'|'native';
export const RESOLUTION_LABEL:Record<ResolutionMode,string>={auto:'Automática','240':'240p','360':'360p','480':'480p','720':'720p',native:'Nativa (segura)'};
const KEY='br.resolution.v1';
export function loadResolution():ResolutionMode {try{const v=localStorage.getItem(KEY);return v&&Object.hasOwn(RESOLUTION_LABEL,v)?v as ResolutionMode:'auto';}catch{return 'auto';}}
export function saveResolution(v:ResolutionMode):void {try{localStorage.setItem(KEY,v);}catch{/* almacenamiento opcional */}}
/** Presupuesto del mundo 3D. El canvas CSS y todo el HUD mantienen sus dimensiones. */
export function resolutionBounds(mode:ResolutionMode,tier:QualityTier,w:number,h:number,dpr:number,touch:boolean,maxDimension=4096){
 const short=Math.max(1,Math.min(w,h)),area=Math.max(1,w*h);
 const safe=Math.min(Math.max(.1,dpr||1),2,Math.max(1,maxDimension)/Math.max(1,w,h),Math.sqrt(4_000_000/area));
 const ratio=(height:number)=>Math.min(safe,height/short);
 if(mode!=='auto'){const r=mode==='native'?safe:ratio(Number(mode));return {min:r,max:r,initial:r};}
 if(tier==='extreme')return {min:ratio(180),max:ratio(360),initial:ratio(240)};
 if(tier==='ultra')return {min:ratio(360),max:ratio(480),initial:ratio(480)};
 const q=buildQuality(tier,dpr,touch),max=Math.min(safe,q.pixelRatio),min=Math.min(max,q.minPixelRatio);
 return {min,max,initial:max};
}
