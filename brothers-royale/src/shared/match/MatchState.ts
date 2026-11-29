import { PickupIndex } from './PickupIndex';
/**
 * Estado de la partida que NO es física: cofres, objetos en el suelo e
 * inventarios. Puro y determinista; lo ejecuta el servidor (autoridad) y,
 * sin conexión, OfflineSession. Un único hilo procesa las interacciones en
 * orden, así que dos jugadores no pueden abrir el mismo cofre ni recoger el
 * mismo objeto: el primero gana y el segundo recibe un aviso.
 */
import { addItem, AXE_SLOT, canTake, clone, createInventory, droppableItems, INVENTORY_SLOTS, selectSlot, type Inventory } from '../inventory';
import { AMMO, isAutoPickup, ITEMS, supportsScope, type AmmoKind, type ItemStack } from '../items';
import type { Vec3 } from '../types';
import type { ChestPlacement } from '../world/layout';
import { rollChestLoot } from './loot';

export const INTERACT = {
  /** Distancia horizontal máxima a un cofre (m). */
  chestRange: 2,
  pickupRange: 1.8,
  /** Altura de los ojos para la línea de visión. */
  eye: 1.4,
  /** Fase 17: recogida automática (munición y madera) a esta distancia horizontal y vertical. */
  autoRange: 1.3,
  autoHeight: 1.2,
  /** Distancia a la que lo soltado por uno mismo vuelve a recogerse automáticamente. */
  autoRelease: 2.5,
} as const;

/** Fase 17: operaciones de inventario que pide el cliente (la autoridad las valida todas). */
export type InventoryOp =
  | { op: 'move'; from: number; to: number }
  | { op: 'drop'; slot: number }
  | { op: 'dropAmmo'; kind: AmmoKind; qty: number }
  | { op: 'dropWood'; qty: number };

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Valida un mensaje de inventario recibido por red (forma y rangos; la autoridad comprueba el resto). */
export function parseInventoryOp(m: unknown): InventoryOp | null {
  if (typeof m !== 'object' || m === null) return null;
  const o = m as Record<string, unknown>;
  switch (o.op) {
    case 'move': return isInt(o.from, 1, INVENTORY_SLOTS - 1) && isInt(o.to, 1, INVENTORY_SLOTS - 1) && o.from !== o.to ? { op: 'move', from: o.from, to: o.to } : null;
    case 'drop': return isInt(o.slot, 1, INVENTORY_SLOTS - 1) ? { op: 'drop', slot: o.slot } : null;
    case 'dropAmmo': return typeof o.kind === 'string' && (AMMO as readonly string[]).includes(o.kind) && isInt(o.qty, 1, 999) ? { op: 'dropAmmo', kind: o.kind as AmmoKind, qty: o.qty } : null;
    case 'dropWood': return isInt(o.qty, 1, 999) ? { op: 'dropWood', qty: o.qty } : null;
    default: return null;
  }
}

export interface Pickup {
  id: number;
  item: ItemStack;
  x: number;
  y: number;
  z: number;
}

export type InteractTarget = { type: 'chest'; id: number; distance: number } | { type: 'pickup'; id: number; distance: number };

/** `noammo` (fase 17.1) solo lo genera el cliente al recibir el evento de combate `empty`. */
export type NoticeCode = 'full' | 'opened' | 'gone' | 'noammo';

export type MatchEvent =
  | { type: 'chestOpened'; chestId: number; by: string }
  | { type: 'pickupAdded'; pickup: Pickup }
  | { type: 'pickupRemoved'; id: number }
  | { type: 'pickupUpdated'; pickup: Pickup }
  | { type: 'inventory'; playerId: string; inventory: Inventory }
  | { type: 'notice'; playerId: string; code: NoticeCode };

/** ¿Hay línea de visión entre dos puntos? (el servidor usa un rayo de Rapier). */
export type LineOfSight = (from: Vec3, to: Vec3) => boolean;

/** Estado público serializable (bienvenida). */
export interface MatchSnapshot {
  opened: number[];
  pickups: Pickup[];
}

