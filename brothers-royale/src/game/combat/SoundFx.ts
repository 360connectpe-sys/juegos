/**
 * Sonidos ligeros sintetizados con WebAudio (sin archivos que descargar):
 * disparos por arma, golpe de hacha, impacto, marcador de acierto, baja,
 * recarga, clic sin balas, curación y daño recibido. Con un tope de voces
 * simultáneas para no saturar CPU en móviles. El AudioContext se crea en el
 * primer gesto del jugador (política de autoplay de los navegadores).
 */
import type { WeaponKind } from '@shared/items';

export type SoundName = WeaponKind | 'axe' | 'hit' | 'kill' | 'hurt' | 'reload' | 'empty' | 'heal' | 'impact' | 'zombie' | 'sniperReload' | 'chop' | 'pickup'
  // Fase 17: pasos, aterrizaje, impactos por material y golpe a construcciones.
  | 'step' | 'zombieStep' | 'land' | 'headshot' | 'hitWood' | 'hitStone' | 'hitDirt' | 'hitMetal';

interface Channel {
  out: GainNode;
  panner: StereoPannerNode | null;
  filter: BiquadFilterNode;
  noiseGain: GainNode;
  toneGain: GainNode;
  end: number;
  name: SoundName;
}

/** Parámetros de cada sonido: ruido filtrado y/o tono con envolvente. Datos, no código. */
const PRESETS: Record<SoundName, { noise: number; tone: number; freq: number; filter: number; decay: number; gain: number }> = {
  pistol: { noise: 1, tone: 0.3, freq: 160, filter: 2600, decay: 0.12, gain: 0.5 },
  smg: { noise: 1, tone: 0.2, freq: 220, filter: 3200, decay: 0.07, gain: 0.35 },
  rifle: { noise: 1, tone: 0.35, freq: 120, filter: 2000, decay: 0.16, gain: 0.55 },
  sniper: { noise: 1, tone: 0.5, freq: 60, filter: 1100, decay: 0.38, gain: 0.7 },
  shotgun: { noise: 1, tone: 0.45, freq: 80, filter: 1400, decay: 0.28, gain: 0.7 },
  axe: { noise: 0.6, tone: 0, freq: 0, filter: 900, decay: 0.14, gain: 0.3 },
  impact: { noise: 0.5, tone: 0, freq: 0, filter: 1800, decay: 0.05, gain: 0.18 },
  hit: { noise: 0, tone: 1, freq: 1250, filter: 0, decay: 0.06, gain: 0.25 },
  kill: { noise: 0, tone: 1, freq: 660, filter: 0, decay: 0.35, gain: 0.35 },
  hurt: { noise: 0.3, tone: 0.8, freq: 90, filter: 600, decay: 0.2, gain: 0.45 },
  sniperReload: { noise: 0.55, tone: 0.3, freq: 380, filter: 1600, decay: 0.18, gain: 0.3 },
  reload: { noise: 0.4, tone: 0.5, freq: 520, filter: 3000, decay: 0.05, gain: 0.25 },
  empty: { noise: 0, tone: 1, freq: 900, filter: 0, decay: 0.03, gain: 0.2 },
  heal: { noise: 0, tone: 1, freq: 520, filter: 0, decay: 0.4, gain: 0.25 },
  /** Fase 12: gruñido grave y corto del zombi (ataque o caída). */
  zombie: { noise: 0.45, tone: 0.75, freq: 68, filter: 520, decay: 0.42, gain: 0.32 },
  /** Fase 15 (H7): golpe de madera al talar y recogida de objetos/madera. */
  chop: { noise: 0.8, tone: 0.6, freq: 140, filter: 700, decay: 0.12, gain: 0.4 },
  pickup: { noise: 0, tone: 1, freq: 880, filter: 0, decay: 0.12, gain: 0.22 },
  /** Fase 17.1: confirmación de impacto en la cabeza (más aguda que «hit»). */
  headshot: { noise: 0, tone: 1, freq: 1750, filter: 0, decay: 0.08, gain: 0.26 },
  step: { noise: 0.7, tone: 0, freq: 0, filter: 520, decay: 0.05, gain: 0.16 },
  zombieStep: { noise: 0.6, tone: 0.3, freq: 55, filter: 380, decay: 0.08, gain: 0.18 },
  land: { noise: 0.8, tone: 0.4, freq: 70, filter: 450, decay: 0.12, gain: 0.3 },
  hitWood: { noise: 0.7, tone: 0.5, freq: 180, filter: 900, decay: 0.07, gain: 0.22 },
  hitStone: { noise: 0.9, tone: 0.2, freq: 900, filter: 3800, decay: 0.05, gain: 0.2 },
  hitDirt: { noise: 0.8, tone: 0, freq: 0, filter: 600, decay: 0.06, gain: 0.16 },
  hitMetal: { noise: 0.3, tone: 0.8, freq: 1700, filter: 5000, decay: 0.12, gain: 0.16 },
};

