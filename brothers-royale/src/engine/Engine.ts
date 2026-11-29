import {
  ACESFilmicToneMapping,
  BufferGeometry,
  BatchedMesh,
  type Camera,
  DirectionalLight,
  InstancedMesh,
  Material,
  Mesh,
  PCFShadowMap,
  Scene,
  SRGBColorSpace,
  Timer,
  WebGLRenderer,
} from 'three';
import { AdaptiveResolution } from './AdaptiveResolution';
import { ContextLossMonitor, type ContextStatus } from './ContextLossMonitor';
import { IsometricCamera } from './IsometricCamera';
import { PerformanceGovernor, type QualitySettings } from './quality';

/**
 * Fase 17: FPS medio y «1 % low» (FPS del 1 % de frames más lentos) de los últimos `count` frames.
 * Pura; se calcula solo al pedirla (panel de diagnóstico a 2 Hz), nunca por frame.
 */
export function frameStats(times: ArrayLike<number>, count: number): { avgFps: number; low1Fps: number } {
  const n = Math.min(count, times.length);
  if (n <= 0) return { avgFps: 0, low1Fps: 0 };
  const a = Array.from({ length: n }, (_, i) => times[i]!);
  const sum = a.reduce((x, y) => x + y, 0);
  a.sort((x, y) => y - x);
  const k = Math.max(1, Math.floor(n / 100));
  let worst = 0;
  for (let i = 0; i < k; i++) worst += a[i]!;
  return { avgFps: sum > 0 ? n / sum : 0, low1Fps: worst > 0 ? k / worst : 0 };
}

export interface FrameInfo {
  /** Fase 17: medias de los últimos ~10 s (600 frames). */
  avgFps: number;
  low1Fps: number;
  fps: number;
  /** Duración media y peor frame (ms) en la última ventana de medida. */
  frameMs: number;
  worstMs: number;
  /** Tiempo de CPU del frame (lógica + envío a la GPU), media en ms. */
  cpuMs: number;
  pixelRatio: number;
  drawCalls: number;
  triangles: number;
  /** Frecuencia de pantalla estimada (Hz). */
  refreshHz: number;
}

/**
 * Núcleo de render: renderer WebGL, escena, cámara isométrica, bucle RAF,
 * redimensionado, resolución adaptativa, pérdida de contexto y pausa cuando
 * la pestaña no es visible (ahorra batería). Sin límite de FPS: se dibuja a la
 * frecuencia que dé el navegador (requestAnimationFrame).
 */
export class Engine {
  readonly renderer: WebGLRenderer;
  /** ¿La GPU admite WEBGL_multi_draw? (BatchedMesh en 1 draw call). Falso en Safari iOS. */
  readonly multiDraw: boolean;
  readonly scene = new Scene();
  readonly iso: IsometricCamera;
  private readonly timer = new Timer();
  private readonly adaptive: AdaptiveResolution;
  private readonly governor = new PerformanceGovernor();
  /** Fase 15: el dispositivo no alcanza el objetivo en Normal ni con la resolución mínima. */
  onSlowDevice: (() => void) | null = null;
  /** Fase 15.2: tras una bajada automática, el rendimiento volvió a ser holgado. */
  onRecovered: (() => void) | null = null;
  /** La calidad actual es una bajada automática (no la elegida por el jugador). */
  autoReduced = false;
  private readonly contextMonitor: ContextLossMonitor;
  private rafId = 0;
  private running = false;
  private onFrame: ((dt: number) => void) | null = null;
  private readonly resizeObserver: ResizeObserver;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private cpuAccum = 0;
  private fps = 0;
  private frameMs = 0;
  /** Fase 17.1: eventos para el registro de diagnóstico (solo si está activado). */
  onDiag: ((kind: 'drop' | 'resolution', detail: string) => void) | null = null;
  private readonly frameTimes = new Float32Array(600);
  private ftIdx = 0;
  private ftCount = 0;
  private worstMs = 0;
  private worstAccum = 0;
  private cpuMs = 0;
  private frameCount = 0;
  onContextChange: ((s: ContextStatus) => void) | null = null;
  /** Cámara con la que se dibuja (isométrica por defecto; 3ª/1ª persona la cambian). */
  activeCamera: Camera;
  /** Avisa del nuevo aspecto al redimensionar (para cámaras en perspectiva). */
  onResize: ((aspect: number) => void) | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    public quality: QualitySettings,
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Safari en iOS no expone WEBGL_multi_draw: sin ella three.js dibuja cada instancia de un
    // BatchedMesh con su propia llamada. El juego elige mallas fusionadas/instanciadas en ese caso.
    this.multiDraw = this.renderer.extensions?.has?.('WEBGL_multi_draw') ?? true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // Las sombras se re-dibujan a mano (cada N frames en móvil).
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.adaptive = new AdaptiveResolution({ min: quality.minPixelRatio, max: quality.pixelRatio });
    this.contextMonitor = new ContextLossMonitor(canvas, (s) => this.handleContext(s));