/** Objetivo de interacción más cercano (puro: lo usa también el cliente para el botón). */
export function findTarget(
  chests: readonly ChestPlacement[],
  opened: readonly boolean[],
  pickups: Iterable<Pickup>,
  feet: Vec3,
  los: LineOfSight | null = null,
): InteractTarget | null {
  let best: InteractTarget | null = null;
  const eye = { x: feet.x, y: feet.y + INTERACT.eye, z: feet.z };
  const consider = (t: InteractTarget, at: Vec3) => {
    if (best && best.distance <= t.distance) return;
    if (los && !los(eye, at)) return;
    best = t;
  };
  for (const c of chests) {
    if (opened[c.id]) continue;
    const dy = c.y - feet.y;
    if (dy < -0.7 || dy > 1.1) continue;
    const d = Math.hypot(c.x - feet.x, c.z - feet.z);
    if (d <= INTERACT.chestRange) consider({ type: 'chest', id: c.id, distance: d }, { x: c.x, y: c.y + 0.4, z: c.z });
  }
  for (const p of pickups) {
    const dy = p.y - feet.y;
    if (dy < -0.8 || dy > 1.2) continue;
    const d = Math.hypot(p.x - feet.x, p.z - feet.z);
    if (d <= INTERACT.pickupRange) consider({ type: 'pickup', id: p.id, distance: d }, { x: p.x, y: p.y + 0.3, z: p.z });
  }
  return best;
}

export class MatchState {
  readonly opened: boolean[];
  readonly pickups = new PickupIndex();
  readonly inventories = new Map<string, Inventory>();
  /** Eventos pendientes de difundir (el llamador los vacía con `drain`). */
  private events: MatchEvent[] = [];
  private nextPickupId = 1;
  private readonly nearScratch: Pickup[] = [];
  private readonly mergeScratch:Pickup[]=[];
  private readonly ownerDrops=new Map<string,Set<number>>();
  private repairCursor:Iterator<Pickup>|null=null;
  private repairElapsed=0;
  /** Visión entre pilas; evita consolidarlas a través de paredes. */
  canMerge:LineOfSight|null=null;
  /** Fase 17: objetos soltados a mano (id → jugador), para no recogerlos solos al instante. */
  private readonly droppedBy = new Map<number, string>();

  constructor(
    readonly chests: readonly ChestPlacement[],
    readonly matchSeed: number,
  ) {
    this.opened = chests.map(() => false);
  }

  reset(ids: readonly string[]): void {
    this.opened.fill(false); this.pickups.clear(); this.inventories.clear(); this.events = []; this.nextPickupId = 1; this.droppedBy.clear();this.ownerDrops.clear();this.repairCursor=null;this.repairElapsed=0;
    for (const id of ids) this.addPlayer(id);
  }

  drain(): MatchEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  snapshot(): MatchSnapshot {
    return {
      opened: this.opened.flatMap((o, i) => (o ? [i] : [])),
      pickups: [...this.pickups.values()].map((p) => ({ ...p, item: { ...p.item } })),
    };
  }

  /** Todos empiezan con el hacha permanente en el hueco 1. */
  addPlayer(id: string): Inventory {
    const existing = this.inventories.get(id);
    if (existing) return existing;
    const inv = createInventory();
    this.inventories.set(id, inv);
    this.events.push({ type: 'inventory', playerId: id, inventory: inv });
    return inv;
  }

  /** Al salir, sus objetos (salvo el hacha) caen al suelo: ni se pierden ni se duplican. */
  removePlayer(id: string, at: Vec3): void {
    const inv = this.inventories.get(id);
    if (!inv) return;
    for(const pid of this.ownerDrops.get(id)??[])this.clearDropper(pid);
    droppableItems(inv).forEach((item, i) => this.spawn(item, at, i));
    this.inventories.delete(id);
  }

  inventory(id: string): Inventory | undefined {
    return this.inventories.get(id);
  }

  /** Sustituye el inventario (combate: cargador, recarga, botiquín usado). Solo la autoridad. */
  setInventory(id: string, inv: Inventory): void {
    if (!this.inventories.has(id)) return;
    this.inventories.set(id, inv);
    this.events.push({ type: 'inventory', playerId: id, inventory: inv });
  }

  selectSlot(id: string, slot: unknown): boolean {
    const inv = this.inventories.get(id);
    if (!inv || typeof slot !== 'number') return false;
    const next = selectSlot(inv, slot);
    if (next === inv) return false;
    this.inventories.set(id, next);
    this.events.push({ type: 'inventory', playerId: id, inventory: next });
    return true;
  }

  target(feet: Vec3, los: LineOfSight | null = null): InteractTarget | null {
    return findTarget(this.chests, this.opened, this.pickups.values(), feet, los);
  }

