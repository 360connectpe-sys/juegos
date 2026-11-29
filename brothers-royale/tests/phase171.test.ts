import { describe, expect, it } from 'vitest';
import { loadRapier, PhysicsWorld } from '@/physics/PhysicsWorld';
import { MatchState } from '@shared/match/MatchState';

const ROT = { x: 0, y: 0, z: 0, w: 1 };
async function room() {
  const ph = new PhysicsWorld(await loadRapier());
  ph.addStatic({ kind: 'box', center: { x: 0, y: -0.5, z: 0 }, halfExtents: { x: 20, y: 0.5, z: 20 }, rotation: ROT, layer: 'world' });
  // Pared en x = 1 (de 0,8 a 1,2) y un mueble bajo en (−1, 0, 0).
  ph.addStatic({ kind: 'box', center: { x: 1, y: 1.5, z: 0 }, halfExtents: { x: 0.2, y: 1.5, z: 5 }, rotation: ROT, layer: 'structure' });
  ph.addStatic({ kind: 'box', center: { x: -1, y: 0.4, z: 0 }, halfExtents: { x: 0.4, y: 0.4, z: 0.4 }, rotation: ROT, layer: 'structure' });
  ph.step();
  return ph;
}

describe('fase 17.1 A2: objetos nunca dentro de paredes ni al otro lado', () => {
  it('itemSpot: dentro de la pared, dentro de un mueble o detrás de la pared → sitio libre y visible', async () => {
    const ph = await room();
    const origin = { x: 0, y: 0, z: 0 };
    for (const desired of [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, { x: 1.8, y: 0, z: 0 }]) {
      const q = ph.itemSpot(desired, origin)!;
      expect(ph.isFree({ x: q.x, y: q.y + 0.32, z: q.z }, 0.22)).toBe(true);
      expect(q.x).toBeLessThan(0.8); // del lado del origen
      expect(Math.abs(q.y)).toBeLessThan(0.05);
      expect(ph.lineOfSight({ x: 0, y: 0.6, z: 0 }, { x: q.x, y: q.y + 0.3, z: q.z })).toBe(true);
    }
    const free = ph.itemSpot({ x: 0.3, y: 0, z: 1 }, origin);
    expect(free).toEqual({ x: 0.3, y: expect.closeTo(0, 2), z: 1 }); // si ya vale, no se mueve
    ph.dispose();
  });

  it('MatchState: soltar contra una pared coloca el objeto accesible; agrupa munición cercana sin perder unidades; recupera atrapados', async () => {
    const ph = await room();
    const m = new MatchState([], 3);
    m.placeItem = (d, o, s) => ph.itemSpot(d, o, s);
    m.addPlayer('a');
    m.setInventory('a', { ...m.inventory('a')!, ammo: { ammo_light: 60, ammo_medium: 0, ammo_shells: 0 } });
    const feet = { x: 0.55, y: 0, z: 0 }; // pegado a la pared
    const before = m.totals();
    m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_light', qty: 20 }, feet);
    m.applyOp('a', { op: 'dropAmmo', kind: 'ammo_light', qty: 20 }, feet);
    expect(m.totals()).toEqual(before);
    expect(m.pickups.size).toBe(1); // agrupadas
    const p = [...m.pickups.values()][0]!;
    expect(p.item.qty).toBe(40);
    expect(p.x).toBeLessThan(0.8);
    // Atrapado (p. ej. una construcción encima): se recoloca a un sitio libre.
    p.x = 1; p.z = 0;
    expect(m.relocateStuck((q) => !ph.isFree({ x: q.x, y: q.y + 0.32, z: q.z }, 0.18))).toBe(1);
    expect(ph.isFree({ x: p.x, y: p.y + 0.32, z: p.z }, 0.18)).toBe(true);
    ph.dispose();
  });
});

