import { ITEMS } from '@shared/items';
import { describe, expect, it } from 'vitest';
import { CharacterBody } from '@/physics/CharacterBody';
import { loadRapier, PhysicsWorld } from '@/physics/PhysicsWorld';
import { Buttons, emptyInput, type PlayerInput } from '@shared/types';
import { SLIDE } from '@shared/constants';

const ROT = { x: 0, y: 0, z: 0, w: 1 };
async function arena(extra: (ph: PhysicsWorld) => void = () => {}) {
  const ph = new PhysicsWorld(await loadRapier());
  ph.addStatic({ kind: 'box', center: { x: 0, y: -0.5, z: 0 }, halfExtents: { x: 30, y: 0.5, z: 30 }, rotation: ROT, layer: 'world' });
  extra(ph);
  ph.step();
  const b = new CharacterBody(ph, 'c', 'C', { x: 0, y: 0.1, z: 0 });
  let seq = 0;
  const run = (input: Partial<PlayerInput>, n: number) => { for (let i = 0; i < n; i++) { b.step({ ...emptyInput(++seq), ...input }); ph.step(); } return b.state; };
  run({}, 15);
  return { ph, b, run };
}
const RUN = Buttons.SPRINT;

describe('fase 17: deslizamiento', () => {
  it('correr + agacharse: impulso, decae, ~1 s, se levanta corriendo y tiene recuperación', async () => {
    const { ph, b, run } = await arena();
    run({ moveZ: 1, buttons: RUN }, 20);
    let s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 1);
    expect(s.locomotion).toBe('slide');
    expect(b.crouched).toBe(true);
    const v0 = Math.hypot(s.velocity.x, s.velocity.z);
    expect(v0).toBeGreaterThan(9);
    s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 18);
    expect(s.locomotion).toBe('slide');
    expect(Math.hypot(s.velocity.x, s.velocity.z)).toBeLessThan(v0);
    s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 16); // ~1,1 s en total
    expect(s.locomotion).toBe('run'); // vuelve a correr aunque CROUCH siga pulsado (bloqueado hasta soltarlo)
    expect(b.crouched).toBe(false);
    // Soltar y volver a pulsar enseguida: recuperación, no hay deslizamiento nuevo.
    run({ moveZ: 1, buttons: RUN }, 1);
    s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 1);
    expect(s.locomotion).not.toBe('slide');
    run({ moveZ: 1, buttons: RUN }, Math.ceil(SLIDE.cooldown * 30) + 10);
    s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 1);
    expect(s.locomotion).toBe('slide');
    ph.dispose();
  });

  it('caminando no desliza; contra una pared se detiene sin atravesarla', async () => {
    const { ph, run } = await arena((p) => p.addStatic({ kind: 'box', center: { x: 0, y: 1.5, z: 6 }, halfExtents: { x: 4, y: 1.5, z: 0.2 }, rotation: ROT, layer: 'structure' }));
    run({ moveZ: 0.5 }, 10);
    expect(run({ moveZ: 0.5, buttons: Buttons.CROUCH }, 1).locomotion).toBe('crouch');
    run({ moveZ: 1, buttons: RUN }, 8);
    let s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 1);
    expect(s.locomotion).toBe('slide');
    s = run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 30);
    expect(s.position.z).toBeLessThan(5.8 - 0.3);
    expect(s.locomotion).not.toBe('slide');
    ph.dispose();
  });

  it('control ligero de dirección', async () => {
    const { ph, run } = await arena();
    run({ moveZ: 1, buttons: RUN }, 20);
    run({ moveZ: 1, buttons: RUN | Buttons.CROUCH }, 1);
    const s = run({ moveX: 1, moveZ: 0, buttons: RUN | Buttons.CROUCH }, 15);
    const ang = Math.atan2(s.velocity.x, s.velocity.z);
    expect(ang).toBeGreaterThan(0.3);
    expect(ang).toBeLessThan(1.0); // no gira en seco hacia la derecha (π/2)
    ph.dispose();
  });
});