/** Fase 17: voces máximas por tipo (los pasos y los impactos no tapan los disparos). */
const PER_KIND: Partial<Record<SoundName, number>> = { step: 3, zombieStep: 2, hitWood: 2, hitStone: 2, hitDirt: 2, hitMetal: 2, impact: 3, land: 2 };
/** Fase 17: distancia a partir de la cual no se reproduce (m): los lejanos no gastan CPU. */
const MAX_DISTANCE: Partial<Record<SoundName, number>> = { step: 22, zombieStep: 18, land: 28, reload: 25, sniperReload: 25, hitWood: 40, hitStone: 40, hitDirt: 40, hitMetal: 40, impact: 40, chop: 35 };

/** Gestos que cuentan como activación de usuario en Safari/iOS y en el resto. */
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;
/** WAV PCM de 1 muestra en silencio (44 bytes + 2): desbloquea la categoría de audio en iOS. */
const SILENT_WAV = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==';

export class SoundFx {
  static readonly MAX_VOICES = 10;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private _volume = 0.7;
  private readonly unlock = () => this.ensure(true);
  private readonly onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') this.ensure(false); };
  private mediaUnlocked = false;
  private resumePending:Promise<void>|null=null;
  private primed=false;
  private silentBuffer:AudioBuffer|null=null;
  private silentSource:AudioScheduledSourceNode|null=null;
  private readonly sources=new Set<AudioScheduledSourceNode>();
  /** Último estado del contexto (diagnóstico de audio en Ajustes/depuración). */
  lastState: string = 'none';

