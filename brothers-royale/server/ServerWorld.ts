import { BattleRound } from '@shared/battle/BattleRound';
import { DEFAULT_MODIFIERS } from '@shared/movement';
/**
 * Mundo autoritativo del servidor. No depende de Colyseus ni del DOM: se
 * prueba en Node directamente y la sala (BrothersRoom) solo lo conecta a la red.
 * Reutiliza EXACTAMENTE la misma simulación que el cliente (mapa por semilla,
 * colisionadores, CharacterBody y validación de entradas).
 */
import { BuildingWorld } from '@/physics/BuildingWorld';
import { ZombieDirector } from '@/physics/ZombieDirector';
import { CharacterBody } from '@/physics/CharacterBody';
import { loadRapier, PhysicsWorld } from '@/physics/PhysicsWorld';
import { PLAYER, SIMULATION, WORLD } from '@shared/constants';
import { isValidPlayerInput } from '@shared/inputValidation';
import { packPlayer } from '@shared/netcodec';
import { NET, type RosterEntry, type SnapshotMessage } from '@shared/protocol';
import type { CharacterSnapshot } from '@shared/reconciliation';
import { MatchState, parseInventoryOp, type LineOfSight, type MatchEvent } from '@shared/match/MatchState';
import { CombatState, type AttackContext, type CombatEvent, type TargetPose } from '@shared/combat/CombatState';
import { PoseHistory } from '@shared/combat/lagcomp';
import { addItem } from '@shared/inventory';
import { chestWood } from '@shared/match/loot';
import { grantSupply, supplySpotFor } from '@shared/battle/supply';
import { ITEMS } from '@shared/items';
import { Buttons, hasButton, type PlayerInput } from '@shared/types';
import { worldColliders } from '@shared/world/colliders';
import { generateWorldLayout, isClearSpawn, spawnPoint, type WorldLayout } from '@shared/world/layout';
import { terrainHeight } from '@shared/world/terrain';

export const AVATAR_COLORS = 12;

export interface ServerPlayer {
  readonly id: string;
  readonly netId: number;
  name: string;
  color: number;
  readonly body: CharacterBody;
  /** Entradas válidas pendientes de simular (orden de secuencia). */
  readonly queue: PlayerInput[];
  /** Última secuencia aceptada en cola (para validar las siguientes). */
  lastQueuedSeq: number;
  /** Presupuesto de entradas por tick (anti "speed hack"). */
  credits: number;
  idleTicks: number;
  invalidInputs: number;
  droppedInputs: number;
  /** Hay estado nuevo que enviar al propietario. */
  correctionDirty: boolean;
  connected: boolean;
  /** Botón de interacción pulsado en la entrada anterior (detección de flanco). */
  interactHeld: boolean;
  /** Fase 17: recogida automática de munición y madera (ajuste del jugador). */
  autoPickup: boolean;
  /** Salto pulsado en la entrada anterior (abrir el paracaídas = flanco). */
  jumpHeld: boolean;
}

/** Entrada neutra que se simula mientras el jugador está eliminado (consume su secuencia). */
const deadInput = (input: PlayerInput): PlayerInput => ({ seq: input.seq, moveX: 0, moveZ: 0, buttons: 0, aimYaw: input.aimYaw });

export type QueueResult = 'queued' | 'invalid' | 'dropped' | 'unknown-player';

export class ServerWorld {
  readonly physics: PhysicsWorld;
  readonly layout: WorldLayout;
  readonly players = new Map<string, ServerPlayer>();
  /** Cofres, objetos e inventarios: SOLO el servidor los modifica. */
  readonly match: MatchState;
  readonly los: LineOfSight;
  /** Disparos, salud, curación y muertes: SOLO el servidor los decide. */
  readonly combat: CombatState;
  readonly building: BuildingWorld;
  readonly round: BattleRound;
  /** Fase 12: zombis (autoridad del servidor). */
  readonly zombies: ZombieDirector;
  resetRevision = 0;
  /** Poses recientes de todos para la compensación de latencia. */
  readonly history = new PoseHistory();
  tick = 0;
  private spawnCounter = 0;
  private readonly ctx: AttackContext;

