/**
 * Fase 17: asistencia de apuntado moderada (solo fricción). Cerca de un objetivo visible la
 * mirada táctil/mando gira más despacio; nunca mueve la mira sola, no dispara y no toca daño,
 * dispersión ni cajas de impacto. Con ratón no se aplica (InputManager).
 */
export const AIM_ASSIST = {
  /** Reducción máxima de la sensibilidad con intensidad 1 (×0,5 justo encima del objetivo). */
  maxSlow: 0.5,
  /** Radio de la zona de fricción en fracción de la altura de pantalla. */
  radius: 0.075,
  /** Alcance máximo (m). */
  range: 60,
} as const;

/** Factor de sensibilidad (≤ 1) para la distancia en px del objetivo más cercano a la mira. */
export function aimAssistFactor(strength: number, distPx: number | null, radiusPx: number): number {
  if (!(strength > 0) || distPx === null || !(radiusPx > 0) || distPx >= radiusPx) return 1;
  const k = 1 - distPx / radiusPx;
  return 1 - Math.min(1, strength) * AIM_ASSIST.maxSlow * k;
}