import { CombatState, type AttackContext, type CombatEvent } from '@shared/combat/CombatState';
import { addItem, magOf } from '@shared/inventory';
import { Buttons } from '@shared/types';
import { HEADSHOT_MULTIPLIER, MAX_HEADSHOT_DAMAGE, WEAPON_STATS } from '@shared/combat/weapons';
import { verticalFov } from '@/game/camera/CameraController';

function gun(kind: 'rifle' | 'pistol' | 'sniper', mag?: number, reserve = 30) {
  const match = new MatchState([], 7); match.addPlayer('a'); match.addPlayer('b');
  let inv = addItem(match.inventory('a')!, { kind, qty: 1, ...(mag !== undefined ? { mag } : {}) }).inventory;
  inv = addItem(inv, { kind: kind === 'pistol' ? 'ammo_light' : 'ammo_medium', qty: reserve }).inventory;
  if (reserve === 0) inv.ammo.ammo_medium = inv.ammo.ammo_light = 0;
  inv.selected = 1; match.setInventory('a', inv);
  const combat = new CombatState(match, 7); combat.addFighter('a'); combat.addFighter('b');
  let seq = 0;
  const ctx = (): AttackContext => ({ feet: { x: 0, y: 0, z: 0 }, grounded: true, speed: 0, dt: 1.5, tick: seq, targets: () => [{ id: 'b', feet: { x: 0, y: 0, z: 10 } }], castStatic: () => null });
  const shoot = (pitch: number) => { combat.step('a', { seq: ++seq, moveX: 0, moveZ: 0, aimYaw: 0, aimPitch: pitch, buttons: Buttons.FIRE | Buttons.AIM }, ctx()); return combat.drain() as CombatEvent[]; };
  return { match, combat, shoot };
}

describe('fase 17.1 B: cabeza ×1,2, recarga automática y FOV', () => {
  it('cabeza ×1,2 en todas las armas (nunca doble impacto); cuerpo sin cambios', () => {
    for (const kind of ['rifle', 'pistol', 'sniper'] as const) {
      const body = gun(kind).shoot(Math.atan2(-0.5, 10)).filter((e) => e.type === 'damage');
      const head = gun(kind).shoot(Math.atan2(0.25, 10)).filter((e) => e.type === 'damage');
      expect(body).toHaveLength(1); expect(head).toHaveLength(1);
      const b = body[0] as Extract<CombatEvent, { type: 'damage' }>, h = head[0] as Extract<CombatEvent, { type: 'damage' }>;
      expect(b.head).toBeUndefined(); expect(h.head).toBe(true);
      expect(h.amount).toBeCloseTo(Math.min(MAX_HEADSHOT_DAMAGE, b.amount * HEADSHOT_MULTIPLIER), 1);
    }
    expect(MAX_HEADSHOT_DAMAGE).toBe(78);
    expect(WEAPON_STATS.sniper.damage).toBe(65);
  });

  it('cargador a 0 con reserva → recarga sola; sin reserva → aviso; lleno → nada', () => {
    const a = gun('rifle', 1, 30);
    a.shoot(Math.atan2(-0.5, 10));
    expect(a.combat.vitals('a')!.reload).toBeGreaterThan(0);
    const b = gun('rifle', 1, 0);
    const ev = b.shoot(Math.atan2(-0.5, 10));
    expect(ev.some((e) => e.type === 'empty')).toBe(true);
    expect(b.combat.vitals('a')!.reload).toBe(0);
    const c = gun('rifle', undefined, 30);
    c.shoot(Math.atan2(-0.5, 10));
    expect(c.combat.vitals('a')!.reload).toBe(0);
    expect(magOf(c.match.inventory('a')!.slots[1]!)).toBe(WEAPON_STATS.rifle.magazine - 1);
  });

  it('FOV horizontal → vertical según el aspecto', () => {
    expect(verticalFov(90, 1)).toBeCloseTo(90);
    expect(verticalFov(90, 16 / 9)).toBeCloseTo(58.7, 0);
    expect(verticalFov(100, 2.16)).toBeLessThan(verticalFov(100, 16 / 9));
  });
});

