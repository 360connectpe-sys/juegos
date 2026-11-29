import { useId, useState, type ReactNode } from 'react';
import { CAMERA_MODE_LABEL, CAMERA_MODES, type CameraMode } from '@/engine/camera/cameraMath';
import { DEFAULT_SETTINGS, DEFAULT_VOLUME, SETTINGS_LIMITS, VOLUME_LIMITS, type GameSettings } from '@/game/settings';

interface Props {
  settings: GameSettings;
  quality: ReactNode;
  resolution?:ReactNode;
  canFullscreen: boolean;
  onChange(s: GameSettings): void;
  onEditHud(): void;
  onResetAll(): void;
  onFullscreen(): void;
  onClose(): void;
  onExit?(): void;
  /** Volumen de efectos 0..1 (se guarda aparte). */
  volume?: number;
  onVolume?(v: number): void;
  /** Fase 15.2: versión, build en ejecución, calidad efectiva y panel de diagnóstico. */
  info?: ReactNode;
}

const MODE_HELP: Record<CameraMode, string> = {
  isometric: 'Vista desde arriba en diagonal. La de siempre.',
  third: 'Detrás del personaje, sobre el hombro. Arrastra a la derecha (o usa el ratón) para mirar.',
  first: 'Desde los ojos del personaje. Tu personaje no se ve.',
};

/**
 * Ajustes del jugador. La perspectiva SOLO se elige aquí. Todo se guarda en
 * este dispositivo y se puede restablecer.
 */
