import { useEffect, useRef, useState } from 'react';
import { PROTOCOL_VERSION } from '@shared/protocol';
import {requestSignal} from '@/net/requestSignal';
import { serverProtocol } from '@/net/config';

declare const __BR_BUILD_ID__: string;
/** Build que se está ejecutando realmente ('dev' sin compilar). */
export const RUNNING_BUILD: string = typeof __BR_BUILD_ID__ === 'string' ? __BR_BUILD_ID__ : 'dev';
/** Fase 15.2: un solo intento automático por build en ejecución (evita bucles de actualización). */
const AUTO_KEY = 'br.pwa.auto';
interface Release { build: string; protocol: number }

function ask<T>(worker: ServiceWorker, type: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => { channel.port1.close(); reject(new Error('No se pudo comprobar la actualización. Inténtalo de nuevo.')); }, 5000);
    channel.port1.onmessage = event => { clearTimeout(timer); channel.port1.close(); resolve(event.data as T); };
    try{worker.postMessage({ type }, [channel.port2]);}catch(error){clearTimeout(timer);channel.port1.close();channel.port2.close();reject(error);}
  });
}

/** Sin recarga automática durante la partida y sin tocar preferencias ni datos del jugador. */
export function PwaUpdate({ isBusy, server }: { isBusy: () => boolean; server: string }) {
  const busy = useRef(isBusy); busy.current = isBusy;
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [reloadReady, setReloadReady] = useState(false);
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState('');
  /** Fase 17.1: progreso visible (buscar → descargar → lista → aplicar) y servidor más nuevo. */
  const [stage, setStage] = useState<'idle' | 'checking' | 'downloading' | 'ready' | 'applying' | 'none'>('idle');
  const [serverNewer, setServerNewer] = useState<number | null>(null);
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const forceCheck = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
    let disposed = false, hadController = !!navigator.serviceWorker.controller;
    let lastCheck = 0;
    const unlisten:(()=>void)[]=[];
    const listen=(target:EventTarget,type:string,listener:EventListener)=>{target.addEventListener(type,listener);unlisten.push(()=>target.removeEventListener(type,listener));};
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PWA_STATE') event.ports[0]?.postMessage({ safe: !busy.current(), build: __BR_BUILD_ID__ });
    };
    const onController = () => {
      if (!hadController) { hadController = true; return; }
      if (!disposed) {
        setApplying(false);
        if (!busy.current()) window.location.reload();
        else setReloadReady(true);
      }
    };
    const check = () => {
      if (busy.current() || document.hidden || Date.now() - lastCheck < 60000) return;
      lastCheck = Date.now();
      void registration.current?.update().catch(() => undefined);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    navigator.serviceWorker.addEventListener('controllerchange', onController);
    window.addEventListener('pageshow', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    void navigator.serviceWorker.register(new URL('./sw.js', window.location.href).href, { scope: './', updateViaCache: 'none' }).then(reg => {
      if (disposed) return;
      registration.current = reg;
      if (reg.waiting) setWaiting(reg.waiting);
      reg.active?.postMessage({ type: 'PWA_CLEANUP' });
      listen(reg,'updatefound', () => {
        const worker = reg.installing;
        if (!disposed) setStage('downloading');
        if(worker)listen(worker,'statechange', () => {
          if (!disposed && worker.state === 'installed' && reg.waiting) { setWaiting(reg.waiting); setStage('ready'); }
          if (!disposed && worker.state === 'redundant') setStage('none');
        });
      });
      // Fase 17.1: comprobación inmediata (sin la espera de 60 s) cuando el servidor es más nuevo.
      forceCheck.current = () => {
        if (disposed || busy.current() || reg.waiting || reg.installing) return;
        setStage('checking');
        lastCheck = Date.now();
        void reg.update().then(() => { if (!disposed && !reg.installing && !reg.waiting) setStage('none'); }, () => { if (!disposed) setStage('none'); });
      };
      check();
    }).catch(() => undefined); // La web sigue funcionando si iOS no permite caché persistente.
    return () => {
      disposed = true;
      for(const remove of unlisten)remove();unlisten.length=0;
      forceCheck.current=()=>{};
      navigator.serviceWorker.removeEventListener('message', onMessage);
      navigator.serviceWorker.removeEventListener('controllerchange', onController);
      window.removeEventListener('pageshow', check); window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  // Fase 17.1: compatibilidad ANTES de entrar a una sala: en el lobby (sin partida) se consulta el
  // protocolo del servidor cada 2 min; si es más nuevo, se busca y aplica la actualización al momento.
  useEffect(() => {
    if (!server) return;
    let alive = true;
    const onProtocol = (e: Event) => {
      const d = (e as CustomEvent<{ server: number; client: number }>).detail;
      if (!d || d.server <= d.client) return;
      setServerNewer(d.server);
      forceCheck.current();
    };
    const probe = () => {
      if (busy.current() || document.hidden) return;
      void serverProtocol(server, 20_000).then(v => { if (alive && v !== null && v > PROTOCOL_VERSION) onProtocol(new CustomEvent('br:protocol', { detail: { server: v, client: PROTOCOL_VERSION } })); });
    };
    window.addEventListener('br:protocol', onProtocol);
    const first = window.setTimeout(probe, 1500);
    const timer = window.setInterval(probe, 120_000);
    return () => { alive = false; window.removeEventListener('br:protocol', onProtocol); window.clearTimeout(first); window.clearInterval(timer); };
  }, [server]);

  // Fase 15.2: en el lobby y sin partida activa, la actualización se aplica sola (una vez por
  // build en ejecución). Nunca durante una partida; preferencias y HUD viven en localStorage.
  const applyRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    if (!waiting && !reloadReady) return;
    const tick = () => {
      if (busy.current() || applying) return;
      try { if (sessionStorage.getItem(AUTO_KEY) === RUNNING_BUILD) return; sessionStorage.setItem(AUTO_KEY, RUNNING_BUILD); } catch { return; }
      void applyRef.current();
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => window.clearInterval(timer);
  }, [waiting, reloadReady, applying]);

  const apply = async () => {
    if (busy.current()) return;
    if (reloadReady) { window.location.reload(); return; }
    if (!waiting) return;
    setApplying(true); setNotice(''); setStage('applying');
    try {
      const release = await ask<Release>(waiting, 'PWA_VERSION');
      if (release.protocol !== PROTOCOL_VERSION && server) {
        const health = new URL(server); health.protocol = health.protocol === 'wss:' ? 'https:' : 'http:';
        health.pathname = '/health'; health.search = ''; health.hash = '';
        const request=requestSignal(10000);
        try{
          const response=await fetch(health,{cache:'no-store',signal:request.signal}).catch(()=>{throw new Error('No se pudo comprobar el servidor. Inténtalo de nuevo cuando haya conexión.');});
          if(!response.ok||(await response.json()).protocol!==release.protocol)throw new Error('La nueva versión aún no es compatible con el servidor. Puedes seguir con la actual.');
        }finally{request.dispose();}
      }
      if (busy.current()) { setApplying(false); return; }
      const result = await ask<{ applied: boolean }>(waiting, 'PWA_APPLY');
      if (!result.applied) throw new Error('Vuelve al lobby o cierra las otras ventanas para actualizar.');
    } catch (error) {
      setApplying(false); setStage('ready');
      setNotice(error instanceof Error ? error.message : 'No se pudo actualizar. Inténtalo con conexión.');
    }
  };
  applyRef.current = apply;
  if (isBusy()) return null;
  // Servidor más nuevo sin actualización todavía descargada: progreso o reintento manual.
  if (!waiting && !reloadReady) {
    if (serverNewer === null) return null;
    const step = stage === 'checking' ? 1 : stage === 'downloading' ? 2 : 0;
    return <aside className="pwa-update" role="status">
      <img src="./icons/icon-192.png" width="36" height="36" alt="" />
      <span>{stage === 'checking' ? 'Buscando la versión nueva…' : stage === 'downloading' ? 'Descargando la versión nueva…' : `El servidor ya usa la versión ${serverNewer}. La actualización aún no está disponible: vuelve a intentarlo en un minuto.`}
        {step > 0 && <progress max={4} value={step} aria-label="Progreso de la actualización" />}</span>
      {step === 0 && <button type="button" onClick={() => forceCheck.current()}>Buscar de nuevo</button>}
    </aside>;
  }
  const step = stage === 'applying' || applying ? 4 : 3;
  return <aside className="pwa-update" role="status">
    <img src="./icons/icon-192.png" width="36" height="36" alt="" />
    <span>{notice || (applying ? 'Aplicando la actualización… (se conservan tus ajustes, nombre y HUD)' : 'Nueva versión de Brothers Royale lista.')}
      {!notice && <progress max={4} value={step} aria-label="Progreso de la actualización" />}</span>
    <button type="button" disabled={applying} onClick={() => void apply()}>{applying ? 'Actualizando…' : 'Actualizar y jugar'}</button>
  </aside>;
}