    this.iso = new IsometricCamera(1);
    this.activeCamera = this.iso.camera;
    this.resize(quality.pixelRatio);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.timer.connect(document);
  }

  get contextLost(): boolean {
    return this.contextMonitor.lost;
  }

  start(onFrame: (dt: number) => void): void {
    this.onFrame = onFrame;
    this.running = true;
    this.timer.reset();
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  /** Aplica otra calidad sin recargar: sombras, resolución y presupuesto adaptativo. */
  setQuality(q: QualitySettings): void {
    const shadowsChanged = q.shadows !== this.quality.shadows;
    this.quality = q;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.needsUpdate = q.shadows;
    if (shadowsChanged) {
      // Los shaders con/sin sombras son distintos: forzar su recompilación una vez.
      this.scene.traverse((o) => {
        const m = (o as Mesh).material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
      });
    }
    this.resize(this.adaptive.setBounds(q.minPixelRatio, q.pixelRatio));
  }

  resourceInfo(){const info=this.renderer.info;return {gpuGeometries:info.memory?.geometries??0,gpuTextures:info.memory?.textures??0,gpuPrograms:info.programs?.length??0,bufferResizes:this.drawingBufferResizes};}
  frameInfo(): FrameInfo {
    const info = this.renderer.info.render;
    const st = frameStats(this.frameTimes, this.ftCount);
    return {
      avgFps: st.avgFps,
      low1Fps: st.low1Fps,
      fps: this.fps,
      frameMs: this.frameMs,
      worstMs: this.worstMs,
      cpuMs: this.cpuMs,
      pixelRatio: this.renderer.getPixelRatio(),
      drawCalls: info.calls,
      triangles: info.triangles,
      refreshHz: this.adaptive.refreshHz,
    };
  }

  private tick = (time: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);
    const t0 = performance.now();
    this.timer.update(time);
    const dt = this.timer.getDelta();

    this.fpsAccum += dt;
    this.fpsFrames++;
    // Fase 17.1: caída grave (frame > 100 ms con la pestaña visible) para el registro de diagnóstico.
    if (dt > 0.1 && dt < 5) this.onDiag?.('drop', `${Math.round(dt * 1000)} ms`);
    if (dt > 0 && dt < 1) { this.frameTimes[this.ftIdx] = dt; this.ftIdx = (this.ftIdx + 1) % this.frameTimes.length; this.ftCount = Math.min(this.ftCount + 1, this.frameTimes.length); }
    this.worstAccum = Math.max(this.worstAccum, dt);

    // La simulación sigue aunque no haya contexto (la partida en línea no se corta).
    this.onFrame?.(dt);
    if (!this.contextMonitor.lost) {
      const windows = this.adaptive.windows;
      const newRatio = this.adaptive.update(dt);
      if (newRatio !== null) {
        this.resize(newRatio);
        this.onDiag?.('resolution', `×${newRatio.toFixed(2)}`);
      }
      if (this.adaptive.windows !== windows) {
        const verdict = this.governor.feed(this.quality.tier, this.adaptive.lastP90Ms, this.adaptive.targetFps, this.renderer.getPixelRatio(), this.quality.minPixelRatio, this.quality.pixelRatio, this.autoReduced);
        if (verdict === 'down') this.onSlowDevice?.();
        else if (verdict === 'up') this.onRecovered?.();
      }
      if (this.quality.shadows && this.frameCount % this.quality.shadowUpdateInterval === 0) {
        this.renderer.shadowMap.needsUpdate = true;
      }
      this.frameCount++;
      this.renderer.render(this.scene, this.activeCamera);
    }
    this.cpuAccum += performance.now() - t0;

    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.frameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.worstMs = this.worstAccum * 1000;
      this.cpuMs = this.cpuAccum / this.fpsFrames;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.worstAccum = 0;
      this.cpuAccum = 0;
    }
  };

  private handleContext(s: ContextStatus): void {
    this.adaptive.reset();
    if (s === 'restored') {
      // Three.js ya re-creó su estado; re-aplicamos tamaño y sombras.
      this.renderer.shadowMap.needsUpdate = this.quality.shadows;
      this.resize(undefined,true);
    }
    this.onContextChange?.(s);
  }

  /**
   * Fase 17: tamaño CSS del lienzo, guardado al redimensionar. Leerlo por frame con
   * getBoundingClientRect forzaba un cálculo de diseño síncrono tras escribir en el HUD.
   */
  readonly viewSize = { width: 1, height: 1 };

  private bufferWidth=0;
  private bufferHeight=0;
  private bufferRatio=0;
  drawingBufferResizes=0;
  private resize(pixelRatio=this.renderer.getPixelRatio(),force=false): void {
    const w=this.canvas.clientWidth||window.innerWidth,h=this.canvas.clientHeight||window.innerHeight;
    if(!force&&w===this.bufferWidth&&h===this.bufferHeight&&pixelRatio===this.bufferRatio)return;
    this.bufferWidth=w;this.bufferHeight=h;this.bufferRatio=pixelRatio;
    this.viewSize.width=w;this.viewSize.height=h;
    // setPixelRatio ya llamaba setSize: hacerlo otra vez reasignaba el canvas y su buffer GPU.
    this.renderer.setDrawingBufferSize(w,h,pixelRatio);this.drawingBufferResizes++;
    this.iso.resize(w/h);this.onResize?.(w/h);
  }
  /** Aspecto ya medido por ResizeObserver, sin lecturas de layout en el render. */
  get aspect():number{return this.viewSize.width/this.viewSize.height;}

  private handleVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.rafId);
    } else if (this.running) {
      this.timer.reset();
      this.adaptive.reset();
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  dispose(): void {
    this.stop();
    this.resizeObserver.disconnect();
    this.contextMonitor.dispose();
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.timer.dispose();
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    this.scene.traverse((object) => {
      if (object instanceof Mesh) {
        if (!(object instanceof BatchedMesh)) geometries.add(object.geometry);
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      }
      if (object instanceof BatchedMesh) object.dispose();
      if (object instanceof InstancedMesh) object.dispose();
      if (object instanceof DirectionalLight) object.dispose();
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    this.scene.clear();
    this.renderer.dispose();
  }
}
