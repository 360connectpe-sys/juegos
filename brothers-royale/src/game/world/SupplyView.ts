import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { SUPPLY, supplyHeight, type SupplyDrop } from '@shared/battle/supply';
import { box, merge } from './geometry';
import type { AirView } from './AirView';

/** Caja de suministros low poly original: madera azul con bandas naranjas y baliza. */
function crateGeometry() {
  const body = '#2f5f9e', band = '#ff9a1f', dark = '#1d355c';
  return merge([
    box(1.1, 0.9, 1.1, body, 0, 0.45, 0),
    box(1.14, 0.16, 1.14, band, 0, 0.62, 0),
    box(1.14, 0.16, 1.14, band, 0, 0.24, 0),
    box(0.16, 0.92, 1.14, dark, 0, 0.45, 0),
    box(1.14, 0.92, 0.16, dark, 0, 0.45, 0),
    box(0.22, 0.22, 0.22, '#ffd34d', 0, 1.0, 0),
  ]);
}

/**
 * Cajas de suministros (máx. 3) en UNA InstancedMesh; su paracaídas reutiliza el de AirView.
 * La altura sale del instante de la suelta (sin sincronización por tick).
 */
export class SupplyView {
  readonly mesh: InstancedMesh;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);
  private readonly sOpen = new Vector3();

  constructor() {
    this.mesh = new InstancedMesh(crateGeometry(), new MeshLambertMaterial({ vertexColors: true }), SUPPLY.maxActive);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.visible = false; this.mesh.frustumCulled = false;
  }

  /** Fase 17: cajas recién abiertas (ya fuera del estado): se abren y se hunden en 0,45 s. */
  private readonly opening: { x: number; y: number; z: number; yaw: number; t: number }[] = [];
  private landedPrev = new Map<number, { x: number; y: number; z: number; yaw: number }>();
  private landedNow = new Map<number, { x: number; y: number; z: number; yaw: number }>();
  private lastElapsed = 0;
  /** Fase 17.1: aviso al diagnóstico cuando una caja aterrizada desaparece (abierta o tormenta). */
  onOpened: (() => void) | null = null;

  update(drops: readonly SupplyDrop[] | undefined, elapsed: number, air: AirView | null): void {
    let n = 0;
    const dt = Math.max(0, Math.min(0.1, elapsed - this.lastElapsed));
    this.lastElapsed = elapsed;
    this.landedNow.clear();
    for (const d of drops ?? []) {
      if (n >= SUPPLY.maxActive) break;
      const h = supplyHeight(d, elapsed);
      // Leve balanceo mientras cae; quieta al aterrizar.
      const sway = h.landed ? 0 : Math.sin(elapsed * 1.7 + d.id) * 0.08;
      this.q.setFromAxisAngle(this.up, d.id * 1.3 + sway);
      this.v.set(d.x, h.y, d.z);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(n++, this.m);
      if (!h.landed) air?.addChute(d.x, h.y - 2.6, d.z, 0, 0.85);
      else this.landedNow.set(d.id, { x: d.x, y: h.y, z: d.z, yaw: d.id * 1.3 });
    }
    // Una caja que estaba en el suelo y desaparece se ha abierto (o la tormenta la ha eliminado).
    for (const [id, c] of this.landedPrev) if (!this.landedNow.has(id) && this.opening.length < SUPPLY.maxActive) { this.opening.push({ ...c, t: 0 }); this.onOpened?.(); }
    [this.landedPrev, this.landedNow] = [this.landedNow, this.landedPrev];
    for (let i = this.opening.length - 1; i >= 0; i--) {
      const o = this.opening[i]!;
      o.t += dt;
      if (o.t >= 0.45 || n >= SUPPLY.maxActive) { this.opening.splice(i, 1); continue; }
      const k = o.t / 0.45;
      this.q.setFromAxisAngle(this.up, o.yaw);
      this.v.set(o.x, o.y - k * 0.3, o.z);
      this.m.compose(this.v, this.q, this.sOpen.set(1 + k * 0.25, 1 - k * 0.85, 1 + k * 0.25));
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n; this.mesh.visible = n > 0;
    if (n) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void { this.mesh.dispose();this.opening.length=0;this.landedPrev.clear();this.landedNow.clear();this.onOpened=null; this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as MeshLambertMaterial).dispose(); }
}