  private constructor(physics: PhysicsWorld, layout: WorldLayout, matchSeed: number) {
    this.physics = physics;
    this.layout = layout;
    this.match = new MatchState(layout.chests, matchSeed);
    this.building = new BuildingWorld(physics, layout, () => [...this.players.values()].map(p => p.body.state.position));
    this.combat = new CombatState(this.match, matchSeed);
    this.los = (from, to) => physics.lineOfSight(from, to);
    this.ctx = {
      feet: { x: 0, y: 0, z: 0 },
      grounded: true,
      speed: 0,
      dt: SIMULATION.fixedDt,
      tick: 0,
      targets: (viewTick) => this.crouchAware(this.targetsAt(viewTick)),
      damageObstacle: (by, o, d, max, damage, axe) => this.building.damageRay(by, o, d, max, damage, axe),
      castStatic: (o, d, max) => physics.castStatic(o, d, max),
    };
    this.round = new BattleRound(this.combat, layout.terrain.size, matchSeed, {
      actors: () => [...this.players.values()].map(p => ({ id: p.id, name: p.name, feet: p.body.state.position, grounded: p.body.state.grounded, connected: p.connected })),
      reset: ids => this.resetRound(ids),
      spawn: (id, at) => { const p = this.players.get(id); if (p) this.place(p, at); },
      ground: (x, z) => this.physics.groundHeightAt(x, z, 120),
      supplySpot: supplySpotFor((x, z) => terrainHeight(x, z, layout.terrain), (x, z) => isClearSpawn(layout, x, z), (x, z) => physics.groundHeightAt(x, z, 120)),
    });
    this.building.state.onHarvest=(id,n)=>this.round.harvest(id,n);
    // Fase 16: cada cofre normal da además 10-20 de madera a quien lo abre.
    this.match.onChestOpened=(chest,by)=>{this.building.state.giveWood(by,chestWood(matchSeed,chest));};
    this.building.state.onBuild=id=>this.round.built(id);
    this.match.woodBank = this.building.state.woodBank();
    // Fase 17.1: ningún objeto aparece dentro de paredes, muebles o construcciones.
    this.match.placeItem = (d, o, sight) => physics.itemSpot(d, o, sight);
    this.match.canMerge=this.los;
    this.combat.onRespawn = id => this.round.respawn(id);
    this.zombies = new ZombieDirector({
      physics, layout, combat: this.combat, round: this.round,
      players: () => [...this.players.values()].filter(p => p.connected).map(p => ({ id: p.id, feet: p.body.state.position })),
      drop: (item, at) => this.match.dropLoot(item, at),
      giveWood: (id, n) => { this.building.state.giveWood(id, n); },
    }, matchSeed);
    this.zombies.onRemoved = id => this.history.forget(id);
  }

  /**
   * Fase 15: la caja de impacto de un jugador agachado baja `PLAYER.crouchDrop` (se aplica como
   * pies más bajos: cuerpo y cabeza a la vez). Usa el estado actual de agachado.
   */
  private *crouchAware(poses: Iterable<TargetPose>): Generator<TargetPose> {
    for (const t of poses) {
      const p = this.players.get(t.id);
      yield p?.body.crouched ? { id: t.id, feet: { x: t.feet.x, y: t.feet.y - PLAYER.crouchDrop, z: t.feet.z } } : t;
    }
  }

  /** Objetivos rebobinados al tick que veía el atacante (limitado a LAG_COMPENSATION). */
  targetsAt(viewTick: number | undefined): Iterable<TargetPose> {
    const ids = [...this.players.keys()].filter(id => !this.combat.isDead(id));
    for (const z of this.zombies.poses()) ids.push(z.id);
    return this.history.at(this.tick, viewTick, ids);
  }

  /** Eventos de combate pendientes. */
  drainCombatEvents(): CombatEvent[] {
    return this.combat.drain();
  }

  /**
   * @param matchSeed Semilla del botín de ESTA partida (aleatoria por sala;
   * fija en las pruebas para reproducirlas).
   */
  static async create(seed: number = WORLD.seed, matchSeed: number = randomSeed()): Promise<ServerWorld> {
    const R = await loadRapier();
    const layout = generateWorldLayout({ seed });
    const physics = new PhysicsWorld(R);
    physics.addTerrain(layout.terrain);
    worldColliders(layout, true).forEach((c) => physics.addStatic(c));
    physics.step();
    return new ServerWorld(physics, layout, matchSeed);
  }

