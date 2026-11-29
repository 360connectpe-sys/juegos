import { Frontend, Results } from './components/Frontend';
import { loadProfile, saveProfile } from '@/game/profile';
import type { Profile } from '@shared/lobby/profile';
import type { RoundResult } from '@shared/battle/BattleRound';
import { useEffect, useRef, useState } from 'react';
import { Game } from '@/game/Game';
import type { InputDevice } from '@/game/input/sources';
import { detectQuality, loadSavedQuality, readDeviceInfo, readQualityOverride } from '@/engine/quality';
import { GraphicsNotice } from './components/GraphicsNotice';
import { canFullscreen, enterFullscreenLandscape, OrientationHint } from './components/OrientationHint';
import { SettingsPanel } from './components/SettingsPanel';
import { InteractPrompt } from './components/InteractPrompt';
import { HudEditor } from './hud/HudEditor';
import { HudSlot } from './hud/HudSlot';
import { loadHudLayout, resetHudLayout, saveHudLayout, type HudLayout } from './hud/layout';
import { INFO_WIDGETS, Minimap, renderInfoWidget } from './hud/widgets';
import { DeathScreen } from './components/DeathScreen';
import { loadSettings, loadVolume, resetSettings, saveSettings, saveVolume, type GameSettings } from '@/game/settings';
import { ResolutionToggle } from './components/ResolutionToggle';
import { QualityToggle } from './components/QualityToggle';
import { Hud } from './components/Hud';
import { OnlinePanel } from './components/OnlinePanel';
import { loadSavedName, readOnlineParams } from '@/net/config';
import { LoadingScreen } from './components/LoadingScreen';
import { TouchControls } from './components/TouchControls';
import { PwaUpdate, RUNNING_BUILD } from './components/PwaUpdate';
import { serverInfo } from '@/net/config';
import { DiagnosticsPanel, loadDiagnostics, saveDiagnostics } from './components/DiagnosticsPanel';
import { QUALITY_LABEL } from '@/engine/quality';
import { PROTOCOL_VERSION } from '@shared/protocol';

declare global {
  interface Window {
    __BR_GAME__?: Game;
  }
}

