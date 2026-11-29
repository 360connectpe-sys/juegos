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
