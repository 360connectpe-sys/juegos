import { type BuildKind } from '@shared/building/BuildingState';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { Game, KillFeedEntry } from '@/game/Game';
import { magOf, type Inventory as InventoryState } from '@shared/inventory';
import { AMMO, isWeapon, supportsScope, ITEMS, itemName, type AmmoKind, type ItemKind, type ItemStack } from '@shared/items';
import type { Vitals } from '@shared/combat/CombatState';
import { HEALTH, WEAPON_STATS } from '@shared/combat/weapons';
import { Minimap } from '../map/Minimap';
export { Minimap } from '../map/Minimap';

/** Barra de salud (0..100, sin escudos). Se muestra redondeada hacia arriba: 0,4 sigue siendo 1. */
export function HealthBar({ value = 100, max = 100 }: { value?: number; max?: number }) {
  const pct = Math.max(0, Math.min(1, value / max));
  const shown = Math.ceil(value - 1e-6);
  const level = pct <= 0.25 ? ' is-low' : pct <= 0.5 ? ' is-mid' : '';
  return (
    <div className={`w-health${level}`} role="meter" aria-label="Salud" aria-valuemin={0} aria-valuemax={max} aria-valuenow={shown}>
      <span className="w-health__label">Salud</span>
      <span className="w-health__bar">
        <span className="w-health__fill" style={{ transform: `scaleX(${pct})` }} />
      </span>
      <span className="w-health__num">{shown}</span>
    </div>
  );
}

/** Salud conectada al juego (solo se redibuja al cambiar). */
export function LiveHealth({ game }: { game: Game | null }) {
  const [v, setV] = useState<Vitals | null>(() => game?.currentVitals ?? null);
  useEffect(() => {
    if (!game) return;
    setV(game.currentVitals);
    return game.events.on('vitals', setV);
  }, [game]);
  return <HealthBar value={v?.hp ?? HEALTH.max} max={HEALTH.max} />;
}

/**
 * Munición del arma en la mano (cargador / bolsa) con la barra de recarga, o
 * la curación en curso con botiquín. Sin datos (editor) muestra un ejemplo.
 */
export function AmmoCounter({ inventory = null, vitals = null }: { inventory?: InventoryState | null; vitals?: Vitals | null }) {
  const item = inventory ? inventory.slots[inventory.selected] : ({ kind: 'rifle', qty: 1, mag: 24 } as ItemStack);
  const [, tick] = useState(0);
  const busy = (vitals?.reload ?? 0) > 0 || (vitals?.heal ?? 0) > 0;
  const started = useRef({ at: 0, total: 0, left: 0 });
  // Las barras avanzan localmente entre mensajes (el servidor solo avisa al empezar y al terminar).
  useEffect(() => {
    if (!vitals || !busy) return;
    const left = vitals.reload > 0 ? vitals.reload : vitals.heal;
    const total = vitals.reload > 0 ? vitals.reloadTotal : vitals.healTotal;
    started.current = { at: performance.now(), total, left };
    const t = window.setInterval(() => tick((n) => n + 1), 100);
    return () => window.clearInterval(t);
  }, [vitals, busy]);
  const progress = busy && started.current.total > 0 ? Math.min(1, 1 - (started.current.left - (performance.now() - started.current.at) / 1000) / started.current.total) : 0;
  if (vitals && vitals.heal > 0)
    return (
      <div className="w-mag w-mag--heal" role="status" aria-label="Curándote">
        <span className="w-mag__label">Curando</span>
        <span className="w-mag__bar"><span style={{ transform: `scaleX(${progress})` }} /></span>
      </div>
    );
  if (!item || !isWeapon(item.kind)) {
    if (item?.kind === 'medkit')
      return (
        <div className="w-mag" role="status" aria-label="Botiquín">
          <span className="w-mag__label">Botiquín ×{item.qty}</span>
          <span className="w-mag__hint">Atacar = curar 50</span>
        </div>
      );
    return null;
  }
  const mag = magOf(item);
  const reserve = inventory ? inventory.ammo[ITEMS[item.kind].ammo!] : 90;
  const reloading = (vitals?.reload ?? 0) > 0;
  return (
    <div className={`w-mag${mag === 0 ? ' is-empty' : ''}`} role="status" aria-label={`Munición: ${mag} de ${WEAPON_STATS[item.kind].magazine}, ${reserve} en la bolsa`}>
      <span className="w-mag__count">
        <b>{mag}</b>/{WEAPON_STATS[item.kind].magazine}
      </span>
      <span className="w-mag__reserve">{reserve}</span>
      {reloading && <span className="w-mag__bar"><span style={{ transform: `scaleX(${progress})` }} /></span>}
      {!reloading && mag === 0 && <span className="w-mag__hint">{reserve > 0 ? 'Recarga' : 'Sin balas'}</span>}
    </div>
  );
}

