import {useState} from 'react';
import {RESOLUTION_LABEL,type ResolutionMode} from '@/engine/resolution';
export function ResolutionToggle({initial,onChange}:{initial:ResolutionMode;onChange:(m:ResolutionMode)=>void}){
 const [mode,setMode]=useState(initial);
 return <label>Resolución 3D <select aria-label="Resolución 3D" value={mode} onChange={e=>{const m=e.target.value as ResolutionMode;setMode(m);onChange(m);}}>{(Object.keys(RESOLUTION_LABEL) as ResolutionMode[]).map(m=><option key={m} value={m}>{RESOLUTION_LABEL[m]}</option>)}</select><small> Solo cambia el mundo 3D; HUD y controles conservan su nitidez.</small></label>;
}