export function SettingsPanel({ settings, quality, resolution, canFullscreen, onChange, onEditHud, onResetAll, onFullscreen, onClose, onExit, volume = DEFAULT_VOLUME, onVolume, info }: Props) {
  const ids = { look: useId(), aim: useId(), invert: useId(), assist: useId(), pickup: useId(), fov: useId(), aimMode: useId(), feed: useId() };
  const [confirmExit,setConfirmExit]=useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const set = (patch: Partial<GameSettings>) => onChange({ ...settings, ...patch });

  return (
    <div className="settings" role="dialog" aria-modal="true" aria-label="Ajustes">
      <div className="settings__card">
        <header className="settings__head">
          <h2>Ajustes</h2>
          <button type="button" className="net__btn" onClick={onClose}>
            Volver al juego
          </button>
        </header>

        <section className="settings__sec" aria-label="Perspectiva">
          <h3>Perspectiva</h3>
          <div className="seg" role="radiogroup" aria-label="Perspectiva">
            {CAMERA_MODES.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={settings.perspective === m} className={`seg__opt${settings.perspective === m ? ' is-on' : ''}`} onClick={() => set({ perspective: m })}>
                {CAMERA_MODE_LABEL[m]}
              </button>
            ))}
          </div>
          <p className="settings__help">{MODE_HELP[settings.perspective]}</p>
        </section>

        <section className="settings__sec" aria-label="Controles">
          <h3>Controles</h3>
          <div className="settings__row">
            <label htmlFor={ids.look}>Sensibilidad de cámara</label>
            <output htmlFor={ids.look}>×{settings.lookSensitivity.toFixed(2)}</output>
          </div>
          <input
            id={ids.look}
            type="range"
            min={SETTINGS_LIMITS.lookSensitivity.min}
            max={SETTINGS_LIMITS.lookSensitivity.max}
            step={SETTINGS_LIMITS.lookSensitivity.step}
            value={settings.lookSensitivity}
            onChange={(e) => set({ lookSensitivity: Number(e.target.value) })}
          />
          <div className="settings__row">
            <label htmlFor={ids.aim}>Sensibilidad al apuntar (mira x2)</label>
            <output htmlFor={ids.aim}>×{settings.aimSensitivity.toFixed(2)}</output>
          </div>
          <input
            id={ids.aim}
            type="range"
            min={SETTINGS_LIMITS.aimSensitivity.min}
            max={SETTINGS_LIMITS.aimSensitivity.max}
            step={SETTINGS_LIMITS.aimSensitivity.step}
            value={settings.aimSensitivity}
            onChange={(e) => set({ aimSensitivity: Number(e.target.value) })}
          />
          <label className="settings__check" htmlFor={ids.invert}>
            <input id={ids.invert} type="checkbox" checked={settings.invertY} onChange={(e) => set({ invertY: e.target.checked })} />
            <span>Invertir el eje vertical</span>
          </label>
          <div className="settings__row">
            <label htmlFor={ids.assist}>Asistencia de apuntado (táctil y mando)</label>
            <output htmlFor={ids.assist}>{settings.aimAssist <= 0 ? 'No' : `${Math.round(settings.aimAssist * 100)} %`}</output>
          </div>
          <input
            id={ids.assist}
            type="range"
            min={SETTINGS_LIMITS.aimAssist.min}
            max={SETTINGS_LIMITS.aimAssist.max}
            step={SETTINGS_LIMITS.aimAssist.step}
            value={settings.aimAssist}
            onChange={(e) => set({ aimAssist: Number(e.target.value) })}
          />
          <div className="settings__row">
            <label htmlFor={ids.aimMode}>Botón Apuntar (táctil)</label>
            <select id={ids.aimMode} value={settings.aimMode} onChange={(e) => set({ aimMode: e.target.value === 'hold' ? 'hold' : 'toggle' })}>
              <option value="toggle">Tocar para activar/desactivar</option>
              <option value="hold">Mantener pulsado</option>
            </select>
          </div>
          <div className="settings__row">
            <label htmlFor={ids.fov}>Campo de visión (1ª y 3ª persona)</label>
            <output htmlFor={ids.fov}>{settings.fov}°</output>
          </div>
          <input id={ids.fov} type="range" min={SETTINGS_LIMITS.fov.min} max={SETTINGS_LIMITS.fov.max} step={SETTINGS_LIMITS.fov.step} value={settings.fov} onChange={(e) => set({ fov: Number(e.target.value) })} />
          <button type="button" className="settings__mini" onClick={() => set({ fov: DEFAULT_SETTINGS.fov })} disabled={settings.fov === DEFAULT_SETTINGS.fov}>Campo de visión por defecto ({DEFAULT_SETTINGS.fov}°)</button>
          <label className="settings__check" htmlFor={ids.feed}>
            <input id={ids.feed} type="checkbox" checked={settings.killFeed} onChange={(e) => set({ killFeed: e.target.checked })} />
            <span>Historial de eliminaciones</span>
          </label>
          <label className="settings__check" htmlFor={ids.pickup}>
            <input id={ids.pickup} type="checkbox" checked={settings.autoPickup} onChange={(e) => set({ autoPickup: e.target.checked })} />
            <span>Recoger munición, madera y botiquines automáticamente</span>
          </label>
        </section>

        <section className="settings__sec" aria-label="Sonido">
          <h3>Sonido</h3>
          <div className="settings__row">
            <label htmlFor={`${ids.look}-vol`}>Volumen de efectos</label>
            <output htmlFor={`${ids.look}-vol`}>{Math.round(volume * 100)} %</output>
          </div>
          <input
            id={`${ids.look}-vol`}
            type="range"
            min={VOLUME_LIMITS.min}
            max={VOLUME_LIMITS.max}
            step={VOLUME_LIMITS.step}
            value={volume}
            onChange={(e) => onVolume?.(Number(e.target.value))}
          />
        </section>

        <section className="settings__sec" aria-label="Pantalla">
          <h3>Pantalla</h3>
          <div className="settings__row">
            <span>Calidad gráfica</span>
            {quality}
          </div>
          {resolution&&<div className="settings__row">{resolution}</div>}
          <div className="settings__buttons">
            <button type="button" className="net__btn net__btn--primary" onClick={onEditHud}>
              Editar HUD
            </button>
            {canFullscreen && (
              <button type="button" className="net__btn" onClick={onFullscreen}>
                Pantalla completa
              </button>
            )}
          </div>
        </section>

        {onExit && <section className="settings__sec" aria-label="Salir de la partida">
          {!confirmExit ? <button type="button" className="net__btn" onClick={()=>setConfirmExit(true)}>Menú principal</button>
            : <div className="settings__confirm" role="alert"><span>¿Salir de la partida? Se abandonará la sala actual.</span><button type="button" className="net__btn net__btn--danger" onClick={onExit}>Salir</button><button type="button" className="net__btn" onClick={()=>setConfirmExit(false)}>Cancelar</button></div>}
        </section>}
        <section className="settings__sec" aria-label="Restablecer">
          {!confirmReset ? (
            <button type="button" className="net__btn" onClick={() => setConfirmReset(true)}>
              Restablecer ajustes y HUD
            </button>
          ) : (
            <div className="settings__confirm" role="alert">
              <span>Se volverá a la perspectiva, sensibilidad y HUD de fábrica.</span>
              <button
                type="button"
                className="net__btn net__btn--danger"
                onClick={() => {
                  onResetAll();
                  setConfirmReset(false);
                }}
              >
                Restablecer
              </button>
              <button type="button" className="net__btn" onClick={() => setConfirmReset(false)}>
                Cancelar
              </button>
            </div>
          )}
        </section>
        {info}
      </div>
    </div>
  );
}
