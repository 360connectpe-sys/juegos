import type { WorldLayout } from '@shared/world/layout';
import { terrainHeight } from '@shared/world/terrain';
import { BUILD } from '@shared/building/BuildingState';
import type { Vec3 } from '@shared/types';
import type { ImpactMaterial } from './CombatFx';

/**
 * Fase 17: material del punto de impacto (solo vista y sonido). Construcciones y árboles = madera,
 * rocas y edificios = piedra, suelo = tierra, cofres y cajas = metal. Pura: mismos datos del mapa.
 */
export function impactMaterial(at: Vec3, layout: WorldLayout, pieces: Iterable<{ x: number; y: number; z: number }> = []): ImpactMaterial {
  for (const p of pieces) if (Math.abs(p.x - at.x) <= BUILD.size / 2 + 0.2 && Math.abs(p.z - at.z) <= BUILD.size / 2 + 0.2 && at.y >= p.y - 0.3 && at.y <= p.y + BUILD.size + 0.3) return 'wood';
  for (const t of layout.trees) if (Math.hypot(t.x - at.x, t.z - at.z) < 0.45 * t.scale + 0.1 && at.y < t.y + 2.6 * t.scale) return 'wood';
  for (const r of layout.rocks) if (Math.hypot(r.x - at.x, r.z - at.z) < 1.0 * r.scale + 0.1) return 'stone';
  for (const c of layout.chests) if (Math.hypot(c.x - at.x, c.z - at.z) < 0.8 && at.y < c.y + 1) return 'metal';
  if (Math.abs(at.y - terrainHeight(at.x, at.z, layout.terrain)) < 0.25) return 'dirt';
  return 'stone';
}