  /** Interactúa con lo más cercano (abrir cofre o recoger). Devuelve lo que ocurrió. */
  interact(id: string, feet: Vec3, los: LineOfSight | null = null): InteractTarget | null {
    if (!this.inventories.has(id)) return null;
    const t = this.target(feet, los);
    if (!t) return null;
    if (t.type === 'chest') this.openChest(id, t.id);
    else this.take(id, t.id, feet);
    return t;
  }

  /**
   * Fase 17: madera (vive en BuildingState). `giveWood` devuelve lo que realmente cupo y `takeWood`
   * lo que realmente se retiró: así soltar y recoger madera nunca la duplica.
   */
  woodBank: { give(id: string, n: number): number; take(id: string, n: number): number; has(id: string): number } | null = null;

  /** Fase 17: aplica una operación de inventario validada. Devuelve si cambió algo. */
  applyOp(id: string, op: InventoryOp, feet: Vec3): boolean {
    const inv = this.inventories.get(id);
    if (!inv) return false;
    if (op.op === 'move') {
      if (op.from === AXE_SLOT || op.to === AXE_SLOT || !inv.slots[op.from]) return false;
      const out = clone(inv);
      [out.slots[op.from], out.slots[op.to]] = [out.slots[op.to]!, out.slots[op.from]!];
      if (inv.selected === op.from) out.selected = op.to;
      else if (inv.selected === op.to) out.selected = op.from;
      this.setInventory(id, out);
      return true;
    }
    if (op.op === 'drop') {
      const item = inv.slots[op.slot];
      if (op.slot === AXE_SLOT || !item) return false;
      const out = clone(inv);
      out.slots[op.slot] = null;
      if (out.selected === op.slot) out.selected = AXE_SLOT;
      this.setInventory(id, out);
      this.spawn({ ...item }, feet, op.slot, id);
      return true;
    }
    if (op.op === 'dropAmmo') {
      const n = Math.min(op.qty, inv.ammo[op.kind]);
      if (n <= 0) return false;
      const out = clone(inv);
      out.ammo[op.kind] -= n;
      this.setInventory(id, out);
      this.spawn({ kind: op.kind, qty: n }, feet, 5 + AMMO.indexOf(op.kind), id);
      return true;
    }
    const n = this.woodBank?.take(id, op.qty) ?? 0;
    if (n <= 0) return false;
    this.spawn({ kind: 'wood', qty: n }, feet, 8, id);
    return true;
  }

  /**
   * Fase 17: recogida automática de munición y madera cercanas (con línea de visión). Nunca armas ni
   * curaciones; respeta los topes (lo que no cabe se queda en el suelo). Devuelve cuántos recogió.
   */
  autoCollect(id: string, feet: Vec3, los: LineOfSight | null = null): number {
    const inv = this.inventories.get(id);
    if (!inv) return 0;
    let n = 0;
    const eye = { x: feet.x, y: feet.y + INTERACT.eye, z: feet.z };
    // Fase 17.1: sin copiar todos los objetos en cada llamada (8 jugadores × cada 3 ticks en el
    // servidor): primero los candidatos cercanos (pocos) y después se recogen.
    // La protección de lo soltado se libera aunque el jugador se aleje fuera de la consulta.
    for(const pid of this.ownerDrops.get(id)??[]){const p=this.pickups.get(pid);
      if(!p||Math.hypot(p.x-feet.x,p.z-feet.z)>INTERACT.autoRelease)this.clearDropper(pid);
    }
    const near=this.nearScratch;this.pickups.nearby(feet.x,feet.z,3,near);
    for (const p of near) {
      if(!isAutoPickup(p.item.kind)||this.droppedBy.get(p.id)===id)continue;
      const dist = Math.hypot(p.x - feet.x, p.z - feet.z);
      if (Math.abs(p.y - feet.y) > INTERACT.autoHeight || dist > INTERACT.autoRange) continue;
      if (p.item.kind === 'wood' ? (this.woodBank?.has(id) ?? 999) >= 999 : !canTake(this.inventories.get(id)!, p.item)) continue;
      if (los && !los(eye, { x: p.x, y: p.y + 0.25, z: p.z })) continue;
      if (this.take(id, p.id, feet, true)) n++;
    }
    return n;
  }

  /** Fase 16: avisa a la autoridad (madera del cofre: la gestiona BuildingState). */
  onChestOpened: ((chestId: number, by: string) => void) | null = null;

