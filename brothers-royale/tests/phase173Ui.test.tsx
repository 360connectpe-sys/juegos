// @vitest-environment jsdom
import {afterEach,it,expect,vi} from 'vitest';
import {cleanup,render,screen,fireEvent} from '@testing-library/react';
import {ResolutionToggle} from '@/ui/components/ResolutionToggle';
import {LoadingScreen} from '@/ui/components/LoadingScreen';
import {App} from '@/ui/App';
import {DeathScreen} from '@/ui/components/DeathScreen';
import {EventBus} from '@/core/EventBus';
import type {Game} from '@/game/Game';
import {Engine} from '@/engine/Engine';
vi.mock('@/engine/Engine',()=>({Engine:vi.fn(function(){throw new Error('Se requiere WebGL 2');})}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('17.3: permite cambiar las seis resoluciones sin modificar el HUD',()=>{const change=vi.fn();render(<ResolutionToggle initial="auto" onChange={change}/>);expect(screen.getAllByRole('option')).toHaveLength(6);fireEvent.change(screen.getByRole('combobox'),{target:{value:'240'}});expect(change).toHaveBeenCalledWith('240');});
it('17.3: el error ofrece reintento manual, sin recarga automática',()=>{const retry=vi.fn();render(<LoadingScreen progress={0} label="Inicio" error="WebGL 2 no disponible" hidden={false} onRetry={retry}/>);expect(screen.getByRole('alert').textContent).toContain('WebGL 2');fireEvent.click(screen.getByRole('button',{name:'Reintentar gráficos'}));expect(retry).toHaveBeenCalledTimes(1);});
it('17.3: reintentar construye de nuevo el motor y permanece recuperable si no hay WebGL 2',()=>{render(<App/>);expect(Engine).toHaveBeenCalledTimes(1);fireEvent.click(screen.getByRole('button',{name:'Reintentar gráficos'}));expect(Engine).toHaveBeenCalledTimes(2);expect(screen.getByRole('alert').textContent).toContain('WebGL 2');});

it('17.3: las acciones offline tienen espacio propio fuera del botón Ajustes',()=>{
 const game={currentVitals:{dead:false,respawnIn:0},battleUi:{round:{phase:'waiting'},offline:true},events:new EventBus(),startRound:vi.fn()} as unknown as Game;
 render(<DeathScreen game={game}/>);const start=screen.getByRole('button',{name:'Iniciar partida offline'});expect(start.closest('.battle-status--actions')).not.toBeNull();fireEvent.click(start);expect(game.startRound).toHaveBeenCalledTimes(1);
});
