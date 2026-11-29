import type { MotorModifiers, MotorState } from './movement';
import type { PlayerState, Vec3 } from './types';

/**
 * Estado autoritativo privado del propietario, al terminar lastProcessedSeq.
 * El servidor debe enviar también el motor (velocidades, yaw, suelo, coyote,
 * búfer y flanco de salto) y los modificadores vigentes en ese tick.
 * La velocidad pública tras colisiones puede diferir de la intención del motor.
 * Requiere el mismo mapa, colisionadores y paso fijo en ambos extremos.
 */
export interface CharacterSnapshot {
  position: Vec3;
  motor: MotorState;
  modifiers: MotorModifiers;
  velocity: Vec3;
  locomotion: PlayerState['locomotion'];
  lastProcessedSeq: number;
}

const near = (a: number | undefined, b: number | undefined, eps: number): boolean => Math.abs((a ?? 0) - (b ?? 0)) <= eps;

/**
 * Fase 17.1: ¿el estado autoritativo coincide con lo que el cliente ya predijo para esa misma
 * entrada? Si coincide, la reconciliación no necesita restaurar ni re-simular (antes se
 * re-simulaban todas las entradas pendientes en CADA corrección aunque la diferencia fuera 0).
 * Compara posición, velocidad, motor (incl. deslizamiento/superación) y modificadores.
 */
export function sameCharacterState(p: CharacterSnapshot, a: CharacterSnapshot): boolean {
  const P = 0.005, V = 0.02, T = 1e-3;
  const pm = p.motor, am = a.motor, pf = p.modifiers, af = a.modifiers;
  return near(p.position.x, a.position.x, P) && near(p.position.y, a.position.y, P) && near(p.position.z, a.position.z, P)
    && near(pm.vx, am.vx, V) && near(pm.vy, am.vy, V) && near(pm.vz, am.vz, V) && near(pm.yaw, am.yaw, 1e-3)
    && pm.grounded === am.grounded && !!pm.crouched === !!am.crouched && pm.jumpHeld === am.jumpHeld
    && near(pm.coyote, am.coyote, T) && near(pm.jumpBuffer, am.jumpBuffer, T)
    && near(pm.slide, am.slide, T) && near(pm.slideCd, am.slideCd, T) && !!pm.crouchHeld === !!am.crouchHeld && !!pm.crouchLock === !!am.crouchLock && !!pm.sprintHeld === !!am.sprintHeld
    && near(pm.vault, am.vault, T) && near(pm.vaultLeft, am.vaultLeft, P)
    && !!pf.frozen === !!af.frozen && pf.air === af.air && pf.canJump === af.canJump && pf.canSprint === af.canSprint
    && pf.speedMultiplier === af.speedMultiplier && pf.faceMovement === af.faceMovement
    && (pf.descent?.radius ?? -1) === (af.descent?.radius ?? -1) && (pf.descent?.x ?? 0) === (af.descent?.x ?? 0) && (pf.descent?.z ?? 0) === (af.descent?.z ?? 0);
}
