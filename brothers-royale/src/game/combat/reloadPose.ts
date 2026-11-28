import { RARITY_MODS, WEAPON_STATS } from '@shared/combat/weapons';
import type { ItemKind, Rarity, WeaponKind } from '@shared/items';

/**
 * Fase 17: animación procedural de recarga (pura, sin Three). Devuelve la pose para la fracción
 * `t` (0..1) de la recarga REAL del arma: así la animación dura lo mismo que la recarga de la
 * autoridad (se cancela sola cuando la acción deja de ser «reload»).
 *  - drop: cuánto baja el arma (m, vista en 1ª persona); tilt: giro lateral del arma (rad);
 *  - hand: 0 = mano izquierda en el arma, 1 = en el cinturón (cargador nuevo);
 *  - mag: 0 = cargador puesto, 1 = fuera (en la mano izquierda, visible);
 *  - pump/bolt: golpes de corredera o cerrojo (0..1).
 */
export interface ReloadPose { drop: number; tilt: number; hand: number; mag: number; pump: number; bolt: number }

const smooth = (a: number, b: number, t: number) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
const bump = (a: number, b: number, t: number) => { const k = (t - a) / (b - a); return k <= 0 || k >= 1 ? 0 : Math.sin(k * Math.PI); };

export function reloadSeconds(kind: ItemKind | null, rarity: Rarity = 'common'): number {
  const s = kind && (WEAPON_STATS as Record<string, { reloadSeconds: number } | undefined>)[kind];
  return s ? s.reloadSeconds * RARITY_MODS[rarity].reload : 1.5;
}

export function reloadPose(kind: ItemKind | null, t: number, out: ReloadPose = { drop: 0, tilt: 0, hand: 0, mag: 0, pump: 0, bolt: 0 }): ReloadPose {
  const x = Math.max(0, Math.min(1, t));
  out.drop = out.tilt = out.hand = out.mag = out.pump = out.bolt = 0;
  const w = kind as WeaponKind;
  const lift = smooth(0, 0.12, x) * (1 - smooth(0.88, 1, x));
  if (w === 'shotgun') {
    // Cartucho a cartucho: la mano va del cinturón a la recámara cinco veces y se bombea al final.
    out.drop = 0.07 * lift; out.tilt = 0.5 * lift;
    out.hand = x < 0.82 ? Math.abs(Math.sin(x / 0.82 * Math.PI * 5)) * lift : 0;
    out.pump = bump(0.84, 0.98, x);
    return out;
  }
  // Cargador: inclinar, sacar (0,15-0,32), mano al cinturón (0,32-0,5), insertar (0,5-0,7).
  out.tilt = (w === 'sniper' ? 0.45 : w === 'pistol' ? 0.3 : 0.55) * lift;
  out.drop = (w === 'pistol' ? 0.05 : 0.09) * lift;
  out.mag = smooth(0.14, 0.24, x) * (1 - smooth(0.62, 0.7, x));
  out.hand = smooth(0.22, 0.4, x) * (1 - smooth(0.46, 0.64, x));
  if (w === 'sniper') out.bolt = bump(0.74, 0.92, x);
  else if (w === 'rifle' || w === 'smg') out.pump = bump(0.74, 0.86, x) * 0.6; // tirar del cerrojo
  else out.pump = bump(0.72, 0.82, x) * 0.4; // corredera de la pistola
  return out;
}