  /** Eventos de partida pendientes (cofres, objetos, inventarios, avisos). */
  drainMatchEvents(): MatchEvent[] {
    return this.match.drain();
  }

  /** Pruebas de carga: un arma (según netId) con munición, ya en la mano. */
  giveBenchLoadout(id: string, netId: number): void {
    const kinds = ['rifle', 'smg', 'pistol', 'shotgun'] as const;
    const kind = kinds[netId % kinds.length]!;
    const ammo = ITEMS[kind].ammo!;
    let inv = this.match.inventory(id);
    if (!inv) return;
    inv = addItem(inv, { kind, qty: 1, rarity: 'rare' }).inventory;
    inv = addItem(inv, { kind: ammo, qty: ITEMS[ammo].stack }).inventory;
    this.match.setInventory(id, inv);
    this.match.selectSlot(id, 1);
  }

  /**
   * Fase 17: mover/soltar del inventario. Solo vivo y en tierra; la forma la valida
   * `parseInventoryOp` y cantidades y existencias `MatchState.applyOp` (sin duplicar nada).
   */
  inventoryOp(id: string, message: unknown): boolean {
    const p = this.players.get(id);
    const op = parseInventoryOp(message);
    if (!p || !op || !this.round.canFight(id) || this.combat.isDead(id)) return false;
    const before = this.match.inventory(id);
    const held = before?.slots[before.selected];
    if (!this.match.applyOp(id, op, p.body.state.position)) return false;
    const after = this.match.inventory(id);
    if (after?.slots[after.selected] !== held || after?.selected !== before?.selected) this.combat.equipmentChanged(id);
    return true;
  }

  setAutoPickup(id: string, on: unknown): void {
    const p = this.players.get(id);
    if (p && typeof on === 'boolean') p.autoPickup = on;
  }

  /** Selección de hueco del inventario (mensaje validado por la sala). */
  selectSlot(id: string, slot: unknown): boolean {
    return this.match.selectSlot(id, slot);
  }

  get seed(): number {
    return this.layout.seed;
  }

  private allocNetId(): number {
    const used = new Set([...this.players.values()].map((p) => p.netId));
    for (let i = 0; i < 256; i++) if (!used.has(i)) return i;
    throw new Error('Sin identificadores libres en la sala');
  }

  addPlayer(id: string, name: string): ServerPlayer {
    if (this.players.size >= NET.maxPlayersPerRoom) throw new Error('Sala llena (máximo 8 jugadores)');
    if (this.players.has(id)) throw new Error(`Jugador duplicado: ${id}`);
    const netId = this.allocNetId();
    const spawn = spawnPoint(this.layout, this.spawnCounter++);
    const y = terrainHeight(spawn.x, spawn.z, this.layout.terrain) + 0.05;
    const body = new CharacterBody(this.physics, id, name, { x: spawn.x, y, z: spawn.z });
    // Posa al personaje en el suelo antes de que nadie lo vea.
    for (let i = 0; i < 3; i++) body.stepIdle();
    const player: ServerPlayer = {
      id,
      netId,
      name,
      color: netId % AVATAR_COLORS,
      body,
      queue: [],
      lastQueuedSeq: 0,
      credits: 1,
      idleTicks: 0,
      invalidInputs: 0,
      droppedInputs: 0,
      correctionDirty: true,
      connected: true,
      interactHeld: false,
      autoPickup: true,
      jumpHeld: false,
    };
    this.players.set(id, player);
    this.match.addPlayer(id);
    this.building.state.addPlayer(id);
    this.combat.addFighter(id);
    this.round.joined(id);
    this.history.record(this.tick, id, body.state.position);
    return player;
  }

  removePlayer(id: string): ServerPlayer | undefined {
    const p = this.players.get(id);
    if (!p) return undefined;
    this.round.departed(id);
    this.match.removePlayer(id, p.body.state.position);
    this.combat.removeFighter(id);
    this.building.state.removePlayer(id);
    this.history.forget(id);
    p.body.dispose();
    this.players.delete(id);
    return p;
  }