export function LiveAmmo({ game }: { game: Game | null }) {
  const [inv, setInv] = useState(() => game?.inventory ?? null);
  const [v, setV] = useState<Vitals | null>(() => game?.currentVitals ?? null);
  useEffect(() => {
    if (!game) return;
    setInv(game.inventory);
    setV(game.currentVitals);
    const a = game.events.on('inventory', setInv);
    const b = game.events.on('vitals', setV);
    return () => {
      a();
      b();
    };
  }, [game]);
  return <AmmoCounter inventory={inv} vitals={v} />;
}

const WEAPON_SHORT: Record<string, string> = { axe: 'hacha', pistol: 'pistola', smg: 'subfusil', rifle: 'rifle', shotgun: 'escopeta', sniper: 'francotirador' };

/** Últimas bajas (desaparecen a los 6 s). Datos listos para las estadísticas de la fase 8. */
export function KillFeed({ entries }: { entries: (KillFeedEntry & { key: number })[] }) {
  return (
    <ol className="w-feed" aria-label="Bajas recientes" aria-live="polite">
      {entries.map((e) => (
        <li key={e.key} className={`${e.mine ? 'is-mine' : ''}${e.me ? ' is-me' : ''}`}>
          <b>{e.killer}</b> <span className="w-feed__w">[{WEAPON_SHORT[e.weapon] ?? e.weapon}]</span> <b>{e.victim}</b>
        </li>
      ))}
    </ol>
  );
}

