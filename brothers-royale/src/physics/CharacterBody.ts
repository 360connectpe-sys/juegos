import { constrain } from '@shared/battle/zone';
import type RAPIERNS from '@dimforge/rapier3d-compat';
import { PLAYER, SIMULATION, SLIDE, VAULT } from '@shared/constants';
import {
  applyCollisionResult,
  DEFAULT_MODIFIERS,
  deriveLocomotion,
  initialMotorState,
  motorIntent,
  type MotorModifiers,
  type MotorState,
} from '@shared/movement';
import { isValidPlayerInput } from '@shared/inputValidation';
import type { CharacterSnapshot } from '@shared/reconciliation';
export type { CharacterSnapshot } from '@shared/reconciliation';
import { Buttons, emptyInput, hasButton, type PlayerInput, type PlayerState, type Vec3 } from '@shared/types';

const IDENTITY_ROT = { x: 0, y: 0, z: 0, w: 1 };
import { PLAYER_GROUPS } from './groups';
import type { PhysicsWorld } from './PhysicsWorld';

export interface StepEvents {
  jumped: boolean;
  landed: boolean;
  /** Velocidad vertical al aterrizar (para animación/daño por caída futuro). */
  impactSpeed: number;
}

const FOOT_OFFSET = PLAYER.halfHeight + PLAYER.radius;

/**
 * Personaje cinemático: lógica de movimiento pura (`shared/movement`) +
 * resolución de colisiones con el KinematicCharacterController de Rapier
 * (pendientes, escalones, superficies elevadas). El mismo código correrá en el
 * servidor autoritativo y en el cliente para predicción.
 */
export class CharacterBody {
  private readonly body: RAPIERNS.RigidBody;
  private readonly collider: RAPIERNS.Collider;
  private readonly controller: RAPIERNS.KinematicCharacterController;
  private motor: MotorState = initialMotorState();
  /** Modificadores de movimiento (combate/construcción los cambiarán). */
  modifiers: MotorModifiers = { ...DEFAULT_MODIFIERS };
  readonly state: PlayerState;
  readonly lastEvents: StepEvents = { jumped: false, landed: false, impactSpeed: 0 };
  private readonly desired = { x: 0, y: 0, z: 0 };
  private readonly idleInput: PlayerInput = emptyInput(0);