const HINT_MS = 10000;

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [progress, setProgress] = useState({ value: 0, label: 'Preparando la isla' });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt,setAttempt]=useState(0);
  const [isTouch] = useState(() => readDeviceInfo().isTouch);
  const [onlineParams] = useState(() => readOnlineParams(window.location.search, window.location, import.meta.env.VITE_SERVER_URL, loadSavedName()));
  const [device, setDevice] = useState<InputDevice>(() => (readDeviceInfo().isTouch ? 'touch' : 'keyboard'));
  const [hint, setHint] = useState(true);
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [hudLayout, setHudLayout] = useState<HudLayout>(() => loadHudLayout());
  const [volume, setVolume] = useState(() => loadVolume());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diag, setDiag] = useState(loadDiagnostics);
  const [mapOpen,setMapOpen]=useState(false);
  const [editingHud, setEditingHud] = useState(false);
  const [profile,setProfile]=useState(loadProfile);
  const [practice,setPractice]=useState(false);
  const [frontState,setFrontState]=useState<ReturnType<Game['getFrontendState']>|null>(null);
  const [result,setResult]=useState<RoundResult|null>(null);
  const dismissedResult=useRef('');
  const [netError,setNetError]=useState('');
  const phase=frontState?.battle?.phase;
  const online=frontState?.net==='connected'||frontState?.net==='reconnecting';
  const front=ready&&game&&(online?phase!=='running':!practice);
  useEffect(()=>{
    if(!game||!ready)return;
    const update=()=>{const state=game.getFrontendState();setFrontState(state);if(state.battle?.result&&(state.sessionKey+':'+state.battle.result.round)!==dismissedResult.current)setResult(state.battle.result);else if(state.battle?.phase==='running')setResult(null);};
    update();const timer=window.setInterval(update,200);
    const off=game.events.on('net',e=>setNetError(e.reason??''));
    return()=>{window.clearInterval(timer);off();};
  },[game,ready]);
  useEffect(()=>{game?.setPresentation(!!front||!!result);},[game,front,result]);
  const changeProfile=(p:Profile)=>{setProfile(p);saveProfile(p);if(p.name.trim())game?.updateProfile(p);};

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const info = readDeviceInfo();
    // Prioridad: ?q= de la URL > elección guardada del jugador > detección automática.
    const preference=readQualityOverride(window.location.search)??loadSavedQuality();
    const quality=detectQuality(info,preference);
    let g: Game;
    try {
      g = new Game(canvas,quality,info.isTouch?'touch':'keyboard',info.isTouch,!preference);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setGame(g);
    if (overlayRef.current) g.attachOverlay(overlayRef.current);
    if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('debug')) window.__BR_GAME__ = g;
    g.events.on('progress', (p) => setProgress(p));
    g.events.on('ready', () => setReady(true));
    g.events.on('error', (e) => setError(e.message));
    g.events.on('device', (d) => {
      setDevice(d);
      setHint(true);
    });
    g.init()
      .then(() => {
        // ?online&server=…&name=…&code=… conecta al cargar (útil para pruebas y enlaces de sala).
        if (onlineParams.auto) void g.goOnline({ url: onlineParams.server, name: onlineParams.name || 'Jugador', skin:loadProfile().skin, code: onlineParams.code });
      })
      .catch(() => undefined);
    return () => {
      if (window.__BR_GAME__ === g) delete window.__BR_GAME__;
      g.dispose();
      setGame(null);
    };
  }, [attempt]);

  // Ajustes → juego (perspectiva y sensibilidades). Solo cambian la vista y la entrada.
  useEffect(() => {
    if (!game || !ready) return;
    game.setCameraMode(settings.perspective);
    game.setLookSettings({ camera: settings.lookSensitivity, aim: settings.aimSensitivity, invertY: settings.invertY });
    game.setAssists(settings.aimAssist, settings.autoPickup);
    game.setViewSettings({ fov: settings.fov, aimMode: settings.aimMode, killFeed: settings.killFeed });
  }, [game, ready, settings]);

  useEffect(() => {
    game?.setVolume(volume);
  }, [game, volume]);

  // Con Ajustes o el editor abiertos, el personaje no se mueve y el ratón se suelta.
  useEffect(() => {
    const paused = settingsOpen || editingHud || mapOpen || !!front || !!result;
    game?.setInputSuspended(paused);
    if (paused && document.pointerLockElement) document.exitPointerLock?.();
  }, [game, settingsOpen, editingHud, mapOpen, front, result]);

  const updateSettings = (s: GameSettings) => {
    setSettings(s);
    saveSettings(s);
  };

  // Clic en el juego (3ª/1ª persona, con ratón): bloquear el puntero para mirar.
  const onCanvasClick = () => {
    if (isTouch || settings.perspective === 'isometric' || document.pointerLockElement) return;
    const c = canvasRef.current as (HTMLCanvasElement & { requestPointerLock?: () => Promise<void> | void }) | null;
    void Promise.resolve(c?.requestPointerLock?.()).catch(() => undefined);
  };

  // La ayuda se oculta sola al rato.
  useEffect(() => {
    if (!ready || !hint) return;
    const t = window.setTimeout(() => setHint(false), HINT_MS);
    return () => window.clearTimeout(t);
  }, [ready, hint, device]);

  useEffect(()=>{if(front||result)setMapOpen(false);},[front,result]);
  const playing=!front&&!result;
  const showTouch = playing && ready && game && (isTouch || device === 'touch') && device !== 'gamepad';

  return (
    <main className="app">
      <PwaUpdate server={onlineParams.server} isBusy={() => {
        const live = game?.getFrontendState();
        return !ready || editingHud || settingsOpen || mapOpen || live?.net === 'connecting' || live?.net === 'reconnecting'
          || live?.battle?.phase === 'countdown' || live?.battle?.phase === 'running' || (playing && !result);
      }} />
      {ready && game && diag && <DiagnosticsPanel game={game} />}
      <canvas ref={canvasRef} className="app__canvas" aria-label="Escena del juego" onClick={onCanvasClick} onContextMenu={(e) => e.preventDefault()} />
      <div ref={overlayRef} className="app__combat" />
      {ready && game && !editingHud && playing && (
        <div className="hud-safe hud-safe--info" aria-label="Estado del jugador">
          {INFO_WIDGETS.map((id) => (
            <HudSlot key={id} id={id} layout={hudLayout[id]} interactive={id === 'buildRotate' || id === 'minimap' || id === 'construction' || id === 'inventory'}>
              {renderInfoWidget(id, game, false, ()=>setMapOpen(true))}
            </HudSlot>
          ))}
        </div>
      )}
      {ready && game && playing && (
        <Hud
          events={game.events}
          device={device}
          showHint={hint && !settingsOpen && !editingHud}
          mode={settings.perspective}
          quality={
            <button type="button" className="gear" aria-label="Ajustes" onClick={() => setSettingsOpen(true)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.2 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5ZM13 15.5A3.5 3.5 0 1 1 13 8.5a3.5 3.5 0 0 1 0 7Z" />
              </svg>
              <span>Ajustes</span>
            </button>
          }
          // La salida de partida está en Ajustes, con confirmación.
          online={playing ? undefined :
            <OnlinePanel
              events={game.events}
              initial={onlineParams}
              onConnect={(req) => void game.goOnline(req)}
              onDisconnect={() => game.goOffline()}
            />
          }
        />
      )}
      {showTouch && !editingHud && !settingsOpen && !mapOpen && <TouchControls touch={game.input.touch} layout={hudLayout} mode={settings.perspective} game={game} />}
      {ready && game && !editingHud && playing && <DeathScreen game={game} />}
      {front&&game&&!result&&!editingHud&&<Frontend game={game} profile={profile} lobby={frontState?.lobby} localId={frontState?.localId??''} countdown={frontState?.battle?.countdown} server={onlineParams.server} error={frontState?.error||netError} busy={frontState?.net==='connecting'||frontState?.net==='reconnecting'} onProfile={changeProfile} onSettings={()=>setSettingsOpen(true)} onConnect={req=>{setNetError('');void game.goOnline(req);}} onPractice={()=>{setPractice(true);game.updateProfile(profile);}} onLeave={()=>{game.goOffline();setPractice(false);}}/>}
      {ready&&game&&result&&<Results result={result} localId={frontState?.localId??''} busy={frontState?.net==='reconnecting'} onLobby={()=>{if(!game.returnToLobby())return;dismissedResult.current=(frontState?.sessionKey??'')+':'+result.round;setResult(null);setPractice(false);}} onRematch={()=>{if(!game.rematch())return;dismissedResult.current=(frontState?.sessionKey??'')+':'+result.round;setResult(null);if(!online)setPractice(true);}}/>}
      {ready && game && mapOpen && playing && <div className="full-map" role="dialog" aria-modal="true" aria-label="Mapa completo" onKeyDown={e=>{if(e.key==='Escape')setMapOpen(false);}}>
        <div className="full-map__card"><header><b>Mapa</b><span>Toca para marcar destino · hasta 3</span><button type="button" autoFocus onClick={()=>setMapOpen(false)}>Volver</button></header>
        <Minimap game={game} expanded/><footer><span>▲ Tú · morado: tormenta · blanco: siguiente zona · dorado: destino</span><button type="button" onClick={()=>game.clearMapMarkers()}>Borrar destinos</button></footer></div>
      </div>}
      {ready && game && settingsOpen && !editingHud && (
        <SettingsPanel
          settings={settings}
          quality={<QualityToggle events={game.events} initial={game.qualityTier} onChange={(t) => game.setQuality(t)} />}
          resolution={<ResolutionToggle initial={game.resolutionMode} onChange={m=>game.setResolution(m)}/>}
          canFullscreen={canFullscreen()}
          onChange={updateSettings}
          volume={volume}
          onVolume={(v) => {
            setVolume(v);
            saveVolume(v);
          }}
          onEditHud={() => setEditingHud(true)}
          onFullscreen={() => void enterFullscreenLandscape()}
          onResetAll={() => {
            const s = resetSettings();
            setSettings(s);
            setHudLayout(resetHudLayout());
          }}
          onClose={() => setSettingsOpen(false)}
          onExit={playing?()=>{game.returnToMenu();setPractice(false);setSettingsOpen(false);setMapOpen(false);}:undefined}
          info={<section className="settings__sec settings__info" aria-label="Información">
            <h3>Información</h3>
            <p className="settings__help">Cliente: protocolo v{PROTOCOL_VERSION} · build <code>{RUNNING_BUILD}</code></p>
            <p className="settings__help">Servidor: {serverInfo.protocol === null ? 'sin comprobar' : `protocolo v${serverInfo.protocol}${serverInfo.protocol === PROTOCOL_VERSION ? ' · compatible' : ' · distinto (se actualizará en el lobby)'}`}</p>
            <p className="settings__help">Calidad efectiva: {QUALITY_LABEL[game.qualityState.effective]}{game.qualityState.automatic ? ' (bajada automática por rendimiento; se recupera sola)' : ''}</p>
            <label className="settings__check"><input type="checkbox" checked={diag} onChange={(e) => { setDiag(e.target.checked); saveDiagnostics(e.target.checked); }} /> Panel de diagnóstico</label>
          </section>}
        />
      )}
      {ready && game && editingHud && (
        <HudEditor
          initial={hudLayout}
          game={game}
          isTouch={isTouch}
          onCancel={() => setEditingHud(false)}
          onSave={(l) => {
            setHudLayout(l);
            saveHudLayout(l);
            setEditingHud(false);
          }}
        />
      )}
      {ready && game && playing && !settingsOpen && !editingHud && !mapOpen && <InteractPrompt game={game} device={device} />}
      {ready && game && <GraphicsNotice events={game.events} />}
      {ready && isTouch && <OrientationHint />}
      <LoadingScreen progress={progress.value} label={progress.label} error={error} hidden={ready} onRetry={()=>{setError(null);setReady(false);setProgress({value:0,label:'Reintentando gráficos'});setAttempt(n=>n+1);}} />
    </main>
  );
}
