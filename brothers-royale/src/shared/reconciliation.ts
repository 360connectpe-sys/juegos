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

/** Tabla exhaustiva: añadir estado al motor obliga a decidir cómo compararlo aquí. */
const MOTOR_FIELDS:Record<keyof Required<MotorState>,'number'|'boolean'>={
  vx:'number',vy:'number',vz:'number',yaw:'number',grounded:'boolean',coyote:'number',jumpBuffer:'number',jumpHeld:'boolean',
  crouched:'boolean',slide:'number',slideCd:'number',crouchHeld:'boolean',crouchLock:'boolean',sprintHeld:'boolean',
  vault:'number',vaultTop:'number',vaultDx:'number',vaultDz:'number',vaultLeft:'number',
};
const equalNumber=(a:number|undefined,b:number|undefined):boolean=>Number.isFinite(a??0)&&Number.isFinite(b??0)&&(a??0)===(b??0);
/** Solo se omite una restauración si TODO el estado determinista coincide, sin tolerancias. */
export function sameCharacterState(p:CharacterSnapshot,a:CharacterSnapshot):boolean {
  if(p.lastProcessedSeq!==a.lastProcessedSeq||p.locomotion!==a.locomotion)return false;
  if(!equalNumber(p.position.x,a.position.x)||!equalNumber(p.position.y,a.position.y)||!equalNumber(p.position.z,a.position.z)
    ||!equalNumber(p.velocity.x,a.velocity.x)||!equalNumber(p.velocity.y,a.velocity.y)||!equalNumber(p.velocity.z,a.velocity.z))return false;
  for(const name in MOTOR_FIELDS){const k=name as keyof MotorState;
    if(MOTOR_FIELDS[k]==='boolean'){if(Boolean(p.motor[k])!==Boolean(a.motor[k]))return false;}
    else if(!equalNumber(p.motor[k] as number|undefined,a.motor[k] as number|undefined))return false;
  }
  const pf=p.modifiers,af=a.modifiers;
  return !!pf.frozen===!!af.frozen&&pf.air===af.air&&pf.canJump===af.canJump&&pf.canSprint===af.canSprint
    &&pf.speedMultiplier===af.speedMultiplier&&pf.faceMovement===af.faceMovement&&!!pf.descent===!!af.descent
    &&(!pf.descent||!!af.descent&&equalNumber(pf.descent.radius,af.descent.radius)&&equalNumber(pf.descent.x,af.descent.x)&&equalNumber(pf.descent.z,af.descent.z));
}
