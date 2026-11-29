/**
 * Fase 17.1: registro local de diagnóstico (sin telemetría externa). Búfer circular de muestras
 * a 1 Hz (5 min) y de eventos (caídas graves, cambios de resolución, aperturas), solo mientras el
 * panel de diagnóstico está activado. El informe se copia para enviarlo a los desarrolladores.
 */
export interface DiagSample {
  t: number; fps: number; avg: number; low: number; ms: number; cpu: number; dc: number; tri: number; pr: number;
  gpuGeometries?:number;gpuTextures?:number;gpuPrograms?:number;bufferResizes?:number;audioSources?:number;replayTicks?:number;
  renderWidth?:number;renderHeight?:number;renderPixels?:number;resolutionScale?:number;gpuMs?:number|null;resolutionMode?:string;
  q: string; pickups: number; colliders: number; fx: number; voices: number; animated: number; zombies: number; supplies: number;
}
export interface DiagEvent { t: number; kind: 'drop' | 'resolution' | 'chest' | 'supply' | 'quality'; detail: string }

export class DiagLog {
  static readonly SAMPLES = 300;
  static readonly EVENTS = 120;
  private readonly samples: (DiagSample | null)[] = new Array(DiagLog.SAMPLES).fill(null);
  private readonly events: (DiagEvent | null)[] = new Array(DiagLog.EVENTS).fill(null);
  private si = 0; private sn = 0; private ei = 0; private en = 0;
  readonly counts = { drops: 0, resolution: 0, chests: 0, supplies: 0 };

  sample(s: DiagSample): void {
    this.samples[this.si] = s; this.si = (this.si + 1) % DiagLog.SAMPLES; this.sn = Math.min(this.sn + 1, DiagLog.SAMPLES);
  }

  event(kind: DiagEvent['kind'], detail: string, t: number): void {
    if (kind === 'drop') this.counts.drops++;
    else if (kind === 'resolution') this.counts.resolution++;
    else if (kind === 'chest') this.counts.chests++;
    else if (kind === 'supply') this.counts.supplies++;
    this.events[this.ei] = { t, kind, detail }; this.ei = (this.ei + 1) % DiagLog.EVENTS; this.en = Math.min(this.en + 1, DiagLog.EVENTS);
  }

  private ordered<T>(buf: (T | null)[], i: number, n: number): T[] {
    const out: T[] = [];
    for (let k = 0; k < n; k++) { const v = buf[(i - n + k + buf.length) % buf.length]; if (v) out.push(v); }
    return out;
  }

  /** Informe de texto (cabecera, resumen, eventos y muestras en CSV). */
  report(header: Record<string, string | number>): string {
    const samples = this.ordered(this.samples, this.si, this.sn);
    const events = this.ordered(this.events, this.ei, this.en);
    const lines = ['BROTHERS ROYALE · informe de diagnóstico', ...Object.entries(header).map(([k, v]) => `${k}: ${v}`)];
    if (samples.length) {
      const fps = samples.map((s) => s.fps);
      lines.push(`muestras: ${samples.length} (1 Hz) · FPS mín ${Math.min(...fps)} · máx ${Math.max(...fps)} · media ${Math.round(fps.reduce((a, b) => a + b, 0) / fps.length)}`);
    }
    lines.push(`caídas graves: ${this.counts.drops} · cambios de resolución: ${this.counts.resolution} · cofres abiertos: ${this.counts.chests} · suministros abiertos: ${this.counts.supplies}`);
    lines.push('', 'EVENTOS (t s, tipo, detalle)');
    for (const e of events) lines.push(`${e.t.toFixed(1)},${e.kind},${e.detail}`);
    lines.push('', 'MUESTRAS', 't,fps,media,low1,ms,cpu,drawcalls,tri,pixelratio,calidad,objetos,colliders,efectos,voces,animados,zombis,suministros,geometriasGPU,texturasGPU,programasGPU,redimensionadosGPU,fuentesAudio,replayTicks,ancho3D,alto3D,pixeles3D,escalaNativa,GPUms,modoResolucion');
    for (const s of samples) lines.push([s.t.toFixed(0), s.fps, s.avg, s.low, s.ms.toFixed(1), s.cpu.toFixed(1), s.dc, s.tri, s.pr.toFixed(2), s.q, s.pickups, s.colliders, s.fx, s.voices, s.animated, s.zombies, s.supplies,s.gpuGeometries??0,s.gpuTextures??0,s.gpuPrograms??0,s.bufferResizes??0,s.audioSources??0,s.replayTicks??0,s.renderWidth??0,s.renderHeight??0,s.renderPixels??0,s.resolutionScale??0,s.gpuMs??'n/d',s.resolutionMode??'auto'].join(','));
    return lines.join('\n');
  }

  get size(): number { return this.sn; }
}