  constructor(
    private readonly physics: PhysicsWorld,
    id: string,
    name: string,
    spawn: Vec3,
  ) {
    const R = physics.R;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + FOOT_OFFSET, spawn.z),
    );
    this.collider = physics.world.createCollider(
      R.ColliderDesc.capsule(PLAYER.halfHeight, PLAYER.radius).setCollisionGroups(PLAYER_GROUPS),
      this.body,
    );
    this.controller = physics.world.createCharacterController(0.02);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.enableAutostep(PLAYER.maxStepHeight, 0.15, false);
    this.controller.enableSnapToGround(0.35);
    this.controller.setMaxSlopeClimbAngle((PLAYER.maxSlopeDeg * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle(((PLAYER.maxSlopeDeg + 5) * Math.PI) / 180);
    this.controller.setSlideEnabled(true);

    this.state = {
      id,
      name,
      position: { ...spawn },
      velocity: { x: 0, y: 0, z: 0 },
      yaw: 0,
      grounded: false,
      locomotion: 'fall',
      lastProcessedSeq: 0,
    };
  }

  step(input: PlayerInput, dt: number = SIMULATION.fixedDt, replaying = false): PlayerState {
    this.lastEvents.jumped = false;
    this.lastEvents.landed = false;
    this.lastEvents.impactSpeed = 0;
    if (!isValidPlayerInput(input, this.state.lastProcessedSeq)) return this.state;
    this.simulate(input, dt, replaying);
    this.state.lastProcessedSeq = input.seq;
    return this.state;
  }

  /**
   * Paso sin entrada (el servidor lo usa si un cliente deja de enviar entradas:
   * la gravedad sigue actuando). No consume secuencia, así que no altera la
   * reconciliación del cliente cuando vuelve a enviar.
   */
  stepIdle(dt: number = SIMULATION.fixedDt): PlayerState {
    this.lastEvents.jumped = false;
    this.lastEvents.landed = false;
    this.lastEvents.impactSpeed = 0;
    this.idleInput.aimYaw = this.motor.yaw;
    this.simulate(this.idleInput, dt, false);
    return this.state;
  }

  private simulate(input: PlayerInput, dt: number, replaying: boolean): void {
    if (this.modifiers.frozen) {
      this.state.velocity.x = this.state.velocity.y = this.state.velocity.z = 0;
      this.lastEvents.jumped = this.lastEvents.landed = false; this.lastEvents.impactSpeed = 0;
      return;
    }
    const m = this.motor;
    // Fase 15: agacharse (botón CROUCH). Solo en tierra o saltando, nunca cayendo del avión;
    // no se levanta si no cabe de pie (techo, rampa, mesa encima).
    // Fase 17: flanco de CROUCH corriendo = deslizamiento; tras deslizar con SPRINT se vuelve a
    // correr y CROUCH queda bloqueado hasta soltarlo.
    const crouchBit = hasButton(input.buttons, Buttons.CROUCH) && !this.modifiers.air && !this.modifiers.descent;
    const crouchEdge = crouchBit && !m.crouchHeld;
    m.crouchHeld = crouchBit;
    if (!crouchBit) m.crouchLock = false;
    m.slideCd = Math.max(0, (m.slideCd ?? 0) - dt);
    const sliding = (m.slide ?? 0) > 0;
    const vaulting = (m.vault ?? 0) > 0;
    // Fase 17.1: agachado inteligente. Pulsar correr (moviéndose) o saltar se levanta solo si cabe
    // de pie (si no, sigue agachado: postura segura) y el CROUCH mantenido queda bloqueado hasta
    // soltarlo. El salto se ejecuta en ese mismo tick (sin segunda pulsación).
    const sprintBit = hasButton(input.buttons, Buttons.SPRINT);
    const sprintEdge = sprintBit && !m.sprintHeld;
    m.sprintHeld = sprintBit;
    const moving = Math.hypot(input.moveX, input.moveZ) > 0.2;
    const jumpEdgeNow = hasButton(input.buttons, Buttons.JUMP) && !m.jumpHeld;
    if (m.crouched && !sliding && !vaulting && ((sprintEdge && moving) || jumpEdgeNow) && this.canStand()) {
      m.crouched = false; this.applyShape();
      if (crouchBit) m.crouchLock = true;
    }
    const wantCrouch = crouchBit && !m.crouchLock;
    if (!sliding && !vaulting && crouchEdge && !m.crouched && m.grounded && !this.modifiers.frozen
      && this.modifiers.canSprint && (m.slideCd ?? 0) <= 0 && Math.hypot(m.vx, m.vz) >= SLIDE.minSpeed - 0.05) {
      m.slide = SLIDE.duration; m.crouched = true; this.applyShape();
      const k = SLIDE.boost / Math.max(1e-3, Math.hypot(m.vx, m.vz));
      m.vx *= k; m.vz *= k;
    } else if (!sliding && !vaulting) {
      if (wantCrouch && !m.crouched) { m.crouched = true; this.applyShape(); }
      else if (!wantCrouch && m.crouched && this.canStand()) { m.crouched = false; this.applyShape(); }
    }
    const wasGrounded = m.grounded;
    const vyBefore = m.vy;
    // Fase 17: superar obstáculo bajo (flanco de salto en el suelo frente a un borde de 0,42-1,05 m).
    const jumpDown = hasButton(input.buttons, Buttons.JUMP);
    if (!vaulting && !sliding && jumpDown && !m.jumpHeld && m.grounded && !m.crouched && this.modifiers.canJump
      && !this.modifiers.air && !this.modifiers.descent) this.tryStartVault();
    if ((m.vault ?? 0) > 0) { this.stepVault(input, dt, wasGrounded, vyBefore, replaying); return; }
    const { jumped } = motorIntent(m, input, dt, this.modifiers);

    const d = this.desired;
    d.x = m.vx * dt;
    d.y = m.vy * dt;
    d.z = m.vz * dt;
    if (this.modifiers.descent) {
      const p = this.body.translation();
      const next = constrain(this.modifiers.descent, { x: p.x + d.x, z: p.z + d.z }, PLAYER.radius);
      d.x = next.x - p.x; d.z = next.z - p.z;
    }
    this.controller.computeColliderMovement(this.collider, d, undefined, PLAYER_GROUPS);
    const move = this.controller.computedMovement();
    const grounded = this.controller.computedGrounded() && !jumped;
    applyCollisionResult(m, d, move, grounded, dt);
    if (sliding) {
      // Contra una pared o al acabar el tiempo termina; con SPRINT (o sin CROUCH) se levanta si cabe.
      if ((m.slide ?? 0) > 0 && Math.hypot(m.vx, m.vz) < SLIDE.stopSpeed) m.slide = 0;
      if ((m.slide ?? 0) <= 0) {
        m.slide = 0; m.slideCd = SLIDE.cooldown;
        const run = hasButton(input.buttons, Buttons.SPRINT);
        if ((run || !crouchBit) && this.canStand()) { m.crouched = false; this.applyShape(); if (crouchBit) m.crouchLock = true; }
      }
    }

    const p = this.body.translation();
    const next = { x: p.x + move.x, y: p.y + move.y, z: p.z + move.z };
    this.body.setNextKinematicTranslation(next);
    // Aplica ya la posición (sin esperar a world.step) para que pasos
    // consecutivos (p. ej. al re-simular en reconciliación) sean coherentes.
    this.body.setTranslation(next, true);
    this.physics.world.propagateModifiedBodyPositionsToColliders();

    const ev = this.lastEvents;
    ev.jumped = !replaying && jumped;
    ev.landed = !replaying && !wasGrounded && grounded;
    ev.impactSpeed = ev.landed ? -vyBefore : 0;

    const s = this.state;
    s.position.x = next.x;
    s.position.y = next.y - this.footOffset;
    s.position.z = next.z;
    s.velocity.x = move.x / dt;
    s.velocity.y = move.y / dt;
    s.velocity.z = move.z / dt;
    s.yaw = m.yaw;
    s.grounded = grounded;
    s.locomotion = deriveLocomotion(grounded, m.vx, m.vy, m.vz, !!m.crouched, (m.slide ?? 0) > 0 ? 'slide' : null);
  }

  /** Pies actuales (centro de la cápsula − desplazamiento). */
  private feetY(): number { return this.body.translation().y - this.footOffset; }

  /** ¿Cabe la cápsula de pie con los pies en (x, feetY, z)? (ignora jugadores). */
  private freeAt(x: number, feetY: number, z: number): boolean {
    this.probe ??= new this.physics.R.Capsule(PLAYER.halfHeight - 0.04, PLAYER.radius - 0.03);
    const c = { x, y: feetY + PLAYER.halfHeight + PLAYER.radius, z };
    return !this.physics.world.intersectionWithShape(c, IDENTITY_ROT, this.probe, undefined, PLAYER_GROUPS, this.collider);
  }
  private probe: RAPIERNS.Capsule | null = null;

  /**
   * Fase 17: busca un obstáculo bajo delante (según el yaw) y, si hay hueco encima y sitio para
   * aterrizar, prepara la superación en el motor. Solo consultas; nada se mueve aquí.
   */
  private tryStartVault(): void {
    const m = this.motor;
    const t = this.body.translation();
    const fy = t.y - this.footOffset;
    const dx = Math.sin(m.yaw), dz = Math.cos(m.yaw);
    const dir = { x: dx, y: 0, z: dz };
    const reach = PLAYER.radius + VAULT.reach;
    const low = this.physics.castStatic({ x: t.x, y: fy + VAULT.minHeight + 0.06, z: t.z }, dir, reach);
    if (low === null) return;
    // El borde superior debe quedar por debajo del máximo: a esa altura no hay obstáculo cerca.
    const high = this.physics.castStatic({ x: t.x, y: fy + VAULT.maxHeight + 0.12, z: t.z }, dir, low + 0.45);
    if (high !== null) return;
    const fromY = fy + VAULT.maxHeight + 0.1;
    const topAt = (dist: number): number | null => {
      const g = this.physics.groundHeightAt(t.x + dx * dist, t.z + dz * dist, fromY);
      return g === null || g > fromY - 0.01 ? null : g;
    };
    const top = topAt(low + 0.12);
    if (top === null) return;
    const h = top - fy;
    if (h < VAULT.minHeight || h > VAULT.maxHeight) return;
    // Profundidad: se avanza sobre el obstáculo hasta encontrar suelo más bajo (o se sube encima).
    let land = low + PLAYER.radius + 0.25;
    for (let e = low + 0.25; e <= low + VAULT.maxDepth; e += 0.2) {
      const g = topAt(e);
      if (g === null || g > top + 0.2) return; // algo más alto encima o fuera del mapa
      if (g < top - 0.25) { land = e + PLAYER.radius + 0.12; break; }
    }
    const peak = top + 0.08;
    // Hueco libre: subiendo en el sitio, encima del obstáculo y en el punto de aterrizaje.
    if (!this.freeAt(t.x, peak, t.z)) return;
    if (!this.freeAt(t.x + dx * (low + PLAYER.radius + 0.06), peak, t.z + dz * (low + PLAYER.radius + 0.06))) return;
    const lx = t.x + dx * land, lz = t.z + dz * land;
    const lg = this.physics.groundHeightAt(lx, lz, peak + 0.05);
    if (lg === null || !this.freeAt(lx, Math.max(lg, peak - 3) + 0.05, lz)) return;
    m.vault = VAULT.maxTime; m.vaultTop = peak; m.vaultDx = dx; m.vaultDz = dz; m.vaultLeft = land;
    m.jumpHeld = true; m.jumpBuffer = 0; m.coyote = 0; m.slide = 0;
  }

  /** Fase 17: un tick de superación (sube y luego avanza con el controlador: nada atraviesa paredes). */
  private stepVault(input: PlayerInput, dt: number, wasGrounded: boolean, vyBefore: number, replaying: boolean): void {
    const m = this.motor;
    m.jumpHeld = hasButton(input.buttons, Buttons.JUMP);
    m.vault = Math.max(0, (m.vault ?? 0) - dt);
    const fy = this.feetY();
    const d = this.desired;
    const rising = fy < (m.vaultTop ?? 0) - 0.01;
    if (rising) {
      d.x = 0; d.z = 0; d.y = Math.min(VAULT.riseSpeed * dt, (m.vaultTop ?? 0) - fy);
    } else {
      const step = Math.min(VAULT.overSpeed * dt, m.vaultLeft ?? 0);
      d.x = (m.vaultDx ?? 0) * step; d.z = (m.vaultDz ?? 0) * step; d.y = 0;
    }
    this.controller.computeColliderMovement(this.collider, d, undefined, PLAYER_GROUPS);
    const move = this.controller.computedMovement();
    const p = this.body.translation();
    const next = { x: p.x + move.x, y: p.y + move.y, z: p.z + move.z };
    this.body.setNextKinematicTranslation(next);
    this.body.setTranslation(next, true);
    this.physics.world.propagateModifiedBodyPositionsToColliders();
    let done = m.vault <= 0;
    if (rising) { if (move.y < d.y * 0.4) done = true; }
    else {
      const moved = Math.hypot(move.x, move.z);
      m.vaultLeft = Math.max(0, (m.vaultLeft ?? 0) - moved);
      if (moved < Math.hypot(d.x, d.z) * 0.3 || (m.vaultLeft ?? 0) <= 1e-3) done = true;
    }
    m.vx = rising ? 0 : (m.vaultDx ?? 0) * VAULT.overSpeed * 0.6;
    m.vz = rising ? 0 : (m.vaultDz ?? 0) * VAULT.overSpeed * 0.6;
    m.vy = 0;
    m.grounded = false;
    if (done) { m.vault = 0; m.vaultLeft = 0; }
    const ev = this.lastEvents;
    ev.jumped = false;
    ev.landed = false;
    ev.impactSpeed = 0;
    void wasGrounded; void vyBefore; void replaying;
    const s = this.state;
    s.position.x = next.x; s.position.y = next.y - this.footOffset; s.position.z = next.z;
    s.velocity.x = move.x / dt; s.velocity.y = move.y / dt; s.velocity.z = move.z / dt;
    s.yaw = m.yaw;
    s.grounded = false;
    s.locomotion = 'vault';
  }

  /** ¿Deslizando o superando un obstáculo? (vista). */
  get action(): 'slide' | 'vault' | null { return (this.motor.slide ?? 0) > 0 ? 'slide' : (this.motor.vault ?? 0) > 0 ? 'vault' : null; }

  snapshot(): CharacterSnapshot {
    return {
      position: { ...this.state.position },
      motor: { ...this.motor },
      modifiers: { ...this.modifiers, ...(this.modifiers.descent?{descent:{...this.modifiers.descent}}:{}) },
      velocity: { ...this.state.velocity },
      locomotion: this.state.locomotion,
      lastProcessedSeq: this.state.lastProcessedSeq,
    };
  }

  /** Cápsula de pie o agachada (misma base: los pies no se mueven). */
  private applyShape(): void {
    const h = this.motor.crouched ? PLAYER.crouchHalfHeight : PLAYER.halfHeight;
    const old = this.collider.halfHeight();
    if (Math.abs(old - h) < 1e-6) return;
    // El centro del cuerpo baja/sube lo mismo que cambia la cápsula: los pies no se mueven.
    // (Desplazar solo el colisionador confundía al controlador de Rapier: se hundía y atascaba.)
    const t = this.body.translation();
    const next = { x: t.x, y: t.y + (h - old), z: t.z };
    this.collider.setHalfHeight(h);
    this.body.setTranslation(next, true);
    this.body.setNextKinematicTranslation(next);
    this.physics.world.propagateModifiedBodyPositionsToColliders();
  }

  /** Distancia de los pies al centro de la cápsula (de pie o agachado). */
  private get footOffset(): number { return (this.motor.crouched ? PLAYER.crouchHalfHeight : PLAYER.halfHeight) + PLAYER.radius; }

  /** ¿Cabe de pie aquí? (solo mundo, estructuras y construcciones; nunca otros jugadores). */
  private canStand(): boolean {
    const t = this.body.translation();
    // Cápsula de pie algo recortada por abajo (no debe tocar el suelo que se pisa).
    const c = { x: t.x, y: t.y + (PLAYER.halfHeight - PLAYER.crouchHalfHeight) + 0.08, z: t.z };
    const shape = new this.physics.R.Capsule(PLAYER.halfHeight - 0.08, PLAYER.radius - 0.02);
    return !this.physics.world.intersectionWithShape(c, IDENTITY_ROT, shape, undefined, PLAYER_GROUPS, this.collider);
  }

  /** ¿Agachado? (vista, cámara y caja de impacto). */
  get crouched(): boolean { return !!this.motor.crouched; }

  restore(snap: CharacterSnapshot): void {
    this.motor = { ...snap.motor };
    this.applyShape();
    this.modifiers = { ...snap.modifiers, ...(snap.modifiers.descent?{descent:{...snap.modifiers.descent}}:{}) };
    this.setFeet(snap.position);
    this.state.velocity = { ...snap.velocity };
    this.state.locomotion = snap.locomotion;
    this.lastEvents.jumped = false;
    this.lastEvents.landed = false;
    this.lastEvents.impactSpeed = 0;
    this.state.yaw = snap.motor.yaw;
    this.state.grounded = snap.motor.grounded;
    this.state.lastProcessedSeq = snap.lastProcessedSeq;
  }

  teleport(p: Vec3): void {
    this.motor = initialMotorState(this.motor.yaw);
    this.applyShape();
    this.setFeet(p);
    this.state.velocity = { x: 0, y: 0, z: 0 };
    // Tras un teletransporte no se está apoyado hasta el siguiente paso (no "aterrizar" en el aire).
    this.state.grounded = false;
  }

  private setFeet(p: Vec3): void {
    const t = { x: p.x, y: p.y + this.footOffset, z: p.z };
    this.body.setTranslation(t, true);
    this.body.setNextKinematicTranslation(t);
    // Sin esto el colisionador seguiría en la posición vieja hasta el próximo world.step().
    this.physics.world.propagateModifiedBodyPositionsToColliders();
    this.state.position = { ...p };
  }

  dispose(): void {
    this.physics.world.removeCharacterController(this.controller);
    this.physics.world.removeRigidBody(this.body);
  }
}