describe('fase 17: superar obstáculos', () => {
  const wall = (h: number, depth = 0.3) => (p: PhysicsWorld) => p.addStatic({ kind: 'box', center: { x: 0, y: h / 2, z: 2 }, halfExtents: { x: 3, y: h / 2, z: depth / 2 }, rotation: ROT, layer: 'structure' });

  it('muro de 0,9 m: salto frente a él = lo supera y aterriza detrás', async () => {
    const { ph, run } = await arena(wall(0.9));
    run({ moveZ: 1 }, 14); // se acerca hasta tocarlo
    let s = run({ moveZ: 1, buttons: Buttons.JUMP }, 1);
    expect(s.locomotion).toBe('vault');
    s = run({ moveZ: 1 }, 30);
    expect(s.position.z).toBeGreaterThan(2.4);
    expect(s.position.y).toBeLessThan(0.2);
    ph.dispose();
  });

  it('muro de 1,2 m: no hay superación; muro de 2,2 m: no se pasa', async () => {
    const low = await arena(wall(1.2));
    low.run({ moveZ: 1 }, 14);
    expect(low.run({ moveZ: 1, buttons: Buttons.JUMP }, 1).locomotion).not.toBe('vault');
    low.ph.dispose();
    const { ph, run } = await arena(wall(2.2));
    run({ moveZ: 1 }, 14);
    let s = run({ moveZ: 1, buttons: Buttons.JUMP }, 1);
    expect(s.locomotion).not.toBe('vault');
    s = run({ moveZ: 1 }, 40);
    expect(s.position.z).toBeLessThan(1.8);
    ph.dispose();
  });

  it('sin hueco encima (techo bajo sobre el muro) no hay superación', async () => {
    const { ph, run } = await arena((p) => { wall(0.9)(p); p.addStatic({ kind: 'box', center: { x: 0, y: 2.1, z: 2.5 }, halfExtents: { x: 3, y: 0.3, z: 1.5 }, rotation: ROT, layer: 'structure' }); });
    run({ moveZ: 1 }, 14);
    const s = run({ moveZ: 1, buttons: Buttons.JUMP }, 1);
    expect(s.locomotion).not.toBe('vault');
    ph.dispose();
  });

  it('obstáculo ancho bajo (mesa de 0,8 m): se sube encima', async () => {
    const { ph, run } = await arena(wall(0.8, 4));
    run({ moveZ: 1 }, 4);
    run({ moveZ: 1 }, 1);
    let s = run({ moveZ: 1 }, 6);
    s = run({ moveZ: 1, buttons: Buttons.JUMP }, 1);
    expect(s.locomotion).toBe('vault');
    s = run({}, 25);
    expect(s.position.y).toBeGreaterThan(0.7);
    ph.dispose();
  });
});

import { MatchState, parseInventoryOp } from '@shared/match/MatchState';
import { BuildingState } from '@shared/building/BuildingState';
import { addItem } from '@shared/inventory';

