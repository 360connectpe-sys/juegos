import {requestSignal} from './requestSignal';
import { NET } from '@shared/protocol';
import { sanitizeName, sanitizeRoomCode } from '@shared/session';

/**
 * Fase 15 (H1): carga `config.js` SIN bloquear el primer pintado. Resuelve al cargar, al
 * fallar o al agotar `timeoutMs` (lo que ocurra antes); si no llega, se sigue con la URL de
 * compilación (VITE_SERVER_URL) o la del mismo host. La validación de la URL no cambia.
 */
export function loadRuntimeConfig(timeoutMs = 2500, doc: Document | null = typeof document === 'undefined' ? null : document): Promise<'loaded' | 'error' | 'timeout' | 'skipped'> {
  if (!doc) return Promise.resolve('skipped');
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: 'loaded' | 'error' | 'timeout') => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    const s = doc.createElement('script');
    s.src = './config.js';
    s.async = true;
    s.onload = () => finish('loaded');
    s.onerror = () => finish('error');
    doc.head.append(s);
  });
}

export interface OnlineParams {
  server: string;
  name: string;
  code: string;
  /** Conectarse al cargar (?online). */
  auto: boolean;
}

/**
 * URL de `public/config.js` (window.BR_CONFIG.serverUrl), editable en el sitio
 * publicado sin recompilar. Solo se acepta si es ws:// o wss:// válida.
 */
export function runtimeServerUrl(cfg: unknown = (globalThis as { BR_CONFIG?: unknown }).BR_CONFIG): string | undefined {
  const url = typeof cfg === 'object' && cfg !== null ? (cfg as { serverUrl?: unknown }).serverUrl : undefined;
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const clean = url.trim().replace(/\/+$/, '');
  return checkServerUrl(clean, 'http:') === null ? clean : undefined;
}

/**
 * URL del servidor por defecto: ?server=… > config.js (runtime) > VITE_SERVER_URL
 * > mismo host, puerto 2567 (wss si la página es https).
 */
export function defaultServerUrl(loc: Pick<Location, 'protocol' | 'hostname'>, envUrl?: string, runtimeUrl: string | undefined = runtimeServerUrl()): string {
  if (runtimeUrl) return runtimeUrl;
  if (envUrl) return envUrl;
  const scheme = loc.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${loc.hostname || 'localhost'}:${NET.defaultPort}`;
}

/** ¿La URL es utilizable? Solo ws:// o wss://; desde https el navegador exige wss://. */
export function checkServerUrl(url: string, pageProtocol: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'La dirección del servidor no es válida (ejemplo: ws://192.168.1.20:2567).';
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return 'La dirección debe empezar por ws:// o wss://.';
  if (pageProtocol === 'https:' && u.protocol === 'ws:') return 'Desde una página https el navegador solo permite servidores wss://.';
  return null;
}

export function readOnlineParams(search: string, loc: Pick<Location, 'protocol' | 'hostname'>, envUrl?: string, savedName = ''): OnlineParams {
  const q = new URLSearchParams(search);
  return {
    server: q.get('server') || defaultServerUrl(loc, envUrl),
    name: sanitizeName(q.get('name') ?? savedName),
    code: sanitizeRoomCode(q.get('code') ?? ''),
    auto: q.has('online'),
  };
}

const NAME_KEY = 'br.name';

export function loadSavedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* almacenamiento no disponible: no pasa nada */
  }
}

/** URL HTTP(S) del chequeo de salud de un servidor ws:// o wss:// (o null si no es válida). */
export function healthUrl(serverUrl: string): string | null {
  try {
    const u = new URL(serverUrl);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.pathname = '/health';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Despierta un servidor dormido (alojamientos gratuitos como Render apagan la
 * instancia tras 15 min sin uso y tardan ~1 min en volver) antes de unirse.
 * Nunca falla: si no responde (o el navegador bloquea la respuesta por CORS,
 * que llega igualmente después de despertarlo) la conexión sigue como siempre.
 */
export async function wakeServer(serverUrl: string, timeoutMs = 75_000, signal?: AbortSignal): Promise<void> {
  const url = healthUrl(serverUrl);
  if (!url || typeof fetch !== 'function') return;
  const request=requestSignal(timeoutMs,signal);
  try {
    await fetch(url, { cache: 'no-store', signal: request.signal });
  } catch {
    /* dormido, caído o CORS: la unión dirá lo que pase */
  } finally {request.dispose();}
}

/** Fase 17.1: último protocolo informado por el servidor (Ajustes → Información). */
export const serverInfo: { protocol: number | null; checkedAt: number } = { protocol: null, checkedAt: 0 };

/** Error de compatibilidad detectado ANTES de entrar a la sala. */
export class ProtocolMismatchError extends Error {
  constructor(readonly server: number, readonly client: number) {
    super(server > client ? `Hay una versión nueva del juego (servidor v${server}). Actualizando…` : `El servidor se está actualizando (servidor v${server}, juego v${client}). Inténtalo en un minuto.`);
    this.name = 'ProtocolMismatchError';
  }
}

/**
 * Fase 17.1: consulta /health (y de paso despierta la instancia gratuita). Devuelve el protocolo del
 * servidor o null si no se pudo leer (dormido, CORS, sin red): entonces se intenta entrar igualmente.
 */
export async function serverProtocol(serverUrl: string, timeoutMs = 75_000, signal?: AbortSignal): Promise<number | null> {
  const url = healthUrl(serverUrl);
  if (!url || typeof fetch !== 'function') return null;
  const request=requestSignal(timeoutMs,signal);
  try {
    const r = await fetch(url, { cache: 'no-store', signal: request.signal });
    if(!r.ok)return null;
    const j = (await r.json()) as { protocol?: unknown };
    const v = typeof j?.protocol === 'number' && Number.isSafeInteger(j.protocol)&&j.protocol>0 ? j.protocol : null;
    if (v !== null) { serverInfo.protocol = v; serverInfo.checkedAt = Date.now(); }
    return v;
  } catch {
    return null;
  } finally {request.dispose();}
}

/** Avisa a la PWA de que el servidor usa otro protocolo (busca y aplica la actualización). */
export function announceProtocol(server: number, client: number): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('br:protocol', { detail: { server, client } }));
}
