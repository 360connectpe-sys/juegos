import { useEffect, useState } from 'react';
import type { Game } from '@/game/Game';
import {RESOLUTION_LABEL} from '@/engine/resolution';
import { QUALITY_LABEL } from '@/engine/quality';
import { PROTOCOL_VERSION } from '@shared/protocol';
import { RUNNING_BUILD } from './PwaUpdate';
import { serverInfo } from '@/net/config';

const KEY = 'br.diag.v1';
/** Fase 15.2: panel de diagnóstico desactivado por defecto (preferencia local aparte). */
export function loadDiagnostics(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
export function saveDiagnostics(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* sin almacenamiento */ }
}

/**
 * Panel ligero: se refresca 2 veces por segundo con datos que el motor ya mide (sin consultas a la
 * GPU ni objetos por frame). Solo existe mientras está activado.
 */
export function DiagnosticsPanel({ game }: { game: Game }) {
  const [d, setD] = useState(() => game.diagnostics());
  const [copied, setCopied] = useState('');
  useEffect(() => {
    // Fase 17.1: con el panel activo se registra una muestra por segundo (búfer local de 5 min).
    game.setDiagnostics(true);
    let n = 0;
    const t = window.setInterval(() => { setD(game.diagnostics()); if (++n % 2 === 0) game.diagSample(); }, 500);
    return () => { window.clearInterval(t); game.setDiagnostics(false); };
  }, [game]);
  const copy = async () => {
    const text = game.diagReport({ build: RUNNING_BUILD, protocolo: PROTOCOL_VERSION, servidor: serverInfo.protocol ?? 'sin comprobar',
      navegador: navigator.userAgent, pantalla: `${screen.width}×${screen.height} @${devicePixelRatio}`, pwa: matchMedia('(display-mode: standalone)').matches ? 'sí' : 'no', fecha: new Date().toISOString() });
    try { await navigator.clipboard.writeText(text); setCopied('Informe copiado'); }
    catch {
      // Sin portapapeles (p. ej. sin permiso): se descarga como archivo de texto.
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = 'brothers-royale-diagnostico.txt'; a.click(); const url=a.href; window.setTimeout(()=>URL.revokeObjectURL(url),1000); setCopied('Informe descargado');
    }
    window.setTimeout(() => setCopied(''), 2000);
  };
  return (
    <div className="diag" aria-label="Diagnóstico de rendimiento">
      <span>{Math.round(d.fps)} FPS · media {Math.round(d.avgFps)} · 1 % low {Math.round(d.low1Fps)}</span>
      <span>Frame {d.frameMs.toFixed(1)} ms (peor {d.worstMs.toFixed(0)}) · CPU {d.cpuMs.toFixed(1)} ms · GPU {d.gpuMs==null?'n/d':`${d.gpuMs.toFixed(1)} ms`}</span>
      <span>{d.drawCalls} draw calls · {(d.triangles / 1000).toFixed(1)} k triáng.</span>
      <span>Viewport {d.screenWidth}×{d.screenHeight} CSS (@{window.devicePixelRatio||1}) · 3D {d.renderWidth}×{d.renderHeight} · {d.renderPixels?.toLocaleString()} píxeles</span>
      <span>Escala nativa {Math.round((d.resolutionScale??0)*100)} % · DPR 3D {d.pixelRatio.toFixed(2)} · {RESOLUTION_LABEL[d.resolutionMode]??'Automática'}</span>
      <span>Renderizador: {d.renderer??'No disponible'}{d.software?' · software (recomendado Extremo)':''}</span>
      <span>Personajes animados {d.animated}/{d.remotes} · zombis dibujados {d.zombies}</span>
      <span>Calidad {QUALITY_LABEL[d.selected]} → efectiva {QUALITY_LABEL[d.effective]}{d.automatic ? ' (auto)' : ''}</span>
      <span>Objetos {d.pickups} · colliders {d.colliders} · efectos {d.fx} · voces {d.voices} · suministros {d.supplies}</span>
      <span>Build {RUNNING_BUILD} · v{PROTOCOL_VERSION} · registro {d.logged}/300</span>
      <button type="button" className="diag__copy" onClick={() => void copy()}>{copied || 'Copiar informe'}</button>
    </div>
  );
}