  private openChest(by: string, chestId: number): void {
    if (this.opened[chestId]) {
      this.events.push({ type: 'notice', playerId: by, code: 'opened' });
      return;
    }
    this.opened[chestId] = true;
    this.events.push({ type: 'chestOpened', chestId, by });
    this.onChestOpened?.(chestId, by);
    const c = this.chests[chestId]!;
    // El botín sale delante del cofre, en abanico.
    const fx = Math.sin(c.yaw);
    const fz = Math.cos(c.yaw);
    rollChestLoot(this.matchSeed, chestId).forEach((item, i, all) => {
      const lateral = (i - (all.length - 1) / 2) * 0.55;
      this.addPickup(item, { x: c.x + fx * 0.95 + fz * lateral, y: c.y, z: c.z + fz * 0.95 - fx * lateral }, { x: c.x + fx * 0.7, y: c.y, z: c.z + fz * 0.7 });
    });
  }

  /** Transacción atómica: nunca se fabrica ni duplica una mira. */
  equipScope(by: string, equipped: unknown, feet: Vec3): boolean {
    const inv = this.inventories.get(by);
    if (typeof equipped !== 'boolean' || !inv) return false;
    const item = inv.slots[inv.selected];
    if (!item || !supportsScope(item.kind) || Boolean(item.scope) === equipped) return false;
    const out = clone(inv);
    if (equipped) {
      const slot = out.slots.findIndex(s => s?.kind === 'scope2');
      if (slot < 0) return false;
      out.slots[slot] = null;
      out.slots[out.selected]!.scope = 'x2';
    } else {
      delete out.slots[out.selected]!.scope;
      const slot = out.slots.findIndex(s => s === null);
      if (slot < 0) this.spawn({kind:'scope2',qty:1}, feet, 0);
      else out.slots[slot] = {kind:'scope2',qty:1};
    }
    this.setInventory(by, out);
    return true;
  }

  private take(by: string, pickupId: number, feet: Vec3, silent = false): boolean {
    const p = this.pickups.get(pickupId);
    const inv = this.inventories.get(by);
    if (!p || !inv) {
      if (!silent) this.events.push({ type: 'notice', playerId: by, code: 'gone' });
      return false;
    }
    if (p.item.kind === 'wood') {
      const got = this.woodBank?.give(by, p.item.qty) ?? 0;
      if (got <= 0) { if (!silent) this.events.push({ type: 'notice', playerId: by, code: 'full' }); return false; }
      if (got < p.item.qty) { p.item = { kind: 'wood', qty: p.item.qty - got }; this.events.push({ type: 'pickupUpdated', pickup: { ...p, item: { ...p.item } } }); }
      else { this.pickups.delete(pickupId); this.clearDropper(pickupId); this.events.push({ type: 'pickupRemoved', id: pickupId }); }
      return true;
    }
    const r = addItem(inv, p.item);
    if (r.taken === 0) {
      if (!silent) this.events.push({ type: 'notice', playerId: by, code: 'full' });
      return false;
    }
    this.inventories.set(by, r.inventory);
    this.events.push({ type: 'inventory', playerId: by, inventory: r.inventory });
    if (r.leftover) {
      p.item = r.leftover;
      this.events.push({ type: 'pickupUpdated', pickup: { ...p, item: { ...p.item } } });
    } else {
      this.pickups.delete(pickupId);
      this.clearDropper(pickupId);
      this.events.push({ type: 'pickupRemoved', id: pickupId });
    }
    if (r.dropped) this.spawn(r.dropped, feet, 0);
    return true;
  }

  /**
   * Fase 12: botín de un zombi en el suelo. Única excepción, junto con abrir un cofre, a la
   * conservación de `totals()` (se crea un objeto nuevo).
   */
  dropLoot(item: ItemStack, at: Vec3, origin: Vec3 = at): void {
    if (item.qty > 0 && ITEMS[item.kind]) this.addPickup(item, at, origin);
  }

  private spawn(item: ItemStack, at: Vec3, i: number, owner?:string): number {
    const a = i * 2.4;
    return this.addPickup(item, { x: at.x + Math.cos(a) * 0.6, y: at.y, z: at.z + Math.sin(a) * 0.6 }, at, owner);
  }

  /**
   * Fase 17.1: colocación segura de objetos (la autoridad la conecta a la física): suelo válido,
   * sin paredes/muebles/construcciones y visible desde `origin`. Sin física (pruebas puras), tal cual.
   */
  placeItem: ((desired: Vec3, origin: Vec3, requireSight?: boolean) => Vec3 | null) | null = null;

