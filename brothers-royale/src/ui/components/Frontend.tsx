import { useEffect, useState, type FormEvent } from 'react';
import type { Game, OnlineRequest } from '@/game/Game';
import type { LobbySnapshot } from '@shared/lobby/LobbyState';
import { SHIRTS, type Profile } from '@shared/lobby/profile';
import { isRoomCode, sanitizeName, sanitizeRoomCode } from '@shared/session';
import { checkServerUrl, serverInfo } from '@/net/config';
import { PROTOCOL_VERSION } from '@shared/protocol';
import { RUNNING_BUILD } from './PwaUpdate';
import type { RoundResult } from '@shared/battle/BattleRound';
import { Logo } from './Logo';

interface Props {
  game:Game;profile:Profile;lobby?:LobbySnapshot;localId:string;countdown?:number;server:string;error?:string;busy:boolean;
  onProfile(p:Profile):void;onConnect(r:OnlineRequest):void;onPractice():void;onSettings():void;onLeave():void;
}
export function Frontend({game,profile,lobby,localId,countdown,server:initialServer,error,busy,onProfile,onConnect,onPractice,onSettings,onLeave}:Props){
  const [editingSkin,setEditingSkin]=useState(false);
  const [form,setForm]=useState<'create'|'join'|null>(null);
  const [visibility,setVisibility]=useState<'private'|'public'>('private');
  const [code,setCode]=useState(''),[server,setServer]=useState(initialServer),[localError,setError]=useState('');
  const me=lobby?.players.find(p=>p.id===localId),host=lobby?.host===localId;
  const waiting=!lobby||lobby.phase==='waiting';
  const submit=(e:FormEvent)=>{
    e.preventDefault();const issue=checkServerUrl(server.trim(),window.location.protocol);
    if(issue){setError(issue);return;}
    if(form==='join'&&!isRoomCode(sanitizeRoomCode(code))){setError(code?'El código de sala tiene 6 dígitos':'Escribe el código de la sala');return;}
    setError('');onConnect({url:server.trim(),name:sanitizeName(profile.name)||'Jugador',skin:profile.skin,mode:form??'quick',visibility,code:sanitizeRoomCode(code)});
  };
  // Fase 17.1: estado del servidor (protocolo comprobado en el lobby) y versión, discretos.
  const [srv,setSrv]=useState(serverInfo.protocol);
  useEffect(()=>{const t=window.setInterval(()=>setSrv(serverInfo.protocol),3000);return()=>window.clearInterval(t);},[]);
  const status=busy?'Conectando…':srv===null?'Servidor sin comprobar':srv===PROTOCOL_VERSION?'Servidor listo':'Actualizando versión…';
  const statusKind=busy?'busy':srv===null?'idle':srv===PROTOCOL_VERSION?'ok':'warn';
  const [customOpen,setCustomOpen]=useState(true);
  const quick=()=>{const issue=checkServerUrl(server.trim(),window.location.protocol);if(issue){setError(issue);setForm('join');return;}setError('');onConnect({url:server.trim(),name:sanitizeName(profile.name)||'Jugador',skin:profile.skin,mode:'quick',code:''});};
  const share=async()=>{if(!lobby?.code)return;const text=`Únete a mi sala de Brothers Royale: ${lobby.code}`;try{if(navigator.share){await navigator.share({text});return;}}catch{/* cancelado */}try{await navigator.clipboard.writeText(lobby.code);setCopied(true);window.setTimeout(()=>setCopied(false),1600);}catch{/* sin portapapeles */}};
  const [copied,setCopied]=useState(false);
  return <section className="front front17" aria-label={lobby?'Lobby de sala':'Pantalla principal'}>
    <div className="front17__bg" aria-hidden="true"><i/><i/><i/></div>
    <header className="front17__top">
      <Logo/>
      <div className="front17__topright">
        <span className={`front17__status is-${statusKind}`} role="status"><i aria-hidden="true"/>{status}</span>
        <button className="front17__icon" onClick={onSettings} aria-label="Ajustes"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8.4 4.6-.1-2.2 2-1.6-2-3.4-2.4.9a7.7 7.7 0 0 0-1.9-1.1L15.6 3h-4l-.4 2.6a7.7 7.7 0 0 0-1.9 1.1l-2.4-.9-2 3.4 2 1.6a7 7 0 0 0 0 2.2l-2 1.6 2 3.4 2.4-.9c.6.5 1.2.8 1.9 1.1l.4 2.6h4l.4-2.6c.7-.3 1.3-.6 1.9-1.1l2.4.9 2-3.4Z"/></svg></button>
      </div>
    </header>
    <div className="front17__left front__left">
      <p className="front__eyebrow">{lobby?'PUNTO DE ENCUENTRO':'8 JUGADORES · 3 VIDAS · UNA VICTORIA'}</p>
      <h2>{lobby?'Prepara la partida.':'Entra a la isla.'}</h2>
      <label className="front__name">Tu nombre<input value={profile.name} maxLength={16} autoComplete="nickname" disabled={!waiting||busy} onChange={e=>onProfile({...profile,name:e.target.value})} onBlur={()=>onProfile({...profile,name:sanitizeName(profile.name)||'Jugador'})}/></label>
      {!lobby?<div className="front__actions front17__actions">
        <button className="front17__play" disabled={busy} onClick={quick}><b>JUGAR</b><small>Partida pública</small></button>
        <div className="front17__row">
          <button className="front__primary" disabled={busy} onClick={()=>setForm('create')}>Crear sala</button>
          <button disabled={busy} onClick={()=>setForm('join')}>Entrar a sala</button>
        </div>
        <button className="front17__ghost" onClick={onPractice} disabled={busy}>Practicar sin conexión</button>
      </div>:<div className="front__actions front17__actions">
        {lobby.phase==='waiting'&&(host?<button className="front17__play" onClick={()=>game.startRound()} disabled={busy||!lobby.canStart}><b>Iniciar partida</b></button>:<button className="front17__play" aria-pressed={me?.ready??false} disabled={busy} onClick={()=>game.lobbyReady(!me?.ready)}><b>{me?.ready?'Cancelar listo':'Listo'}</b></button>)}
        {lobby.phase==='countdown'&&<p role="status" className="front17__count">Empieza en {Math.ceil(countdown||10)} s</p>}
        {host&&lobby.phase==='waiting'&&!lobby.canStart&&<p className="front__note">Mínimo 2 jugadores. Todos los participantes deben estar listos.</p>}
        <button className="front17__ghost" onClick={onLeave}>Salir de la sala</button>
      </div>}
      {(error||localError)&&<p className="front__error" role="alert">{localError||error}</p>}
      {busy&&<p role="status" className="front__note">Conectando a la sala…</p>}
    </div>
    <div className="front17__stage" aria-hidden="true"><div className="front17__platform"/></div>
    <span className="front__character-name front17__name">{me?.name||profile.name||'Jugador'}</span>
    <aside className="front__right front17__right">
      {lobby&&<div className="room-card">
        <div className="room-card__heading"><span>{lobby.code?'SALA PRIVADA':'SALA PÚBLICA'}</span><strong>{lobby.players.length}/8</strong></div>
        {lobby.code&&<div className="room-card__share"><p className="room-card__code" aria-label="Código de sala">{lobby.code}</p><button type="button" onClick={()=>void share()} aria-label="Copiar o compartir el código">{copied?'Copiado':'Compartir'}</button></div>}
        <ul aria-label="Jugadores de la sala">{lobby.players.map(p=><li key={p.id}>
          <i style={{background:SHIRTS[p.skin]?.[1]}} aria-hidden="true"/>
          <span>{p.name}{p.id===localId?' · tú':''}<small>{p.id===lobby.host?'Anfitrión':!p.connected?'Reconectando…':!p.loaded?'Cargando…':p.ready?'Listo':'Preparándose'}</small></span>
          {p.connected&&p.loaded&&(p.ready||p.id===lobby.host)&&<b aria-label="Listo">✓</b>}
        </li>)}</ul>
      </div>}
      {lobby&&<button className="front__custom-toggle" onClick={()=>setEditingSkin(!editingSkin)} disabled={!waiting}>{editingSkin?'Cerrar personalización':'Personalizar'}</button>}
      {!lobby&&<button className="front__custom-toggle" onClick={()=>setCustomOpen(o=>!o)} aria-expanded={customOpen}>Personalizar</button>}
      {((!lobby&&customOpen)||editingSkin)&&<fieldset className="front__skins" disabled={!waiting||busy}><legend>PERSONALIZACIÓN · POLO</legend><p>{SHIRTS[profile.skin]?.[0]}</p><div>{SHIRTS.map(([name,color],skin)=><button key={name} type="button" aria-label={`Polo ${name}`} aria-pressed={profile.skin===skin} style={{background:color}} onClick={()=>onProfile({...profile,skin})}/>)}</div><small>Tu estilo. Las mismas posibilidades.</small></fieldset>}
    </aside>
    {form&&!lobby&&<div className="front__modal" role="dialog" aria-modal="true" aria-label={form==='create'?'Crear sala':'Entrar a sala'}><form onSubmit={submit}>
      <h2>{form==='create'?'Crear sala':'Entrar a sala'}</h2>
      <div className="front__modal-body">
        {form==='create'?<fieldset><legend>Visibilidad</legend><label><input type="radio" name="visibility" checked={visibility==='private'} onChange={()=>setVisibility('private')}/>Privada · código de 6 dígitos</label><label><input type="radio" name="visibility" checked={visibility==='public'} onChange={()=>setVisibility('public')}/>Pública · abierta a jugadores</label></fieldset>
          :<label>Código de sala<input autoFocus value={code} inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code" maxLength={12} placeholder="000000" onChange={e=>setCode(sanitizeRoomCode(e.target.value))} onPaste={e=>{e.preventDefault();setCode(sanitizeRoomCode(e.clipboardData.getData('text')));}}/></label>}
        <details><summary>Conexión</summary><label>Servidor<input value={server} onChange={e=>setServer(e.target.value)} inputMode="url" spellCheck={false}/></label></details>
        {(localError||error)&&<p role="alert">{localError||error}</p>}
      </div>
      <div className="front__modal-actions">
        <button className="front__primary" disabled={busy}>{busy?'Conectando…':form==='create'?'Crear y entrar':'Entrar'}</button>
        {form==='join'&&<button type="button" disabled={busy} onClick={()=>{const issue=checkServerUrl(server,window.location.protocol);if(issue)setError(issue);else onConnect({url:server,name:profile.name,skin:profile.skin,mode:'quick',code:''});}}>Buscar sala pública</button>}
        <button type="button" disabled={busy} onClick={()=>{setForm(null);setError('');}}>Cancelar</button>
      </div>
    </form></div>}
    <footer className="front__footer front17__footer">BROTHERS ROYALE <span>v{PROTOCOL_VERSION} · build {RUNNING_BUILD}</span></footer>
  </section>;
}
export function Results({result,localId,onLobby,onRematch,busy=false}:{result:RoundResult;busy?:boolean;localId:string;onLobby():void;onRematch():void}){
  const mine=result.scores.find(p=>p.id===localId),winner=result.winners.map(id=>result.scores.find(p=>p.id===id)?.name??id).join(', ');
  const seconds=Math.floor(mine?.survivalSeconds??result.elapsed);
  const stats=[['Posición',mine?`#${mine.position??'—'}`:'Espectador'],['Eliminaciones',mine?.eliminations??0],['Muertes',mine?.deaths??0],['Daño causado',Math.round(mine?.damageDealt??0)],['Precisión',`${(mine?.accuracy??0).toFixed(1)} %`],['Madera recolectada',mine?.woodCollected??0],['Estructuras construidas',mine?.structuresBuilt??0],['Tiempo de supervivencia',`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`]];
  return <section className="results" aria-label="Resultado de la partida"><Logo/><p className="front__eyebrow">PARTIDA COMPLETADA</p><h2>{result.winners.length===1?`Ganador: ${winner}`:'Empate'}</h2>
    <p>{mine?`Bien jugado, ${mine.name}. Cada partida cuenta.`:'Has observado esta partida.'}</p>
    <dl>{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {busy&&<p role="status">Reconectando… Tus resultados están conservados.</p>}<div className="results__actions"><button className="front__primary" disabled={busy} onClick={onRematch}>Jugar otra vez</button><button disabled={busy} onClick={onLobby}>Volver al lobby</button></div>
  </section>;
}