  /**
   * Fase 15 (H7): en Safari/iOS el audio solo arranca dentro de un gesto real. Se escucha el
   * final del toque y el clic (no solo pointerdown), se reanuda tras volver de segundo plano
   * o de una interrupción (llamada, Siri) y se pide la sesión de audio "playback" para que
   * el interruptor de silencio no apague los efectos del juego cuando el usuario lo permite.
   */
  constructor(private readonly target: Window | null = typeof window === 'undefined' ? null : window) {
    for (const ev of UNLOCK_EVENTS) target?.addEventListener(ev, this.unlock, { passive: true });
    target?.addEventListener('focus', this.onVisible);
    target?.addEventListener('pageshow', this.onVisible);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisible);
  }

  set volume(v: number) {
    this._volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this._volume;
  }

  get volume(): number {
    return this._volume;
  }

  private ensure(gesture = false): AudioContext | null {
    if (gesture) this.unlockMedia();
    if (this.ctx) {
      // 'interrupted' es propio de iOS (llamada, Siri, otra app con audio).
      const st = this.ctx.state as string;
      if(st==='suspended'||st==='interrupted')this.resume();
      if(gesture&&!this.primed)this.primeSilence();
      return this.ctx;
    }
    if (!gesture) return null; // crear el contexto fuera de un gesto lo deja suspendido en iOS
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    this.ctx.onstatechange = () => { this.lastState=this.ctx?.state??'closed';if(this.lastState!=='running')this.primed=false; };
    this.lastState = this.ctx.state;
    if(this.ctx.state!=='running')this.resume();
    this.master = this.ctx.createGain();
    this.master.gain.value = this._volume;
    this.master.connect(this.ctx.destination);
    // 0,4 s de ruido blanco reutilizable (determinista: sin Math.random).
    const len = Math.floor(this.ctx.sampleRate * 0.4);
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    this.primeSilence();
    return this.ctx;
  }

  private resume():void {
    if(!this.ctx||this.resumePending)return;
    const ctx=this.ctx;
    try{const pending=ctx.resume().catch(()=>{}).finally(()=>{if(this.resumePending===pending)this.resumePending=null;});this.resumePending=ctx.state==='running'?null:pending;}catch{/* Safari puede rechazar hasta el próximo gesto. */}
  }
  private track<T extends AudioScheduledSourceNode>(src:T):T {
    this.sources.add(src);
    src.onended=()=>{src.disconnect();src.onended=null;this.sources.delete(src);if(src===this.silentSource)this.silentSource=null;};return src;
  }
  /** Reproduce 1 muestra en silencio dentro del gesto: desbloqueo clásico de iOS. */
  private primeSilence(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if(this.primed||this.silentSource)return;
      this.silentBuffer??=ctx.createBuffer(1,1,ctx.sampleRate);
      const src=this.track(ctx.createBufferSource());
      this.silentSource=src;src.buffer=this.silentBuffer;src.connect(ctx.destination);src.start(0);this.primed=true;
    } catch { /* sin audio */ }
  }

  /**
   * iOS: la sesión "playback" hace que el sonido no dependa del interruptor de silencio
   * (Safari 16.4+: navigator.audioSession). En versiones anteriores, reproducir un
   * elemento <audio> silencioso dentro del gesto cambia la categoría igual. Sin red.
   */
  private unlockMedia(): void {
    if (this.mediaUnlocked || typeof navigator === 'undefined') return;
    this.mediaUnlocked = true;
    try {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    } catch { /* no disponible */ }
    try {
      const Audio = (globalThis as { Audio?: new (src?: string) => HTMLAudioElement }).Audio;
      if (!Audio) return;
      const a = new Audio(SILENT_WAV);
      a.setAttribute('playsinline', '');
      a.volume = 0;
      void a.play()?.catch(() => { this.mediaUnlocked = false; });
    } catch { this.mediaUnlocked = false; }
  }

  /**
   * Reproduce un sonido. `distance` (m) atenúa y `pan` (-1..1) lo coloca a
   * izquierda/derecha. Si no hay audio disponible, no hace nada.
   */
  /**
   * Fase 17.1: canales reutilizables (salida, panorámica, filtro y mezcla creados UNA vez). Cada
   * sonido solo crea sus fuentes de un solo uso (1-2 nodos en vez de 5-8): en Safari/iOS crear y
   * desechar decenas de nodos por segundo (pasos, impactos) carga el hilo de audio y el GC.
   */
  private channels: Channel[] = [];
  /** Diagnóstico: sonidos reproducidos y nodos creados desde el inicio. */
  played = 0;
  nodesCreated = 0;
  get activeSources():number{return this.sources.size;}
  get activeVoices(): number { const now = this.ctx?.currentTime ?? 0; let n = 0; for (const c of this.channels) if (c.end > now) n++; return n; }

  private channel(now: number): Channel | null {
    const ctx = this.ctx!;
    for (const c of this.channels) if (c.end <= now) return c;
    if (this.channels.length >= SoundFx.MAX_VOICES) return null;
    const out = ctx.createGain(); out.gain.value = 0;
    const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
    const noiseGain = ctx.createGain(), toneGain = ctx.createGain();
    filter.connect(noiseGain).connect(out);
    toneGain.connect(out);
    if (panner) out.connect(panner).connect(this.master!); else out.connect(this.master!);
    this.nodesCreated += panner ? 5 : 4;
    const c: Channel = { out, panner, filter, noiseGain, toneGain, end: 0, name: 'impact' };
    this.channels.push(c);
    return c;
  }

  /**
   * Reproduce un sonido. `distance` (m) atenúa y `pan` (-1..1) lo coloca a
   * izquierda/derecha. Si no hay audio disponible, no hace nada.
   */
  play(name: SoundName, distance = 0, pan = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise || this._volume <= 0) return;
    if (ctx.state !== 'running') { this.ensure(false); return; }
    const now = ctx.currentTime;
    if (distance > (MAX_DISTANCE[name] ?? 90)) return;
    const cap = PER_KIND[name];
    if (cap !== undefined) { let n = 0; for (const c of this.channels) if (c.end > now && c.name === name && ++n >= cap) return; }
    const p = PRESETS[name];
    const att = 1 / (1 + distance / 12);
    if (att < 0.04) return;
    const ch = this.channel(now);
    if (!ch) return;
    ch.name = name;
    ch.end = now + p.decay + 0.03;
    const g = ch.out.gain;
    g.cancelScheduledValues?.(now);
    g.setValueAtTime(p.gain * att, now);
    g.exponentialRampToValueAtTime(0.0001, now + p.decay);
    g.setValueAtTime(0, now + p.decay + 0.01);
    if (ch.panner) ch.panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    this.played++;
    if (p.noise > 0) {
      const src = this.track(ctx.createBufferSource());
      this.nodesCreated++;
      src.buffer = this.noise;
      ch.filter.frequency.setValueAtTime(p.filter, now);
      ch.noiseGain.gain.setValueAtTime(p.noise, now);
      src.connect(ch.filter);
      src.start(now, Math.random() * 0.2, p.decay + 0.02);
    } else ch.noiseGain.gain.setValueAtTime(0, now);
    if (p.tone > 0) {
      const osc = this.track(ctx.createOscillator());
      this.nodesCreated++;
      osc.type = name === 'heal' || name === 'kill' || name === 'hit' || name === 'pickup' || name === 'headshot' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(p.freq, now);
      if (name === 'heal' || name === 'kill') osc.frequency.linearRampToValueAtTime(p.freq * 1.5, now + p.decay);
      else osc.frequency.exponentialRampToValueAtTime(Math.max(30, p.freq * 0.5), now + p.decay);
      ch.toneGain.gain.setValueAtTime(p.tone, now);
      osc.connect(ch.toneGain);
      osc.start(now);
      osc.stop(now + p.decay + 0.02);
    } else ch.toneGain.gain.setValueAtTime(0, now);
  }

  dispose(): void {
    for(const src of this.sources){src.onended=null;try{src.stop();}catch{}src.disconnect?.();}this.sources.clear();
    this.silentBuffer=null;this.silentSource=null;this.primed=false;this.resumePending=null;
    for (const c of this.channels) for (const n of [c.out, c.panner, c.filter, c.noiseGain, c.toneGain]) n?.disconnect?.();
    this.channels = [];
    this.master?.disconnect?.();this.master=null;this.noise=null;
    for (const ev of UNLOCK_EVENTS) this.target?.removeEventListener(ev, this.unlock);
    this.target?.removeEventListener('focus', this.onVisible);
    this.target?.removeEventListener('pageshow', this.onVisible);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisible);
    if(this.ctx)this.ctx.onstatechange=null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
  }
}
