import { StructureHealth } from './StructureHealth';
import { type Camera, Vector3 } from 'three';
import type { Vec3 } from '@shared/types';
import { DAMAGE_DIR, damageScreenAngle, type DamageSource } from './damageDirection';

/** Fase 17: arco de procedencia del daño (fuente fija en el mundo; se reorienta con la cámara). */
interface DirMarker { el: HTMLDivElement; x: number; z: number; t: number; live: boolean; kind: DamageSource }

/**
 * Capa DOM del combate (sin React por frame): mira, marcador de acierto,
 * destello de daño recibido y números de daño flotantes. Los números son un
 * grupo fijo de elementos reutilizados que se proyectan desde el mundo en
 * cada frame (0 draw calls).
 */
interface Marker {
  el: HTMLSpanElement;
  at: Vector3;
  t: number;
  live: boolean;
}

const MARKER_LIFE = 0.85;

export class CombatOverlay {
  static readonly MAX_MARKERS = 20;
  readonly root: HTMLDivElement;
  readonly structures: StructureHealth;
  private readonly scope: HTMLDivElement;
  private scopeZoom = 0;
  private readonly crosshair: HTMLDivElement;
  private readonly hitmarker: HTMLDivElement;
  private readonly hurt: HTMLDivElement;
  private readonly markers: Marker[] = [];
  private next = 0;
  private hitT = 0;
  private hurtT = 0;
  private readonly v = new Vector3();
  /** Fase 12: barra de salud del zombi al que se apunta. */
  private readonly bar: HTMLDivElement;
  private readonly barFill: HTMLDivElement;
  private readonly barAt = new Vector3();
  private barOn = false;
  private readonly dirs: DirMarker[] = [];
  private readonly stormEdge: HTMLDivElement;
  private stormT = 0;
  private dirLive = 0;

  constructor(doc: Document = document) {
    this.root = doc.createElement('div');
    this.root.className = 'combat-layer';
    this.structures=new StructureHealth(this.root);
    this.root.setAttribute('aria-hidden', 'true');
    this.hurt = doc.createElement('div');
    this.hurt.className = 'combat-hurt';
    this.crosshair = doc.createElement('div');
    this.crosshair.className = 'crosshair';
    for (const side of ['t', 'r', 'b', 'l']) {
      const s = doc.createElement('i');
      s.className = `crosshair__${side}`;
      this.crosshair.append(s);
    }
    this.hitmarker = doc.createElement('div');
    this.hitmarker.className = 'hitmarker';
    this.bar = doc.createElement('div');
    this.bar.className = 'zbar';
    this.bar.style.display = 'none';
    this.barFill = doc.createElement('div');
    this.barFill.className = 'zbar__fill';
    this.bar.append(this.barFill);
    this.scope = doc.createElement('div');
    this.scope.className = 'optic';
    this.scope.style.display='none';
    this.scope.innerHTML='<div class="optic__lens"><svg viewBox="0 0 100 100"><path d="M0 50h43m14 0h43M50 0v43m0 14v43M40 60h20M44 70h12M47 80h6"/><circle cx="50" cy="50" r="1"/></svg><span class="optic__label"></span></div>';
    this.root.append(this.scope);
    this.stormEdge = doc.createElement('div');
    this.stormEdge.className = 'dmgdir-storm';
    this.root.append(this.hurt, this.stormEdge, this.crosshair, this.hitmarker, this.bar);
    for (let i = 0; i < DAMAGE_DIR.max; i++) {
      const el = doc.createElement('div');
      el.className = 'dmgdir';
      el.style.display = 'none';
      this.root.append(el);
      this.dirs.push({ el, x: 0, z: 0, t: 0, live: false, kind: 'enemy' });
    }
    for (let i = 0; i < CombatOverlay.MAX_MARKERS; i++) {
      const el = doc.createElement('span');
      el.className = 'dmg';
      el.style.display = 'none';
      this.root.append(el);
      this.markers.push({ el, at: new Vector3(), t: 0, live: false });
    }
  }

  attach(parent: HTMLElement): void {
    parent.append(this.root);
  }

  /** Número de daño en un punto del mundo (lo ve quien acierta). */
  damage(at: Vec3, amount: number, kill: boolean): void {
    const m = this.markers[this.next]!;
    this.next = (this.next + 1) % this.markers.length;
    m.at.set(at.x, at.y + 0.35, at.z);
    m.t = 0;
    m.live = true;
    m.el.textContent = String(Math.round(amount));
    m.el.className = `dmg${kill ? ' dmg--kill' : amount >= 40 ? ' dmg--big' : ''}`;
    m.el.style.display = '';
  }

  /** Fase 17.1: cruz confirmada por la autoridad: blanca (cuerpo), amarilla (cabeza), roja y mayor (eliminación). */
  hit(kill: boolean, head = false): void {
    this.hitT = kill ? 0.4 : 0.2;
    this.hitmarker.classList.toggle('hitmarker--kill', kill);
    this.hitmarker.classList.toggle('hitmarker--head', head && !kill);
  }

  /** Zombi apuntado (o null): barra de vida sobre su cabeza. */
  aimTarget(at: Vec3 | null, fraction: number): void {
    this.barOn = at !== null;
    if (!at) { this.bar.style.display = 'none'; return; }
    this.barAt.set(at.x, at.y + 2.15, at.z);
    this.barFill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
  }