describe('fase 17: inventario y recogida automática', () => {
  const setup = () => {
    const m = new MatchState([], 7);
    const b = new BuildingState(1, 120, { ground: () => 0, clear: () => true, changed: () => undefined });
    m.woodBank = b.woodBank();
    for (const id of ['a', 'b']) { m.addPlayer(id); b.addPlayer(id); }
    let inv = m.inventory('a')!;
    inv = addItem(inv, { kind: 'rifle', qty: 1, rarity: 'rare', mag: 10 }).inventory;
    inv = addItem(inv, { kind: 'medkit', qty: 2 }).inventory;
    inv = addItem(inv, { kind: 'ammo_medium', qty: 60 }).inventory;
    m.setInventory('a', { ...inv, selected: 1 });
    b.giveWood('a', 40);
    m.drain();
    return { m, b };
  };
  const feet = { x: 0, y: 0, z: 0 };
  const woodTotal = (m: MatchState, b: BuildingState) => [...m.pickups.values()].filter((p) => p.item.kind === 'wood').reduce((n, p) => n + p.item.qty, 0) + (b.wood.get('a') ?? 0) + (b.wood.get('b') ?? 0);

  it('valida la forma de los mensajes (hacha, rangos, tipos)', () => {
    expect(parseInventoryOp({ op: 'move', from: 0, to: 2 })).toBeNull();
    expect(parseInventoryOp({ op: 'move', from: 1, to: 1 })).toBeNull();
    expect(parseInventoryOp({ op: 'drop', slot: 0 })).toBeNull();
    expect(parseInventoryOp({ op: 'dropAmmo', kind: 'rifle', qty: 5 })).toBeNull();
    expect(parseInventoryOp({ op: 'dropWood', qty: 1.5 })).toBeNull();
    expect(parseInventoryOp({ op: 'dropAmmo', kind: 'ammo_light', qty: 5 })).toEqual({ op: 'dropAmmo', kind: 'ammo_light', qty: 5 });
  });

  it('mover intercambia y la selección sigue al objeto; soltar conserva los totales', () => {
    const { m } = setup();
    const before = m.totals();
    expect(m.applyOp('a', { op: 'move', from: 1, to: 4 }, feet)).toBe(true);
    let inv = m.inventory('a')!;
    expect(inv.slots[4]?.kind).toBe('rifle');
    expect(inv.selected).toBe(4);
    expect(m.applyOp('a', { op: 'drop', slot: 4 }, feet)).toBe(true);
    expect(m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_medium', qty: 999 }, feet)).toBe(true); // se limita a lo que hay
    inv = m.inventory('a')!;
    expect(inv.slots[4]).toBeNull();
    expect(inv.selected).toBe(0);
    expect(inv.ammo.ammo_medium).toBe(0);
    expect(m.totals()).toEqual(before);
    const rifle = [...m.pickups.values()].find((p) => p.item.kind === 'rifle')!;
    expect(rifle.item).toMatchObject({ rarity: 'rare', mag: 10 }); // conserva rareza y cargador
    expect(m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_medium', qty: 1 }, feet)).toBe(false);
  });

  it('madera: soltar la mitad y recogerla no la duplica; otro jugador puede recogerla', () => {
    const { m, b } = setup();
    const total = woodTotal(m, b);
    expect(m.applyOp('a', { op: 'dropWood', qty: 20 }, feet)).toBe(true);
    expect(b.wood.get('a')).toBe(20);
    expect(woodTotal(m, b)).toBe(total);
    expect(m.applyOp('a', { op: 'dropWood', qty: 500 }, feet)).toBe(true); // solo lo que tiene
    expect(b.wood.get('a')).toBe(0);
    expect(m.autoCollect('b', feet)).toBeGreaterThan(0);
    expect(b.wood.get('b')).toBe(40);
    expect(woodTotal(m, b)).toBe(total);
  });

  it('recogida automática: munición y madera sí, armas no; respeta el tope y la visión', () => {
    const { m } = setup();
    m.applyOp('a', { op: 'drop', slot: 1 }, feet);
    m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_medium', qty: 30 }, feet);
    const before = m.totals();
    expect(m.autoCollect('b', feet, () => false)).toBe(0); // a través de una pared: nada
    expect(m.autoCollect('b', { x: 5, y: 0, z: 0 })).toBe(0); // lejos: nada
    expect(m.autoCollect('b', feet)).toBe(1);
    expect(m.inventory('b')!.ammo.ammo_medium).toBe(30);
    expect(m.inventory('b')!.slots.some((s) => s?.kind === 'rifle')).toBe(false);
    expect([...m.pickups.values()].some((p) => p.item.kind === 'rifle')).toBe(true);
    expect(m.totals()).toEqual(before);
    // Con la bolsa llena no recoge (no se pierde nada).
    m.setInventory('b', { ...m.inventory('b')!, ammo: { ...m.inventory('b')!.ammo, ammo_medium: ITEMS.ammo_medium.stack } });
    m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_medium', qty: 30 }, feet);
    expect(m.autoCollect('b', feet)).toBe(0);
  });

  it('dos jugadores junto al mismo objeto: solo uno lo recoge', () => {
    const { m } = setup();
    m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_medium', qty: 30 }, feet);
    expect(m.autoCollect('a', feet)).toBe(0); // quien lo suelta no lo recoge solo al instante
    expect(m.autoCollect('a', { x: 4, y: 0, z: 0 })).toBe(0); // se aleja…
    const got = m.autoCollect('b', feet) + m.autoCollect('a', feet); // …y vuelve a la vez que b
    expect(got).toBe(1);
    expect(m.inventory('a')!.ammo.ammo_medium + m.inventory('b')!.ammo.ammo_medium).toBe(60);
  });
});

import { damageScreenAngle, DAMAGE_DIR } from '@/game/combat/damageDirection';
import { aimAssistFactor } from '@/game/combat/aimAssist';
import { reloadPose, reloadSeconds } from '@/game/combat/reloadPose';
import { frameStats } from '@/engine/Engine';
import { landingProfile } from '@/game/entities/PlayerAvatar';
import { parseSettings } from '@/game/settings';

describe('fase 17: indicador, asistencia, recarga y diagnóstico (partes puras)', () => {
  it('indicador de daño: relativo a la cámara y en sectores de 30° (no revela la posición exacta)', () => {
    // Cámara mirando a −Z: un atacante delante = 0; a la derecha (+X) = +90°; detrás = 180°.
    expect(damageScreenAngle(0, 0, 0, -10, 0, -1)).toBeCloseTo(0);
    expect(damageScreenAngle(0, 0, 10, 0, 0, -1)).toBeCloseTo(Math.PI / 2);
    expect(Math.abs(damageScreenAngle(0, 0, 0, 10, 0, -1)!)).toBeCloseTo(Math.PI);
    // Girar la cámara 90° a la derecha (mira a +X): el mismo atacante queda arriba.
    expect(damageScreenAngle(0, 0, 10, 0, 1, 0)).toBeCloseTo(0);
    const a = damageScreenAngle(0, 0, 3, -10, 0, -1)!;
    expect(Math.abs(a / DAMAGE_DIR.sector - Math.round(a / DAMAGE_DIR.sector))).toBeLessThan(1e-9);
    expect(DAMAGE_DIR.max).toBeLessThanOrEqual(4);
  });

  it('asistencia: solo frena (nunca mueve), proporcional a la intensidad y 0 = desactivada', () => {
    expect(aimAssistFactor(0, 0, 50)).toBe(1);
    expect(aimAssistFactor(1, null, 50)).toBe(1);
    expect(aimAssistFactor(1, 60, 50)).toBe(1);
    expect(aimAssistFactor(1, 0, 50)).toBeCloseTo(0.5);
    expect(aimAssistFactor(0.5, 0, 50)).toBeCloseTo(0.75);
    expect(aimAssistFactor(1, 25, 50)).toBeGreaterThan(aimAssistFactor(1, 10, 50));
    expect(parseSettings({ aimAssist: -3 }).aimAssist).toBe(0);
  });

  it('recarga: dura lo mismo que la real, cargador fuera y dentro, escopeta sin cargador', () => {
    expect(reloadSeconds('rifle')).toBeCloseTo(2.3);
    expect(reloadSeconds('rifle', 'epic')).toBeCloseTo(2.3 * 0.86);
    const mid = reloadPose('rifle', 0.3);
    expect(mid.mag).toBeGreaterThan(0.9);
    expect(reloadPose('rifle', 0.95).mag).toBe(0);
    expect(reloadPose('rifle', 0).tilt).toBe(0);
    expect(reloadPose('rifle', 1).tilt).toBe(0);
    expect(reloadPose('sniper', 0.83).bolt).toBeGreaterThan(0.8);
    for (let t = 0; t <= 1; t += 0.05) expect(reloadPose('shotgun', t).mag).toBe(0);
    expect(Math.max(...[0.1, 0.2, 0.3, 0.4, 0.5].map((t) => reloadPose('shotgun', t).hand))).toBeGreaterThan(0.8);
  });

  it('aterrizaje: paracaídas suave, salto algo más marcado, nunca exagerado', () => {
    expect(landingProfile(1)).toBeNull();
    const chute = landingProfile(4)!, jump = landingProfile(10)!, big = landingProfile(40)!;
    expect(chute.drop).toBeLessThan(jump.drop);
    expect(big.drop).toBeLessThanOrEqual(0.2);
  });

  it('FPS medio y 1 % low', () => {
    const t = new Float32Array(200).fill(1 / 60);
    t[0] = 1 / 20; t[1] = 1 / 20;
    const s = frameStats(t, 200);
    expect(s.avgFps).toBeGreaterThan(55);
    expect(s.low1Fps).toBeCloseTo(20, 0);
    expect(frameStats(t, 0)).toEqual({ avgFps: 0, low1Fps: 0 });
  });
});

import { impactMaterial } from '@/game/combat/impactMaterial';
import { generateWorldLayout } from '@shared/world/layout';
import { terrainHeight } from '@shared/world/terrain';
describe('fase 17: material del impacto', () => {
  it('árbol = madera, roca = piedra, suelo = tierra, construcción = madera', () => {
    const l = generateWorldLayout();
    const t = l.trees[0]!, r = l.rocks[0]!;
    expect(impactMaterial({ x: t.x + 0.2, y: t.y + 1, z: t.z }, l)).toBe('wood');
    expect(impactMaterial({ x: r.x, y: r.y + 0.5, z: r.z }, l)).toBe('stone');
    const g = { x: -55, z: -55 };
    const free = !l.trees.some((q) => Math.hypot(q.x - g.x, q.z - g.z) < 2) && !l.rocks.some((q) => Math.hypot(q.x - g.x, q.z - g.z) < 3);
    if (free) expect(impactMaterial({ x: g.x, y: terrainHeight(g.x, g.z, l.terrain), z: g.z }, l)).toBe('dirt');
    expect(impactMaterial({ x: 10, y: 1, z: 10 }, l, [{ x: 10, y: 0, z: 10 }])).toBe('wood');
  });
});

import { ServerWorld } from '../server/ServerWorld';
import { BattleRound } from '@shared/battle/BattleRound';
describe('fase 17: servidor autoritativo', () => {
  it('inventario por mensaje validado, recogida automática por tick y deslizamiento con secuencia', async () => {
    const prev = BattleRound.defaultTransport;
    BattleRound.defaultTransport = false;
    const w = await ServerWorld.create(undefined, 3);
    try {
      const a = w.addPlayer('a', 'A'); const bb = w.addPlayer('b', 'B'); w.round.start();
      for (let t = 0; t < 60; t++) w.step();
      w.match.setInventory('a', { ...w.match.inventory('a')!, ammo: { ammo_light: 50, ammo_medium: 0, ammo_shells: 0 } });
      const before = w.match.totals();
      expect(w.inventoryOp('a', { op: 'dropAmmo', kind: 'ammo_light', qty: 20, extra: 1 })).toBe(true);
      expect(w.inventoryOp('a', { op: 'drop', slot: 0 })).toBe(false); // el hacha nunca
      expect(w.inventoryOp('a', 'basura')).toBe(false);
      expect(w.match.inventory('a')!.ammo.ammo_light).toBe(30);
      // b llega junto al objeto: se lo lleva solo (a, que lo soltó, no lo recoge al instante).
      bb.body.teleport({ ...a.body.state.position });
      for (let t = 0; t < 6; t++) w.step();
      expect(w.match.inventory('b')!.ammo.ammo_light).toBe(20);
      expect(w.match.totals()).toEqual(before);
      w.setAutoPickup('b', false);
      w.inventoryOp('a', { op: 'dropAmmo', kind: 'ammo_light', qty: 10 });
      for (let t = 0; t < 6; t++) w.step();
      expect(w.match.inventory('b')!.ammo.ammo_light).toBe(20);
      // Deslizamiento autoritativo: correr y pulsar agacharse.
      let seq = a.body.state.lastProcessedSeq;
      // Dirección despejada (la aparición puede estar junto a una casa).
      let dir = { moveX: 1, moveZ: 0 };
      for (const d of [{ moveX: 1, moveZ: 0 }, { moveX: -1, moveZ: 0 }, { moveX: 0, moveZ: 1 }, { moveX: 0, moveZ: -1 }]) {
        dir = d;
        for (let t = 0; t < 20; t++) { w.queueInput('a', { ...emptyInput(++seq), ...d, buttons: Buttons.SPRINT }); w.step(); }
        if (Math.hypot(a.body.state.velocity.x, a.body.state.velocity.z) > 7) break;
      }
      w.queueInput('a', { ...emptyInput(++seq), ...dir, buttons: Buttons.SPRINT | Buttons.CROUCH }); w.step();
      expect(a.body.state.locomotion).toBe('slide');
    } finally { w.dispose(); BattleRound.defaultTransport = prev; }
  });
});

describe('fase 17.1: recogida automática de botiquines', () => {
  it('apila o usa un hueco libre; nunca reemplaza ni consume; con todo lleno no recoge', () => {
    const m = new MatchState([], 7);
    m.addPlayer('a'); m.addPlayer('b');
    let inv = m.inventory('a')!;
    inv = addItem(inv, { kind: 'medkit', qty: 3 }).inventory;
    m.setInventory('a', { ...inv, selected: 1 });
    m.applyOp('a', { op: 'drop', slot: 1 }, { x: 0, y: 0, z: 0 });
    // b tiene botiquines (2) y armas en los demás huecos: apila 1 y el resto va a… ningún hueco libre.
    let b = m.inventory('b')!;
    b = addItem(b, { kind: 'medkit', qty: 2 }).inventory;
    for (const k of ['pistol', 'rifle', 'smg'] as const) b = addItem(b, { kind: k, qty: 1 }).inventory;
    m.setInventory('b', { ...b, selected: 2 });
    const before = m.totals();
    expect(m.autoCollect('b', { x: 0, y: 0, z: 0 })).toBe(1);
    const after = m.inventory('b')!;
    expect(after.slots.filter((s) => s?.kind === 'medkit').reduce((n, s) => n + s!.qty, 0)).toBe(3);
    expect(after.slots.map((s) => s?.kind)).toEqual(['axe', 'medkit', 'pistol', 'rifle', 'smg']); // nada reemplazado
    expect([...m.pickups.values()][0]!.item).toEqual({ kind: 'medkit', qty: 2 });
    expect(m.totals()).toEqual(before);
    expect(m.autoCollect('b', { x: 0, y: 0, z: 0 })).toBe(0); // ya no cabe
  });
});