  /**
   * Fase 17.1: recupera objetos que hayan quedado atrapados (p. ej. una construcción nueva encima):
   * los recoloca con la misma validación. Devuelve cuántos movió.
   */
  private clearDropper(id:number):void {
    const owner=this.droppedBy.get(id);if(owner===undefined)return;
    this.droppedBy.delete(id);const drops=this.ownerDrops.get(owner);drops?.delete(id);if(!drops?.size)this.ownerDrops.delete(owner);
  }
  private markDrop(id:number,owner:string):void {
    this.droppedBy.set(id,owner);let drops=this.ownerDrops.get(owner);
    if(!drops){drops=new Set();this.ownerDrops.set(owner,drops);}drops.add(id);
  }
  private moveStuck(p:Pickup,stuck:(p:Pickup)=>boolean):number {
    if(!this.placeItem||!stuck(p))return 0;
    const q=this.placeItem({x:p.x,y:p.y,z:p.z},{x:p.x,y:p.y,z:p.z},false);
    if(!q||(Math.hypot(q.x-p.x,q.z-p.z)<.05&&Math.abs(q.y-p.y)<.05))return 0;
    p.x=round(q.x);p.y=round(q.y);p.z=round(q.z);this.pickups.set(p.id,p);
    this.events.push({type:'pickupUpdated',pickup:{...p,item:{...p.item}}});return 1;
  }
  /** Pasada completa solo para llamadas explícitas/pruebas; el tick usa el presupuesto de abajo. */
  relocateStuck(stuck:(p:Pickup)=>boolean):number {
    let n=0;for(const p of this.pickups.values())n+=this.moveStuck(p,stuck);return n;
  }
  /** Una pasada cada 5 s, repartida: como máximo dos objetos consultan Rapier por tick. */
  repairStep(dt:number,stuck:(p:Pickup)=>boolean):number {
    this.repairElapsed+=dt;
    if(!this.repairCursor){if(this.repairElapsed<5-1e-9)return 0;this.repairElapsed=0;this.repairCursor=this.pickups.values();}
    let moved=0;
    for(let i=0;i<2;i++){const next=this.repairCursor.next();if(next.done){this.repairCursor=null;break;}moved+=this.moveStuck(next.value,stuck);}
    return moved;
  }

  private addPickup(item: ItemStack, desired: Vec3, origin: Vec3 = desired, owner?:string): number {
    const at = (this.placeItem && this.placeItem(desired, origin)) || desired;
    // Fase 17.1: munición y madera del mismo tipo muy juntas se agrupan (menos objetos que dibujar,
    // recorrer y sincronizar; mismas unidades: no se pierde ni se duplica nada).
    if (ITEMS[item.kind].category === 'ammo' || item.kind === 'wood') {
      this.pickups.nearby(at.x,at.z,.9,this.mergeScratch);
      for (const p of this.mergeScratch) {
        if(this.droppedBy.get(p.id)!==owner)continue;
        if (p.item.kind !== item.kind || Math.hypot(p.x - at.x, p.z - at.z) > 0.9 || Math.abs(p.y - at.y) > 0.5) continue;
        if (p.item.qty + item.qty > ITEMS[item.kind].stack) continue;
        if(this.canMerge&&!this.canMerge({x:at.x,y:at.y+.3,z:at.z},{x:p.x,y:p.y+.3,z:p.z}))continue;
        p.item = { ...p.item, qty: p.item.qty + item.qty };
        this.events.push({ type: 'pickupUpdated', pickup: { ...p, item: { ...p.item } } });
        return p.id;
      }
    }
    const pickup: Pickup = { id: this.nextPickupId++, item: { ...item }, x: round(at.x), y: round(at.y), z: round(at.z) };
    this.pickups.set(pickup.id, pickup);
    if(owner!==undefined)this.markDrop(pickup.id,owner);
    this.events.push({ type: 'pickupAdded', pickup: { ...pickup, item: { ...pickup.item } } });
    return pickup.id;
  }

  /** Total de unidades por tipo en el mundo (suelo + inventarios), para pruebas de no duplicación. */
  totals(): Record<string, number> {
    const t: Record<string, number> = {};
    const add = (k: string, n: number) => (t[k] = (t[k] ?? 0) + n);
    for (const p of this.pickups.values()) { add(p.item.kind, p.item.qty); if(p.item.scope) add('scope2',1); }
    for (const inv of this.inventories.values()) {
      for (const s of inv.slots) if (s && ITEMS[s.kind].category !== 'tool') { add(s.kind, s.qty); if(s.scope) add('scope2',1); }
      for (const [k, n] of Object.entries(inv.ammo)) if (n) add(k, n);
    }
    return t;
  }
}

const round = (v: number) => Math.round(v * 100) / 100;