  /** Valida y encola una entrada recibida por la red. */
  queueInput(id: string, raw: unknown): QueueResult {
    const p = this.players.get(id);
    if (!p) return 'unknown-player';
    const after = Math.max(p.lastQueuedSeq, p.body.state.lastProcessedSeq);
    if (!isValidPlayerInput(raw, after)) {
      p.invalidInputs++;
      return 'invalid';
    }
    if (p.queue.length >= NET.maxQueuedInputs) {
      p.droppedInputs++;
      return 'dropped';
    }
    // Copia campo a campo: no guardamos propiedades extra que mande el cliente.
    const { seq, moveX, moveZ, buttons, aimYaw, aimPitch, viewTick } = raw;
    const input: PlayerInput = { seq, moveX, moveZ, buttons, aimYaw };
    if (aimPitch !== undefined) input.aimPitch = aimPitch;
    if (viewTick !== undefined) input.viewTick = viewTick;
    p.queue.push(input);
    p.lastQueuedSeq = seq;
    return 'queued';
  }

  /** Avanza un tick de simulación autoritativa. */
  step(dt: number = SIMULATION.fixedDt): void {
    this.round.before(dt);
    for (const p of this.players.values()) {
      // Fase 12: en el avión el cuerpo va congelado (lo lleva la ronda); cayendo o con
      // paracaídas, el motor aéreo dentro del límite del descenso.
      const air = this.round.airMode(p.id);
      p.body.modifiers = { ...DEFAULT_MODIFIERS, frozen: !this.round.canAct(p.id) || air === 1,
        ...(air >= 2 ? { descent: this.round.airBound(p.id)!, air: air as 2 | 3, canJump: false } : this.combat.vitals(p.id)?.descending ? { descent: this.round.zone.current, canSprint: false, canJump: false } : {}) };
      p.credits = Math.min(p.credits + 1, NET.maxInputsPerTick);
      let processed = 0;
      while (p.credits > 0 && p.queue.length > 0) {
        const raw = p.queue.shift()!;
        // Eliminado: no se mueve ni actúa, pero su secuencia avanza.
        const dead = !this.round.canAct(p.id);
        const input = dead ? deadInput(raw) : raw;
        p.body.step(input, dt);
        // Saltar del avión (cualquier pulsación) o abrir el paracaídas (flanco).
        const jump = hasButton(input.buttons, Buttons.JUMP);
        if (!dead && air === 1 && jump) this.round.jump(p.id);
        else if (!dead && air === 2 && jump && !p.jumpHeld) this.round.openChute(p.id, p.body.state.position.y);
        p.jumpHeld = jump;
        // Interacción (abrir cofre / recoger): solo en el flanco de pulsación, en tierra y
        // con la posición AUTORITATIVA tras ese mismo paso.
        const interact = hasButton(input.buttons, Buttons.INTERACT);
        if (interact && !p.interactHeld && this.round.canFight(p.id)) {
          // Fase 16: primero una caja de suministros al alcance (la primera petición la abre).
          const supply = this.round.openSupply(p.id, p.body.state.position);
          if (supply) grantSupply(p.id, supply, (id, n) => { this.building.state.giveWood(id, n); }, (item, at, o) => this.match.dropLoot(item, at, o));
          else this.match.interact(p.id, p.body.state.position, this.los);
        }
        p.interactHeld = interact;
        // Combate con la misma posición autoritativa (y el tick visto, rebobinado).
        if (!dead) this.combat.step(p.id, raw, this.attackContext(p, dt));
        p.credits--;
        processed++;
      }
      if (processed > 0) {
        p.idleTicks = 0;
        p.correctionDirty = true;
      } else if (++p.idleTicks >= NET.idleAfterTicks) {
        // Sin entradas (lag fuerte, pestaña en segundo plano, desconexión):
        // la gravedad sigue actuando, sin consumir secuencia.
        p.body.stepIdle(dt);
        this.combat.idle(p.id, dt);
        p.credits = 0; // Este tick ya avanzó la simulación: no se puede gastar dos veces.
        p.correctionDirty = true;
      }
      if (p.body.state.position.y < -20 && !this.combat.isDead(p.id)) this.combat.environmentalDamage(p.id, 100, p.body.state.position, this.tick, 'fall');
    }
    // Fase 17: recogida automática (cada 3 ticks, posición autoritativa y línea de visión).
    // Fase 17.1: objetos que queden atrapados (p. ej. bajo una construcción nueva) se recolocan.
    this.match.repairStep(dt,(q) => !this.physics.isFree({ x: q.x, y: q.y + 0.32, z: q.z }, 0.18));
    if (this.tick % 3 === 0) for (const p of this.players.values())
      if (p.autoPickup && p.connected && this.round.canFight(p.id) && !this.combat.isDead(p.id)) this.match.autoCollect(p.id, p.body.state.position, this.los);
    this.zombies.step(dt, this.tick);
    this.physics.step();
    this.round.after(dt, this.tick);
    this.tick++;
    for (const p of this.players.values()) this.history.record(this.tick, p.id, p.body.state.position);
    for (const z of this.zombies.poses()) this.history.record(this.tick, z.id, z.feet);
  }

