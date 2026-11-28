/**
 * Fase 17: indicador direccional de daño (parte pura). El ángulo es de pantalla: 0 = arriba
 * (hacia donde mira la cámara), positivo en sentido horario. Se redondea a sectores de 30° para
 * indicar la procedencia sin revelar la posición exacta del atacante.
 */
export type DamageSource = 'enemy' | 'zombie' | 'storm';

export const DAMAGE_DIR = {
  /** Vida del indicador (s); se desvanece de forma progresiva. */
  life: 2.2,
  /** Sector angular (rad): 30°. */
  sector: Math.PI / 6,
  /** Máximo de indicadores a la vez (sin saturar el HUD). */
  max: 4,
} as const;

export function damageScreenAngle(victimX: number, victimZ: number, srcX: number, srcZ: number, camFwdX: number, camFwdZ: number): number | null {
  const dx = srcX - victimX, dz = srcZ - victimZ;
  const fl = Math.hypot(camFwdX, camFwdZ);
  if (Math.hypot(dx, dz) < 0.05 || fl < 1e-6) return null;
  const fx = camFwdX / fl, fz = camFwdZ / fl;
  // Derecha de pantalla en el plano XZ: (-fz, fx).
  const a = Math.atan2(dx * -fz + dz * fx, dx * fx + dz * fz);
  return quantizeAngle(a);
}

export function quantizeAngle(a: number): number {
  const q = Math.round(a / DAMAGE_DIR.sector) * DAMAGE_DIR.sector;
  return Math.atan2(Math.sin(q), Math.cos(q));
}