import { CharacterBody } from '@/physics/CharacterBody';
import { emptyInput, type PlayerInput } from '@shared/types';
describe('fase 17.1 C: agachado inteligente', () => {
  async function arena(beam = false) {
    const ph = new PhysicsWorld(await loadRapier());
    ph.addStatic({ kind: 'box', center: { x: 0, y: -0.5, z: 0 }, halfExtents: { x: 30, y: 0.5, z: 30 }, rotation: ROT, layer: 'world' });
    if (beam) ph.addStatic({ kind: 'box', center: { x: 0, y: 1.95, z: 0 }, halfExtents: { x: 30, y: 0.5, z: 30 }, rotation: ROT, layer: 'structure' });
    ph.step();
    const b = new CharacterBody(ph, 'c', 'C', { x: 0, y: 0.1, z: 0 });
    let seq = 0;
    const run = (i: Partial<PlayerInput>, n: number) => { for (let k = 0; k < n; k++) { b.step({ ...emptyInput(++seq), ...i }); ph.step(); } return b.state; };
    run({}, 15);
    return { ph, b, run };
  }
  it('agachado + correr (moviéndose) → se levanta y corre; con CROUCH aún pulsado no vuelve a agacharse', async () => {
    const { ph, b, run } = await arena();
    run({ buttons: Buttons.CROUCH }, 10);
    expect(b.crouched).toBe(true);
    let s = run({ moveZ: 1, buttons: Buttons.CROUCH | Buttons.SPRINT }, 20);
    expect(b.crouched).toBe(false);
    expect(s.locomotion).toBe('run');
    s = run({ moveZ: 1 }, 3); run({ moveZ: 1, buttons: Buttons.CROUCH }, 3);
    expect(b.crouched).toBe(true); // soltar y volver a pulsar sí agacha
    ph.dispose();
  });
  it('agachado + saltar → salta en el mismo toque; bajo un techo bajo sigue agachado', async () => {
    const a = await arena();
    a.run({ buttons: Buttons.CROUCH }, 10);
    const s = a.run({ buttons: Buttons.CROUCH | Buttons.JUMP }, 4);
    expect(a.b.crouched).toBe(false);
    expect(s.position.y).toBeGreaterThan(0.2);
    a.ph.dispose();
    const low = await arena(true);
    low.run({ buttons: Buttons.CROUCH }, 10);
    low.run({ moveZ: 1, buttons: Buttons.CROUCH | Buttons.SPRINT }, 5);
    low.run({ buttons: Buttons.CROUCH | Buttons.JUMP }, 5);
    expect(low.b.crouched).toBe(true); // postura segura
    low.ph.dispose();
  });
});

import { DiagLog } from '@/game/diagLog';
describe('fase 17.1 F: registro de diagnóstico', () => {
  it('búfer circular acotado e informe con eventos y muestras', () => {
    const log = new DiagLog();
    for (let i = 0; i < 400; i++) log.sample({ t: i, fps: 60 - (i % 7), avg: 58, low: 40, ms: 16.6, cpu: 3, dc: 14, tri: 30000, pr: 1, q: 'normal/normal', pickups: 3, colliders: 420, fx: 0, voices: 1, animated: 2, zombies: 1, supplies: 0 });
    for (let i = 0; i < 200; i++) log.event('drop', '150 ms', i);
    log.event('supply', 'caja abierta', 300); log.event('chest', 'cofre 2', 301);
    expect(log.size).toBe(DiagLog.SAMPLES);
    const r = log.report({ build: 'x', protocolo: 15 });
    expect(r).toContain('caídas graves: 200');
    expect(r).toContain('suministros abiertos: 1');
    expect(r.split('\n').filter((l) => /^\d+,\d+,58,/.test(l))).toHaveLength(DiagLog.SAMPLES);
    expect(r.split('\n').filter((l) => /,drop,/.test(l)).length).toBeLessThanOrEqual(DiagLog.EVENTS);
  });
});