  canAct(id: string): boolean { return this.round.canAct(id); }
  /** Construir: solo en tierra (no en el avión, cayendo ni con paracaídas). */
  canBuild(id: string): boolean { return this.round.canFight(id); }
  private resetRound(ids: readonly string[]): void {
    this.zombies.reset(); this.match.reset(ids); this.building.reset(); this.combat.reset(ids);
    for (const p of this.players.values()) {
      if (!ids.includes(p.id)) { this.match.addPlayer(p.id); this.combat.addFighter(p.id); this.combat.exclude(p.id); }
      this.building.state.addPlayer(p.id);
      p.queue.length = 0; p.credits = 0; p.interactHeld = false; p.jumpHeld = false;
      p.body.modifiers = { ...DEFAULT_MODIFIERS };
      this.respawnAt(p, p.netId); this.history.forget(p.id);
    }
    this.resetRevision++;
  }
  /** Teletransporte autoritativo pedido por la ronda (avión o punto de salto). */
  private place(p: ServerPlayer, at: { x: number; y: number; z: number }): void {
    p.body.teleport(at); p.correctionDirty = true;
    this.history.forget(p.id); this.history.record(this.tick, p.id, p.body.state.position);
  }

  private respawnAt(p: ServerPlayer, index: number): void {
    const s = spawnPoint(this.layout, index);
    p.body.teleport({ x: s.x, y: terrainHeight(s.x, s.z, this.layout.terrain) + 0.1, z: s.z });
    p.correctionDirty = true;
  }

  private attackContext(p: ServerPlayer, dt: number): AttackContext {
    const c = this.ctx;
    const st = p.body.state;
    c.feet = st.position;
    c.grounded = st.grounded;
    c.speed = Math.hypot(st.velocity.x, st.velocity.z);
    c.dt = dt;
    c.tick = this.tick;
    return c;
  }

  /** Snapshot público de todos los jugadores (se difunde a la sala). */
  snapshot(): SnapshotMessage {
    const p: number[] = [];
    for (const pl of this.players.values()) packPlayer(p, pl.netId, pl.body.state, this.combat.gear(pl.id));
    if (!this.zombies.zombies.size) return { tick: this.tick, p };
    const z: number[] = [];
    this.zombies.pack(z);
    return { tick: this.tick, p, z };
  }

  /** Estado privado para el propietario si cambió desde el último envío. */
  takeCorrection(id: string): CharacterSnapshot | null {
    const p = this.players.get(id);
    if (!p || !p.correctionDirty) return null;
    p.correctionDirty = false;
    return p.body.snapshot();
  }

  rosterEntry(p: ServerPlayer): RosterEntry {
    return { id: p.id, netId: p.netId, name: p.name, color: p.color };
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => this.rosterEntry(p));
  }

  dispose(): void {
    this.zombies.reset();
    for (const p of this.players.values()) p.body.dispose();
    this.players.clear();
    this.building.dispose();
    this.physics.dispose();
  }
}

function randomSeed(): number {
  const c = globalThis.crypto;
  return c?.getRandomValues ? c.getRandomValues(new Uint32Array(1))[0]! : Math.floor(Math.random() * 0xffffffff);
}