  /**
   * Fase 17: daño recibido desde (x, z). La tormenta no tiene dirección: borde morado.
   * Un golpe del mismo tipo desde un sector parecido renueva el indicador existente.
   */
  damageFrom(kind: DamageSource, x = 0, z = 0): void {
    if (kind === 'storm') { this.stormT = DAMAGE_DIR.life * 0.6; return; }
    let slot: DirMarker | null = null;
    for (const d of this.dirs) if (d.live && d.kind === kind && Math.hypot(d.x - x, d.z - z) < 3) { slot = d; break; }
    if (!slot) slot = this.dirs.find((d) => !d.live) ?? this.dirs.reduce((a, b) => (a.t > b.t ? a : b));
    if (!slot.live) this.dirLive++;
    slot.x = x; slot.z = z; slot.t = 0; slot.live = true; slot.kind = kind;
    slot.el.className = `dmgdir dmgdir--${kind}`;
    slot.el.style.display = '';
  }

  hurtFlash(): void {
    this.hurtT = 0.45;
  }

  /**
   * @param crosshairPx semiapertura de la mira en px (0 = oculta).
   */
  setScope(zoom: 0 | 2): void {
    if(this.scopeZoom===zoom)return;
    this.scopeZoom=zoom; this.scope.style.display=zoom?'':'none'; this.scope.dataset.zoom=String(zoom);
    this.scope.querySelector('.optic__label')!.textContent=zoom ? `x${zoom}` : '';
  }
  /** Actualiza los indicadores de procedencia (solo si hay alguno activo). */
  private frameDirections(dt: number, me: { x: number; z: number } | null, fwdX: number, fwdZ: number): void {
    if (this.stormT > 0 || this.stormEdge.style.opacity !== '0') {
      this.stormT = Math.max(0, this.stormT - dt);
      this.stormEdge.style.opacity = this.stormT > 0 ? (Math.min(1, this.stormT * 1.5) * 0.85).toFixed(2) : '0';
    }
    if (this.dirLive === 0) return;
    for (const d of this.dirs) {
      if (!d.live) continue;
      d.t += dt;
      const a = me ? damageScreenAngle(me.x, me.z, d.x, d.z, fwdX, fwdZ) : null;
      if (d.t >= DAMAGE_DIR.life || a === null) { d.live = false; this.dirLive--; d.el.style.display = 'none'; continue; }
      d.el.style.transform = `translate(-50%, -50%) rotate(${a.toFixed(3)}rad) translateY(calc(-1 * var(--dmgdir-r, 22vmin)))`;
      d.el.style.opacity = Math.min(1, (DAMAGE_DIR.life - d.t) * 1.2).toFixed(2);
    }
  }

  /** Fase 17: posición propia y dirección de la cámara (para orientar los indicadores). */
  setViewer(me: { x: number; z: number } | null, fwdX: number, fwdZ: number): void {
    this.viewer = me; this.fwdX = fwdX; this.fwdZ = fwdZ;
  }
  private viewer: { x: number; z: number } | null = null;
  private fwdX = 0;
  private fwdZ = -1;

  frame(camera: Camera, width: number, height: number, dt: number, crosshairPx: number): void {
    this.frameDirections(dt, this.viewer, this.fwdX, this.fwdZ);
    this.crosshair.style.display = crosshairPx > 0 && !this.scopeZoom ? '' : 'none';
    if (crosshairPx > 0) this.crosshair.style.setProperty('--gap', `${Math.min(80, crosshairPx).toFixed(1)}px`);
    this.hitT = Math.max(0, this.hitT - dt);
    this.hitmarker.style.opacity = this.hitT > 0 ? String(Math.min(1, this.hitT * 8)) : '0';
    if (this.hitT > 0) this.hitmarker.style.transform = `scale(${(1 + this.hitT * 0.6).toFixed(2)})`;
    this.hurtT = Math.max(0, this.hurtT - dt);
    this.hurt.style.opacity = this.hurtT > 0 ? String(this.hurtT * 1.4) : '0';
    if (this.barOn) {
      this.v.copy(this.barAt).project(camera);
      const show = this.v.z <= 1 && this.v.z >= -1;
      this.bar.style.display = show ? '' : 'none';
      if (show) this.bar.style.transform = `translate(${(((this.v.x + 1) / 2) * width).toFixed(1)}px, ${(((1 - this.v.y) / 2) * height).toFixed(1)}px) translate(-50%, -50%)`;
    }
    for (const m of this.markers) {
      if (!m.live) continue;
      m.t += dt;
      if (m.t >= MARKER_LIFE) {
        m.live = false;
        m.el.style.display = 'none';
        continue;
      }
      this.v.copy(m.at);
      this.v.y += m.t * 0.9;
      this.v.project(camera);
      if (this.v.z > 1 || this.v.z < -1) {
        m.el.style.opacity = '0';
        continue;
      }
      const x = ((this.v.x + 1) / 2) * width;
      const y = ((1 - this.v.y) / 2) * height;
      m.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(1 + (1 - m.t / MARKER_LIFE) * 0.25).toFixed(2)})`;
      m.el.style.opacity = String(Math.min(1, (MARKER_LIFE - m.t) * 3));
    }
  }

  dispose(): void {
    this.structures.dispose();
    this.root.remove();
  }
}