export function LiveKillFeed({ game }: { game: Game | null }) {
  const [entries, setEntries] = useState<(KillFeedEntry & { key: number })[]>([]);
  useEffect(() => {
    if (!game) return;
    let key = 0;
    const timers = new Set<number>();
    const off = game.events.on('killfeed', (e) => {
      // Fase 17.1: opcional (Ajustes, desactivado por defecto), máx. 3 visibles, 5 s.
      if (!game.killFeedEnabled) return;
      const k = ++key;
      setEntries((list) => [...list.slice(-2), { ...e, key: k }]);
      const t = window.setTimeout(() => {
        timers.delete(t);
        setEntries((list) => list.filter((x) => x.key !== k));
      }, 5000);
      timers.add(t);
    });
    return () => {
      off();
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [game]);
  if (!game) return <KillFeed entries={[{ key: 0, killer: 'Ana', victim: 'Beto', weapon: 'rifle', mine: false, me: false }]} />;
  return <KillFeed entries={entries} />;
}

const Heart = ({ full }: { full: boolean }) => (
  <svg viewBox="0 0 24 22" className={`w-heart${full ? '' : ' w-heart--empty'}`} aria-hidden="true">
    <path d="M12 21 2.6 11.6A5.6 5.6 0 0 1 12 4.3a5.6 5.6 0 0 1 9.4 7.3Z" />
  </svg>
);

/** Vidas restantes (preparado: 3 de 3). */
export function Lives({ lives = 3, max = 3 }: { lives?: number; max?: number }) {
  return (
    <div className="w-lives" aria-label={`Vidas: ${lives} de ${max}`} role="img">
      {Array.from({ length: max }, (_, i) => (
        <Heart key={i} full={i < lives} />
      ))}
    </div>
  );
}

/** Icono simple por tipo de objeto (SVG en línea, sin texturas). */
export function ItemIcon({ kind }: { kind: ItemKind }) {
  const cat = ITEMS[kind].category;
  if (kind === 'axe')
    return (
      <svg viewBox="0 0 24 24" className="w-icon" aria-hidden="true">
        <path d="M14 3c3 0 6 2 7 5-2 0-4 1-5 3l-2-2-8 12-2-1 8-12-2-2c1-2 2-3 4-3Z" />
      </svg>
    );
  const paths: Partial<Record<ItemKind,string>> = {
    pistol:'M3 7h15l3 2v3H11l-2 7H5l2-7H3Zm9 5v3h3v-3Z',
    smg:'M2 7h14v2h6v3H13l1 7h-4l-1-7H6l-1 6H2l2-7H2Zm4-3h7v2H6Z',
    shotgun:'M1 9h21v2H9v2h13v2H8l-4 4H1l3-6H1Zm8 6h6v2H9Z',
    rifle:'M1 9h6V7h5v2h11v2H12l-1 7H8l1-6H6l-3 4H1Zm13-3h5v2h-5Z',
    sniper:'M1 10h9V8H8V6h9v2h-4v2h10v2H11l-1 6H7l1-5H5l-4 4Zm18 3h1l2 6h-2Z',
    scope2:'M4 8h16v8H4Zm4-3h8v2H8Zm2 12h4v3h-4Z',
    wood:'M3 7h18v4H3Zm0 6h18v4H3Zm2-5v2m14-2v2',
  };
  if(paths[kind])return <svg viewBox="0 0 24 24" className="w-icon" aria-hidden="true"><path d={paths[kind]}/></svg>;
  if (cat === 'ammo')
    return (
      <svg viewBox="0 0 24 24" className="w-icon" aria-hidden="true">
        <path d="M6 9h3V5l-1.5-2L6 5Zm5 0h3V5l-1.5-2L11 5Zm5 0h3V5l-1.5-2L16 5ZM5 10h15v10H5Z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" className="w-icon w-icon--heal" aria-hidden="true">
      <path d="M4 7h16v13H4Zm6 3v3H7v2h3v3h2v-3h3v-2h-3v-3Z" />
    </svg>
  );
}



/**
 * Inventario de 5 huecos. Sin datos muestra los huecos vacíos (vista previa
 * del editor). Con datos: hacha en el 1, objetos con su rareza y cantidad,
 * munición debajo; tocar un hueco lo selecciona (lo valida la autoridad).
 */
export interface InventoryActions {
  onMove?: (from: number, to: number) => void;
  onDrop?: (slot: number) => void;
  onDropAmmo?: (kind: AmmoKind, qty: number) => void;
  onDropWood?: (qty: number) => void;
  /** Madera actual (se lee al abrir el panel y cada 250 ms mientras está abierto). */
  wood?: () => number;
}

/** Fase 17: umbral de arrastre (px) para no confundir un toque con reorganizar. */
const DRAG_PX = 14;

export function Inventory({
  slots = 5,
  selected = 0,
  inventory = null,
  onSelect,
  onScope,
  actions,
}: {
  slots?: number;
  selected?: number;
  inventory?: InventoryState | null;
  onSelect?: (slot: number) => void;
  onScope?: (equipped: boolean) => void;
  actions?: InventoryActions;
}) {
  const sel = inventory?.selected ?? selected;
  const items: (ItemStack | null)[] = inventory?.slots ?? Array.from({ length: slots }, () => null);
  const held = items[sel];
  const canScope = held && supportsScope(held.kind) && (held.scope || items.some(s=>s?.kind==='scope2'));
  // Fase 17: arrastrar un objeto (huecos 2-5) a otro hueco lo intercambia; a «Soltar», lo tira.
  const drag = useRef<{ id: number; from: number; x: number; y: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState<{ from: number; x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  // La barra puede estar arriba (por defecto) o abajo (editor del HUD): el panel se abre hacia el centro.
  const [above, setAbove] = useState(false);
  const toggleBag = (e: { currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAbove(r.top > window.innerHeight / 2);
    setOpen((o) => !o);
  };
  const down = (i: number) => (e: PointerEvent<HTMLButtonElement>) => {
    if (!actions?.onMove || i === 0 || !items[i]) return;
    drag.current = { id: e.pointerId, from: i, x: e.clientX, y: e.clientY, moved: false };
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_PX) return;
    if (!d.moved) { d.moved = true; e.currentTarget.setPointerCapture?.(e.pointerId); }
    setDragging({ from: d.from, x: e.clientX, y: e.clientY });
  };
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return;
    e.preventDefault();
    setDragging(null);
    const el = document.elementFromPoint?.(e.clientX, e.clientY) as HTMLElement | null;
    const slot = el?.closest?.('[data-slot]')?.getAttribute('data-slot');
    if (el?.closest?.('[data-drop]')) actions?.onDrop?.(d.from);
    else if (slot !== null && slot !== undefined && Number(slot) !== d.from && Number(slot) > 0) actions?.onMove?.(d.from, Number(slot));
  };
  const cancel = () => { drag.current = null; setDragging(null); };
  return (
    <div className="w-inv-wrap">
      {open && inventory && actions && <InventoryPanel inventory={inventory} actions={actions} dragging={dragging !== null} above={above} onClose={() => setOpen(false)} />}
      <ol className="w-inv" aria-label={inventory ? 'Inventario' : 'Inventario vacío'}>
        {items.map((it, i) => (
          <li key={i} data-slot={i} className={`w-inv__slot${i === sel ? ' is-on' : ''}${it?.rarity ? ` r-${it.rarity}` : ''}${dragging?.from === i ? ' is-drag' : ''}`}>
            <button
              type="button"
              className="w-inv__btn"
              aria-label={`Hueco ${i + 1}: ${it ? itemName(it) : 'vacío'}`}
              aria-pressed={i === sel}
              tabIndex={onSelect ? 0 : -1}
              onPointerDown={down(i)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={cancel}
              onClick={() => { if (!dragging) onSelect?.(i); }}
            >
              <span className="w-inv__key" aria-hidden="true">
                {i + 1}
              </span>
              {it && <ItemIcon kind={it.kind} />}
              {/* Fase 15: el arma en la mano ya muestra cargador y reserva en el indicador inferior; en las
                  demás casillas solo el cargador (sin duplicar la reserva en cada una). */}
              {it && isWeapon(it.kind) && i !== inventory?.selected && <span className="w-inv__ammo" aria-label={`Munición ${magOf(it)} / ${inventory?.ammo[ITEMS[it.kind].ammo!] ?? 0}`}>{magOf(it)}</span>}
              {it && (it.scope || it.kind==='sniper') && <span className="w-inv__scope">x2</span>}
              {it && it.qty > 1 && <span className="w-inv__qty">{it.qty}</span>}
            </button>
          </li>
        ))}
        {inventory && actions && (
          <li className="w-inv__slot w-inv__bag">
            <button type="button" className="w-inv__btn" aria-label="Mochila: soltar objetos y recursos" aria-pressed={open} onClick={toggleBag}>
              <svg viewBox="0 0 24 24" className="w-icon" aria-hidden="true"><path d="M8 6V4h8v2h3v14H5V6Zm2 0h4V5h-4Zm-2 5v2h8v-2Z" /></svg>
            </button>
          </li>
        )}
      </ol>
      {dragging && items[dragging.from] && (
        <div className="w-inv__ghost" style={{ transform: `translate(${dragging.x}px, ${dragging.y}px) translate(-50%, -50%)` }} aria-hidden="true">
          <ItemIcon kind={items[dragging.from]!.kind} />
        </div>
      )}
      {canScope && <button type="button" className="w-scope-toggle" onClick={()=>onScope?.(!held?.scope)} aria-label={held?.scope?'Retirar Mira x2':'Equipar Mira x2'} aria-pressed={!!held?.scope}><ItemIcon kind="scope2"/><span>{held?.scope?'− x2':'+ x2'}</span></button>}
    </div>
  );
}

/**
 * Fase 17: panel compacto de la mochila. Soltar munición/madera en la cantidad elegida (o la
 * mitad con un toque), soltar el arma en la mano y zona de arrastre «Soltar». Todo lo valida la
 * autoridad (cantidades reales, sin duplicar).
 */
function InventoryPanel({ inventory, actions, dragging, above, onClose }: { inventory: InventoryState; actions: InventoryActions; dragging: boolean; above: boolean; onClose: () => void }) {
  const [wood, setWood] = useState(() => actions.wood?.() ?? 0);
  const [qty, setQty] = useState<Record<string, number>>({});
  useEffect(() => {
    const t = window.setInterval(() => setWood(actions.wood?.() ?? 0), 250);
    return () => window.clearInterval(t);
  }, [actions]);
  const rows: { key: AmmoKind | 'wood'; label: string; have: number }[] = [
    ...AMMO.map((a) => ({ key: a, label: ITEMS[a].label, have: inventory.ammo[a] })),
    { key: 'wood' as const, label: 'Madera', have: wood },
  ].filter((r) => r.have > 0);
  const dropRes = (key: AmmoKind | 'wood', n: number) => {
    const q = Math.max(1, Math.floor(n));
    if (key === 'wood') actions.onDropWood?.(q); else actions.onDropAmmo?.(key, q);
  };
  const heldItem = inventory.slots[inventory.selected];
  return (
    <div className={`w-bag${above ? ' is-above' : ''}`} role="dialog" aria-label="Mochila">
      <div className="w-bag__head">
        <span>Mochila</span>
        <button type="button" className="w-bag__close" onClick={onClose} aria-label="Cerrar mochila">×</button>
      </div>
      {rows.length === 0 && <p className="w-bag__empty">Sin munición ni madera.</p>}
      {rows.map((r) => {
        const n = Math.min(r.have, Math.max(1, qty[r.key] ?? Math.ceil(r.have / 2)));
        return (
          <div className="w-bag__row" key={r.key}>
            <ItemIcon kind={r.key} />
            <span className="w-bag__label">{r.label} <b>{r.have}</b></span>
            <input type="range" min={1} max={r.have} value={n} aria-label={`Cantidad de ${r.label} a soltar`} onChange={(e) => setQty((o) => ({ ...o, [r.key]: Number(e.target.value) }))} />
            <button type="button" onClick={() => dropRes(r.key, n)} aria-label={`Soltar ${n} de ${r.label}`}>Soltar {n}</button>
            <button type="button" onClick={() => dropRes(r.key, Math.floor(r.have / 2))} disabled={r.have < 2} aria-label={`Soltar la mitad de ${r.label}`}>½</button>
          </div>
        );
      })}
      {heldItem && inventory.selected !== 0 && (
        <button type="button" className="w-bag__dropheld" onClick={() => actions.onDrop?.(inventory.selected)}>Soltar {itemName(heldItem)}</button>
      )}
      <div className={`w-bag__zone${dragging ? ' is-armed' : ''}`} data-drop="1">Arrastra un objeto aquí para soltarlo</div>
    </div>
  );
}

/** Inventario conectado al juego (se re-dibuja solo cuando cambia). */
export function LiveInventory({ game }: { game: Game | null }) {
  const [inv, setInv] = useState(() => game?.inventory ?? null);
  useEffect(() => {
    if (!game) return;
    setInv(game.inventory);
    return game.events.on('inventory', setInv);
  }, [game]);
  const actions = useMemo<InventoryActions | undefined>(() => game ? {
    onMove: (from, to) => game.inventoryOp({ op: 'move', from, to }),
    onDrop: (slot) => game.inventoryOp({ op: 'drop', slot }),
    onDropAmmo: (kind, qty) => game.inventoryOp({ op: 'dropAmmo', kind, qty }),
    onDropWood: (qty) => game.inventoryOp({ op: 'dropWood', qty }),
    wood: () => game.wood,
  } : undefined, [game]);
  return <Inventory inventory={inv} onSelect={game ? (i) => game.selectSlot(i) : undefined} onScope={game ? equipped=>game.equipScope(equipped) : undefined} actions={actions} />;
}



export type InfoWidgetId = 'buildRotate' | 'wood' | 'construction' | 'health' | 'ammo' | 'killfeed' | 'lives' | 'inventory' | 'minimap';
export const INFO_WIDGETS: readonly InfoWidgetId[] = ['buildRotate', 'wood', 'construction', 'health', 'ammo', 'killfeed', 'lives', 'inventory', 'minimap'];

/** Indicadores del HUD (todas las pantallas). */
export function renderInfoWidget(id: InfoWidgetId, game: Game | null, preview = false, onMap?:()=>void) {
  switch (id) {
    case 'buildRotate': return <BuildRotate game={game} preview={preview}/>;
    case 'wood':
      return <ConstructionWidget game={game} counter />;
    case 'construction':
      return <ConstructionWidget game={preview ? null : game} />;
    case 'health':
      return game ? <LiveHealth game={game} /> : <HealthBar />;
    case 'ammo':
      return game && !preview ? <LiveAmmo game={game} /> : <AmmoCounter />;
    case 'killfeed':
      return <LiveKillFeed game={preview ? null : game} />;
    case 'lives':
      return game ? <LiveLives game={game} /> : <Lives />;
    case 'inventory':
      return <LiveInventory game={game} />;
    case 'minimap':
      return <Minimap game={game} onOpen={preview?undefined:onMap} />;
  }
}


const BUILD_LABELS: Record<BuildKind, string> = { wall: 'Pared', floor: 'Suelo', ramp: 'Rampa', roof: 'Techo' };
/** Botones directos en pantalla (el techo sigue disponible con V o el mando). */
export const BUILD_BUTTONS: readonly BuildKind[] = ['wall', 'ramp', 'floor'];

/** Iconos sencillos (SVG en línea) de cada pieza, vistos de lado/en perspectiva. */
export function BuildIcon({ kind }: { kind: BuildKind }) {
  const path = kind === 'wall' ? 'M4 5h16v14H4Zm0 5h16M4 14h16M10 5v5M15 10v4M9 14v5'
    : kind === 'ramp' ? 'M3 19 19 5h2v14Zm4-1 3-3m1 3 3-3m1 3 3-3'
      : kind === 'floor' ? 'M2 15 9 9h13l-7 6Zm0 0v2h13l7-6v-2M15 15v2'
        : 'M2 14 12 5l10 9M5 12v6h14v-6';
  return (
    <svg viewBox="0 0 24 24" className="w-build__icon" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/**
 * Construcción sin ventana central: tres botones circulares (pared, rampa,
 * suelo). Mantener pulsado muestra la vista previa (marrón si es válida, roja
 * si no); soltar construye una sola vez. Orientación y altura son automáticas.
 * Con `counter` muestra solo la madera.
 */
export function ConstructionWidget({ game, counter = false }: { game: Game | null; counter?: boolean }) {
  const [ui, setUi] = useState(() => game?.buildingUi);
  const pointer = useRef<number | null>(null);
  useEffect(() => {
    if (!game) return;
    const timer = window.setInterval(() => setUi(previous => {
      const next = game.buildingUi;
      // Fase 17.1: comparación campo a campo (antes JSON.stringify ×2 cada 100 ms por widget).
      const same = !!previous && previous.open === next.open && previous.kind === next.kind && previous.rotation === next.rotation && previous.level === next.level && previous.wood === next.wood && previous.valid === next.valid && previous.holding === next.holding;
      return same ? previous : next;
    }), 100);
    return () => window.clearInterval(timer);
  }, [game]);
  if (counter) return <div className="w-wood" aria-label="Madera">Madera {ui?.wood ?? 0}</div>;
  const end = (confirm: boolean) => (e: PointerEvent<HTMLButtonElement>) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    game?.releaseBuild(confirm);
  };
  return (
    <div className="w-build" role="group" aria-label="Construir">
      {BUILD_BUTTONS.map((kind) => {
        const active = ui?.holding === kind;
        return (
          <button
            type="button"
            key={kind}
            className={`w-build__btn${active ? (ui?.valid ? ' is-valid' : ' is-invalid') : ''}`}
            aria-label={`${BUILD_LABELS[kind]} (mantén para ver, suelta para construir · 10 madera)`}
            aria-pressed={active}
            onPointerDown={(e) => {
              e.preventDefault();
              if (pointer.current !== null) return;
              pointer.current = e.pointerId;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              game?.pressBuild(kind);
            }}
            onPointerUp={end(true)}
            onPointerCancel={end(false)}
            onLostPointerCapture={end(false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            <BuildIcon kind={kind} />
          </button>
        );
      })}
    </div>
  );
}

function LiveLives({ game }: { game: Game }) {
  const [v, setV] = useState(game.currentVitals);
  useEffect(() => game.events.on('vitals', setV), [game]);
  return <Lives lives={v.lives ?? 3} />;
}

/** Un control independiente del dedo que mantiene la pieza: compatible con multitáctil. */
export function BuildRotate({game,preview=false}:{game:Game|null;preview?:boolean}) {
  const [open,setOpen]=useState(()=>preview||!!game?.buildingUi.open);
  useEffect(()=>{if(preview||!game)return;const timer=window.setInterval(()=>setOpen(!!game.buildingUi.open),70);return()=>clearInterval(timer);},[game,preview]);
  if(!open&&!preview)return null;
  return <button type="button" className="build-rotate" aria-label="Girar construcción 90 grados" onPointerDown={e=>{e.preventDefault();e.stopPropagation();game?.configureBuild(undefined,true);}} onClick={e=>{if(e.detail===0)game?.configureBuild(undefined,true);}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></svg></button>;
}
