import { NameTags } from './entities/NameTags';
import type { Profile } from '@shared/lobby/profile';
import { loadProfile } from './profile';
import type { RoundSnapshot } from '@shared/battle/BattleRound';
import { StormView } from './world/StormView';
import { AirView } from './world/AirView';
import { SupplyView } from './world/SupplyView';
import { SUPPLY, supplyHeight } from '@shared/battle/supply';
import { ZombieView } from './world/ZombieView';
import { ZOMBIE_PREFIX, type PublicZombie } from '@/physics/ZombieDirector';
import { ZOMBIE } from '@shared/zombies/zombieAi';
import { contains } from '@shared/battle/zone';
import { BuildingWorld } from '@/physics/BuildingWorld';
import { BuildingView } from './world/BuildingView';
import { BUILD_KINDS, planBuild, type BuildKind, type BuildRequest } from '@shared/building/BuildingState';
import { EventBus } from '@/core/EventBus';
import { Engine } from '@/engine/Engine';
import { FixedStepLoop } from '@/engine/FixedStepLoop';
import { Lighting } from '@/engine/Lighting';
import type { ContextStatus } from '@/engine/ContextLossMonitor';
import type {ResolutionMode} from '@/engine/resolution';
import { buildQuality, saveQuality, lowerTier, upperTier, minimalGraphics, type QualitySettings, type QualityTier } from '@/engine/quality';
import type { GameSession } from '@/net/GameSession';
import { OfflineSession } from '@/net/OfflineSession';
// Solo tipos: el SDK de Colyseus se descarga cuando el jugador pide jugar en línea.
import type { OnlineInfo, OnlineSession, OnlineStatus } from '@/net/OnlineSession';
import { loadRapier, PhysicsWorld } from '@/physics/PhysicsWorld';
import { SIMULATION } from '@shared/constants';
import type { InsideState } from '@shared/world/prefab';
import { worldColliders } from '@shared/world/colliders';
import { buildSlots, generateWorldLayout, type WorldLayout } from '@shared/world/layout';
import { terrainHeight } from '@shared/world/terrain';
import { Color, PerspectiveCamera, Frustum, Matrix4, Sphere, type Group, type Object3D } from 'three';
import { BlobShadows, disposeAvatarResources, PlayerAvatar } from './entities/PlayerAvatar';
import { Vector3 } from 'three';
import { AIM_ASSIST, aimAssistFactor } from './combat/aimAssist';
import { DiagLog } from './diagLog';
import { impactMaterial } from './combat/impactMaterial';
import type { InventoryOp } from '@shared/match/MatchState';
import { moveToWorld, type CameraMode } from '@/engine/camera/cameraMath';
import { CameraController } from './camera/CameraController';
import type { LookSettings, SampleContext } from './input/InputManager';
import { Buttons, type Vec2 } from '@shared/types';
import { InputManager } from './input/InputManager';
import type { InputDevice } from './input/sources';
import { createStaticPrefabBatch, InteriorBatch, MergedInteriors, PrefabView } from './world/PrefabView';
import { ChestView, PickupView } from './world/Loot';
import type { ClientMatchEvent } from '@/net/MatchView';
import { addItem, type Inventory } from '@shared/inventory';
import { itemName, isWeapon } from '@shared/items';
import { findTarget, type InteractTarget, type NoticeCode } from '@shared/match/MatchState';
import { createTerrainMesh, createWater } from './world/Terrain';
import { createRocksAndBushes } from './world/Trees';
import { CombatFx } from './combat/CombatFx';
import { CombatOverlay } from './combat/CombatOverlay';
import { LocalWeapon } from './combat/LocalWeapon';
import { SoundFx, type SoundName } from './combat/SoundFx';
import { GRIP_IN_ARM, heldKey, InstancedHeldItems, MUZZLE, WeaponBatch, type HeldItemsRenderer, type HeldKind } from './combat/WeaponModels';
import type { ClientCombatEvent } from '@/net/CombatView';
import { fullVitals } from '@/net/CombatView';
import type { Vitals } from '@shared/combat/CombatState';
import { packGear, unpackGear } from '@shared/combat/gear';
import { applySpread, rayHead, rayHitbox } from '@shared/combat/hitscan';
import { AIM_PITCH_LIMIT, directionFromAim, EYE_HEIGHT, MELEE, rarityOf, WEAPON_STATS } from '@shared/combat/weapons';
import { createRng } from '@shared/random';
import { wrapAngle } from '@shared/math';
import type { PlayerInput } from '@shared/types';
import { createTrees } from './world/Trees';

export interface GameStats {
  fps: number;
  frameMs: number;
  worstMs: number;
  /** CPU por frame (lógica + envío a GPU), ms. */
  cpuMs: number;
  refreshHz: number;
  tier: QualitySettings['tier'];
  pixelRatio: number;
  drawCalls: number;
  triangles: number;
  tick: number;
}

export type NetStatus = 'offline' | OnlineStatus;

export interface NetEvent extends Partial<Omit<OnlineInfo, 'status'>> {
  status: NetStatus;
}

export interface OnlineRequest {
  url: string;
  name: string;
  code?: string;
  skin?:number;
  mode?:'create'|'join'|'quick';
  visibility?:'private'|'public';
}

/** Objetivo de interacción cercano (para el botón Abrir / Recoger). */
export interface InteractInfo {
  type: 'chest' | 'pickup';
  id: number;
  /** Texto del botón: "Abrir" o "Recoger". */
  action: string;
  /** Qué es: "Cofre", "Escopeta rara"… */
  label: string;
}

/** Entrada del registro de bajas visible (killfeed). */
export interface KillFeedEntry {
  killer: string;
  victim: string;
  weapon: string;
  /** La baja la hizo el jugador local / el eliminado es el jugador local. */
  mine: boolean;
  me: boolean;
}

export type GameEvents = {
  vitals: Vitals;
  killfeed: KillFeedEntry;
  /** Te eliminó… (nombre de quien lo hizo). */
  eliminated: { by: string };
  net: NetEvent;
  camera: CameraMode;
  inventory: Inventory;
  interact: InteractInfo | null;
  notice: NoticeCode;
  /** Estado del contexto WebGL (pérdida/recuperación). */
  graphics: ContextStatus;
  quality: QualityTier;
  progress: { value: number; label: string };
  ready: undefined;
  stats: GameStats;
  device: InputDevice;
  error: { message: string };
};

/** Orquestador: une motor, física, mundo, sesión, entrada y cámara. */
/** Fase 17: cargador (cubo oscuro) en la mano izquierda y en la vista de 1ª persona. */
const MAG_COLOR = new Color('#2b2d33');
const MAG_IN_HAND = new Matrix4().makeTranslation(0, -0.62, 0.06).multiply(new Matrix4().makeScale(0.06, 0.15, 0.09));
const MAG_VIEW_SCALE = new Matrix4().makeScale(0.05, 0.12, 0.07);

export class Game {
  private prevLocalLoco = '';
  private readonly camDir = new Vector3();
  private readonly zombieStepT = new Map<number, number>();
  private readonly magM = new Matrix4();
  private readonly mRot = new Matrix4();
  readonly events = new EventBus<GameEvents>();
  readonly input: InputManager;
  private readonly engine: Engine;
  private lighting!: Lighting;
  private physics: PhysicsWorld | null = null;
  private session: GameSession | null = null;
  private buildingWorld: BuildingWorld | null = null;
  private buildingView: BuildingView | null = null;
  private stormView: StormView | null = null;
  private airView: AirView | null = null;
  private zombieView: ZombieView | null = null;
  private supplyView: SupplyView | null = null;
  private wasAloft = false;
  private lastInvTotal = -1;
  private correctionSerial = 0;
  /** Fase 16 (diagnóstico): personajes remotos con animación calculada en el último frame. */
  private animatedCount = 0;
  private lastWood = -1;
  /** Madera propia; al subir (talar o botín) suena el golpe de madera (fase 15, H7). */
  private currentWood(): number {
    const w = this.buildingWorld?.state.wood.get(this.session?.localPlayerId ?? '') ?? 0;
    if (this.lastWood >= 0 && w > this.lastWood) this.sound.play('chop');
    this.lastWood = w;
    return w;
  }
  private zombieSeen: readonly PublicZombie[] | null = null;
  private readonly zombieAnim = new Map<number, number>();
  /** Zombi al que se apunta (número) para la barra de salud. */
  private aimZombie: number | null = null;
  private readonly airFocus = new Vector3();
  private spectatedId: string | null = null;
  private buildOpen = false;
  private buildKind: BuildKind = 'wall';
  private buildRotation = 0;
  private buildSlots: ReturnType<typeof buildSlots> | null = null;
  private buildLevel = 0;
  private buildHeld = false;
  /** Pieza mantenida con un botón directo (vista previa hasta soltar) o null. */
  private buildHold: BuildKind | null = null;
  private buildFireHeld = false;
  private buildCandidate: BuildRequest | null = null;
  private buildValid = false;
  private avatar: PlayerAvatar | null = null;
  private readonly remotes = new Map<string, PlayerAvatar>();
  private fallbackReason: string | null = null;
  private connecting = false;
  private connectionAbort: AbortController | null = null;
  private loop: FixedStepLoop | null = null;
  private layout: WorldLayout | null = null;
  private readonly structures: PrefabView[] = [];
  /** Objetos que proyectan sombra en calidad Normal (se activan/desactivan en vivo). */
  private readonly shadowCasters: Object3D[] = [];
  private readonly blobs = new BlobShadows();
  private readonly seenRemotes = new Set<string>();
  private readonly frustum = new Frustum();
  private readonly projScreen = new Matrix4();
  private readonly cullSphere = new Sphere();
  /** Cámaras (isométrica / 3ª / 1ª persona). Se crea con la física (colisión de cámara). */
  private cameras: CameraController | null = null;
  private pendingMode: CameraMode = 'isometric';
  /** Entrada en pausa (Ajustes o editor de HUD abiertos): el personaje no se mueve. */
  private inputSuspended = false;
  private readonly sampleCtx: SampleContext = {
    toWorld: (sx, sy) => moveToWorld(sx, sy, this.cameras?.mode ?? 'isometric', this.cameras?.yaw ?? 0),
    cameraYaw: null,
    alwaysAim: false,
    mouseAim: null,
  };
  private readonly projected = new Vector3();
  private readonly mouseAimVec: Vec2 = { x: 0, y: 0 };
  private chestView: ChestView | null = null;
  private readonly pickupView = new PickupView();
  private interactKey = '';
  // --- Combate (fase 6): solo vista, sonido y predicción visual ---------------
  /** Lo que llevan en la mano: se aloja en el lote de edificios al crear el mundo. */
  private weapons: HeldItemsRenderer = new WeaponBatch();
  private readonly fx = new CombatFx();
  readonly sound = new SoundFx();
  private readonly nameTags=typeof document==='undefined'?null:new NameTags();
  private readonly overlay: CombatOverlay | null = typeof document === 'undefined' ? null : new CombatOverlay();
  private readonly localWeapon = new LocalWeapon();
  private vitals: Vitals = fullVitals();
  private readonly fxRng = createRng(0xf00d);
  /** Matriz de lo que lleva en la mano cada avatar (para la boca del cañón). */
  private readonly heldMatrix = new Map<string, Matrix4>();
  private readonly mTmp = new Matrix4();
  private readonly vTmp = new Vector3();
  private readonly viewmodel = new Matrix4();
  private kickBack = 0;
  private lastAiming = false;
  private statsTimer = 0;
  private disposed = false;
  private presentation=false;
  private readonly lobbyCamera=new PerspectiveCamera(34,1,.1,180);
  private localColor=0;
  private sessionSerial=0;
  private readonly remoteColors=new Map<string,number>();

  constructor(
    canvas: HTMLCanvasElement,
    private quality: QualitySettings,
    initialDevice: InputDevice = 'keyboard',
    private readonly isTouch = initialDevice === 'touch',
    recommendGraphics=false,
  ) {
    this.engine = new Engine(canvas,quality,recommendGraphics);
    this.quality=quality=this.engine.quality??quality;
    // Fase 15: si Normal no rinde ni con la resolución mínima, pasa a Baja (solo si el
    // jugador no eligió calidad a mano; podrá volver a Normal en Ajustes).
    // Fase 15.2: la bajada automática es solo la calidad EFECTIVA de esta sesión; la elegida (la
    // guardada) no cambia, y se recupera sola cuando el rendimiento vuelve a ser holgado.
    this.selectedTier = quality.tier;
    this.engine.onSlowDevice = () => { const next=lowerTier(this.quality.tier);if(next!==this.quality.tier)this.applyQuality(next,true); };
    this.engine.onRecovered = () => { if (this.engine.autoReduced) {const next=upperTier(this.quality.tier);this.applyQuality(next,next!==this.selectedTier);} };
    this.engine.onContextChange = (s) => this.events.emit('graphics', s);
    this.blobs.visible = quality.blobShadows;
    this.engine.scene.add(this.blobs.mesh);
    this.input = new InputManager(window, undefined, initialDevice);
    this.input.onDeviceChange = (d) => this.events.emit('device', d);
    this.engine.scene.add(this.fx.mesh);
  }

  /** Capa DOM del combate (mira, números de daño) sobre el lienzo. */
  attachOverlay(parent: HTMLElement): void {
    this.overlay?.attach(parent);
    if(this.nameTags)parent.append(this.nameTags.root);
  }

  setVolume(v: number): void {
    this.sound.volume = v;
  }

  async init(): Promise<void> {
    const report = (value: number, label: string) => this.events.emit('progress', { value, label });
    try {
      report(0.1, 'Preparando la isla');
      this.lighting = new Lighting(this.engine.scene, this.quality);
      // La calidad solo cambia el render: todos ven y chocan con los mismos árboles.
      const layout = generateWorldLayout();
      this.layout = layout;
      this.buildWorldVisuals(layout);

      report(0.4, 'Cargando física');
      const R = await loadRapier();
      if (this.disposed) return;
      const physics = new PhysicsWorld(R);
      physics.addTerrain(layout.terrain);
      worldColliders(layout, true).forEach((c) => physics.addStatic(c));
      this.physics = physics;
      this.buildingWorld = new BuildingWorld(physics, layout, () => this.session?.players().map(p => p.position) ?? []);

      report(0.8, 'Llamando a tu personaje');
      const spawn = { x: layout.spawn.x, y: terrainHeight(layout.spawn.x, layout.spawn.z, layout.terrain) + 0.1, z: layout.spawn.z };
      this.session = new OfflineSession(physics, spawn, 'Jugador', layout.chests, undefined, this.dummySpots(layout), this.buildingWorld);
      this.session.setAutoPickup?.(this.autoPickup);
      this.attachSession(this.session);
      const profile=loadProfile();this.session.setProfile?.(profile);this.localColor=profile.skin;
      this.avatar = new PlayerAvatar(profile.skin, this.quality.shadows);
      this.engine.scene.add(this.avatar.root);this.engine.refreshMaterials?.();
      const first = this.session.localPlayer();
      if (first) this.avatar.pushState(first, true);
      this.avatar.render(1, 0);
      this.cameras = new CameraController(this.engine.iso, (o, d, max, r) => physics.castCameraSphere(o, d, max, r));
      this.cameras.horizontalFov = this.pendingFov;
      this.engine.onResize = (aspect) => this.cameras?.resize(aspect);
      this.cameras.resize(this.engine.aspect ?? 1);
      this.cameras.setMode(this.pendingMode, first?.yaw ?? 0);
      this.cameras.snapTo(this.avatar.position);
      this.engine.activeCamera = this.cameras.camera;

      this.loop = new FixedStepLoop(SIMULATION.fixedDt, {
        step: (dt) => this.step(dt),
        render: (alpha, dt) => this.render(alpha, dt),
      });
      this.engine.start((dt) => this.loop?.advance(dt));
      report(1, 'Listo');
      this.events.emit('ready', undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.events.emit('error', { message });
      throw err;
    }
  }

  /** Muñecos de práctica sin conexión: delante del punto de aparición, en el suelo. */
  private dummySpots(layout: WorldLayout): { x: number; y: number; z: number }[] {
    const s = layout.spawn;
    return [
      { x: s.x + 7, z: s.z + 4 },
      { x: s.x + 9, z: s.z - 1.5 },
      { x: s.x + 13, z: s.z + 2 },
    ].map((p) => ({ ...p, y: terrainHeight(p.x, p.z, layout.terrain) }));
  }

  private buildWorldVisuals(layout: WorldLayout): void {
    const scene = this.engine.scene;
    scene.add(createWater(layout.terrain.size));
    scene.add(createTerrainMesh(layout.terrain, undefined, layout.houses.map((h) => {
      const d = h.def.nav?.door ?? { x: 0, z: 0 };
      const c = Math.cos(h.rotationY), s = Math.sin(h.rotationY);
      return { x: h.x + d.x * c + d.z * s, z: h.z - d.x * s + d.z * c };
    })));
    scene.add(createRocksAndBushes(layout.rocks, layout.bushes, layout.seed));
    // Edificios con interior: todos en un BatchedMesh (1 draw call); cada uno con su
    // vista recortable para cuando el jugador entra. El resto (sin interior), en un lote estático.
    const interiors = layout.structures.filter((p) => p.def.interior);
    // Con WEBGL_multi_draw: BatchedMesh (recorte por edificio) y armas en el mismo lote.
    // Sin ella (Safari iOS), un BatchedMesh cuesta 1 draw call POR instancia: malla
    // fusionada para los edificios e InstancedMesh por modelo para las armas.
    let buildings: { mesh: Object3D; setVisible(i: number, v: boolean): void };
    this.weapons.dispose();
    if (this.engine.multiDraw) {
      const batch = new InteriorBatch(interiors, this.quality.shadows, WeaponBatch.reserve());
      buildings = batch;
      // Armas, hacha y botiquines en la mano: en el MISMO lote (0 draw calls extra).
      this.weapons = new WeaponBatch(batch.mesh);
    } else {
      buildings = new MergedInteriors(interiors, this.quality.shadows);
      const held = new InstancedHeldItems();
      scene.add(held.root);
      this.weapons = held;
    }
    scene.add(buildings.mesh);
    this.shadowCasters.push(buildings.mesh);
    interiors.forEach((placed, i) => {
      const view = new PrefabView(placed, this.quality.shadows, { setVisible: (v) => buildings.setVisible(i, v) });
      this.structures.push(view);
      scene.add(view.root);
      this.shadowCasters.push(...view.root.children);
    });
    const batch = createStaticPrefabBatch(layout.structures.filter((p) => !p.def.interior && p.def.id !== 'chest'), this.quality.shadows);
    if (batch) {
      scene.add(batch);
      this.shadowCasters.push(batch);
    }
    const trees: Group = createTrees(layout.trees, layout.seed, this.quality.shadows);
    scene.add(trees);
    this.stormView = new StormView(layout.terrain); scene.add(this.stormView.mesh);
    this.airView = new AirView(this.quality.shadows); scene.add(this.airView.planes, this.airView.chutes);
    this.zombieView = new ZombieView(this.quality.shadows); scene.add(this.zombieView.mesh);
    this.supplyView = new SupplyView(); scene.add(this.supplyView.mesh);
    this.supplyView.onOpened = () => { if (this.diagOn) this.diagLog.event('supply', 'caja abierta', this.diagClock()); };
    this.buildingView = new BuildingView(layout.trees, trees);
    this.buildingView.onDamage=p=>{this.overlay?.structures.damage(p);this.playAt('hitWood',p);};
    this.buildingView.onRemove=id=>this.overlay?.structures.remove(id);
    scene.add(this.buildingView.root);
    this.buildingView.setShadows(this.quality.shadows);
    // Cofres y objetos: instanciados (2 + 3 draw calls para todos).
    this.chestView = new ChestView(layout.chests, this.quality.shadows);
    scene.add(this.chestView.body, this.chestView.lid);
    for (const m of Object.values(this.pickupView.meshes)) scene.add(m);
    this.shadowCasters.push(...trees.children);
    this.engine.refreshMaterials?.();
    this.applyVisualBudget();
    this.precompileShaders();
  }

  /**
   * Fase 15: compila de antemano los programas de lo que aún está oculto (avión, paracaídas,
   * zombis, tormenta, objetos) para evitar tirones la primera vez que aparecen.
   */
  private precompileShaders(): void {
    const r = this.engine.renderer as unknown as { compileAsync?: (s: unknown, c: unknown) => Promise<unknown>; compile: (s: unknown, c: unknown) => unknown };
    const hidden = [this.airView?.planes, this.airView?.chutes, this.zombieView?.mesh, this.supplyView?.mesh, this.stormView?.mesh, ...Object.values(this.pickupView.meshes)]
      .filter((m): m is NonNullable<typeof m> => !!m && !m.visible);
    for (const m of hidden) m.visible = true;
    const restore = () => { for (const m of hidden) m.visible = false; };
    try {
      const p = r.compileAsync ? r.compileAsync(this.engine.scene, this.engine.activeCamera) : (r.compile(this.engine.scene, this.engine.activeCamera), null);
      restore();
      void p?.catch(() => undefined);
    } catch { restore(); }
  }

  private step(dt: number): void {
    if (!this.session || !this.avatar) return;
    if (this.fallbackReason !== null) {
      const reason = this.fallbackReason;
      this.fallbackReason = null;
      this.goOffline(reason);
    }
    const session = this.session;
    const input = this.input.sample(this.buildSampleContext());
    if (this.engine.contextLost || this.inputSuspended) {
      // Sin gráficos (o con Ajustes abiertos) no se juega a ciegas: entrada neutra
      // (la conexión y la gravedad siguen).
      input.moveX = 0;
      input.moveZ = 0;
      input.buttons = 0;
    }
    if (this.vitals.dead || session.battle?.phase === 'finished') {
      // Eliminado: no se mueve ni actúa (la autoridad hace lo mismo).
      input.moveX = 0;
      input.moveZ = 0;
      input.buttons = 0;
    }
    // Teclas Z/X/C/V: pieza directa (abre el modo construcción). En ese modo, RB del mando
    // cambia de pieza (incluido el techo) en vez de cambiar de arma.
    const piece = this.input.keyboard.buildRequest;
    this.input.keyboard.buildRequest = null;
    if (piece && !this.inputSuspended && !this.inAir()) this.configureBuild(piece);
    if (this.input.keyboard.buildRotate || this.input.gamepad.buildRotate) { this.input.keyboard.buildRotate = false; this.input.gamepad.buildRotate=false; if (this.buildOpen && !this.inputSuspended) this.configureBuild(undefined, true); }
    if (this.buildOpen && this.buildHold === null && this.input.gamepad.nextSlotPressed) {
      this.input.gamepad.nextSlotPressed = false;
      this.buildKind = BUILD_KINDS[(BUILD_KINDS.indexOf(this.buildKind) + 1) % BUILD_KINDS.length]!;
    }
    const slot = this.input.consumeSlotRequest(session.match.inventory?.selected ?? 0);
    if (slot !== null && !this.inputSuspended) {
      session.selectSlot(slot);
      // Elegir un arma sale del modo construcción (teclado).
      if (this.buildHold === null) this.buildOpen = false;
    }
    this.computeAim(session, input);
    this.buildStep(input);
    const attack = this.localWeapon.tick(input, session.match.inventory, this.vitals, dt);
    if (attack) this.playLocalAttack(session, input, attack.type === 'shot' ? attack.weapon : 'axe');
    this.lastAiming = (input.buttons & Buttons.AIM) !== 0;
    session.tick(input, dt);
    const cd = (session as { correctionDelta?: { x: number; y: number; z: number; serial: number } }).correctionDelta;
    if (cd && cd.serial !== this.correctionSerial) { this.correctionSerial = cd.serial; this.avatar.absorbCorrection(cd.x, cd.y, cd.z); }
    this.updateInteractTarget(session);
    const local = session.localPlayer();
    if (local) {
      local.gear = this.localGear(session);
      this.avatar.pushState(local);
    }
    const color=session.identity(session.localPlayerId).color;
    if(color!==this.localColor)this.replaceLocalAvatar(color);
    this.syncRemotes(session);
    this.currentWood();
  }

  /** Vista y controles del constructor; la autoridad vuelve a validar cada petición. */
  get buildingUi() {
    return { open: this.buildOpen, kind: this.buildKind, rotation: this.buildCandidate?.rotation ?? this.buildRotation, level: this.buildLevel,
      wood: this.buildingWorld?.state.wood.get(this.session?.localPlayerId ?? '') ?? 0, valid: this.buildValid, holding: this.buildHold };
  }
  /** Elegir pieza (abre el modo construcción). Rotación y nivel son automáticos desde la corrección móvil. */
  configureBuild(kind?: BuildKind, rotate = false, levelDelta = 0): void {
    if (kind) { this.buildKind = kind; this.buildOpen = true; }
    if (rotate) this.buildRotation = (this.buildRotation + 1) % 4;
    this.buildLevel = Math.max(0, Math.min(4, this.buildLevel + levelDelta));
    if(rotate && this.buildOpen && !this.inputSuspended){
      this.updateBuildPlan(this.lastBuildYaw);
      this.buildingView?.preview(this.buildCandidate,this.buildValid);
    }
  }
  toggleBuild(): void { this.buildOpen = !this.buildOpen; if (!this.buildOpen) this.buildHold = null; }
  placeBuild(): boolean {
    return !!this.buildCandidate && this.buildValid && !!this.session?.requestBuild?.(this.buildCandidate);
  }
  /**
   * Botones directos (pared, rampa, suelo): al PULSAR se ve la vista previa,
   * que sigue al jugador y a la cámara; al SOLTAR se construye una sola vez si
   * es válida. Cancelar el toque (o soltar sin colocación válida) no construye.
   */
  pressBuild(kind: BuildKind): void {
    if (this.inputSuspended) return;
    this.buildKind = kind;
    this.buildOpen = true;
    this.buildHold = kind;
  }
  releaseBuild(confirm = true): boolean {
    if (this.buildHold === null) return false;
    this.buildHold = null;
    // La vista previa se recalcula en cada tick: se coloca exactamente lo que se veía.
    const placed = confirm && this.placeBuild();
    this.buildOpen = false;
    this.buildCandidate = null;
    return placed;
  }
  private lastBuildYaw=0;
  private buildStep(input: PlayerInput): void {
    this.lastBuildYaw=input.aimYaw;
    const toggle = (input.buttons & Buttons.BUILD) !== 0;
    if (toggle && !this.buildHeld) this.toggleBuild();
    this.buildHeld = toggle;
    const fire = (input.buttons & Buttons.FIRE) !== 0;
    const local = this.session?.localPlayer();
    const feet = local?.position;
    const world = this.buildingWorld;
    if (feet && world && this.buildOpen) {
      this.updateBuildPlan(input.aimYaw);
      // Modo construcción con teclado/mando: el ataque coloca en el flanco (no dispara).
      if (this.buildHold === null && fire && !this.buildFireHeld && this.buildValid) this.placeBuild();
      input.buttons &= ~Buttons.FIRE;
    }
    this.buildFireHeld = fire;
  }

  private updateBuildPlan(yaw:number):void {
    const feet=this.session?.localPlayer()?.position, world=this.buildingWorld;
    if(!feet||!world||!this.buildOpen)return;
    const id=this.session!.localPlayerId;
    const blocked=this.inputSuspended||this.vitals.dead||this.inAir()||this.session?.battle?.phase==='finished';
    // Casilla, orientación y altura automáticas (cuadrícula de 3 m, dirección de la mirada).
    // Fase 15: bordes de pared, huecos de puerta y giro previo (`buildRotation`).
    this.buildSlots ??= buildSlots(world.layout);
    const plan = planBuild(this.buildKind, feet, yaw, {
      pieces: world.state.pieces.values(),
      ground: (x, z) => terrainHeight(x, z, world.layout.terrain),
      canPlace: (r) => !blocked && world.state.canPlace(id, r, feet),
      slots: this.buildSlots,
    }, this.buildRotation);
    this.buildCandidate = plan.request;
    this.buildValid = plan.valid;
  }

  /** Estado de combate visible del jugador local (lo mismo que verán los demás). */
  private localGear(session: GameSession): number {
    const inv = session.match.inventory;
    const item = inv?.slots[inv.selected] ?? null;
    const v = this.vitals;
    const action = v.reload > 0 ? 'reload' : v.heal > 0 ? 'heal' : this.lastAiming ? 'aim' : 'none';
    return packGear({ held: item?.kind ?? null, rarity: rarityOf(item?.rarity), action, dead: v.dead, scope: item?.scope });
  }

  /**
   * Dirección del disparo (yaw + pitch desde los ojos). En 1ª/3ª persona: hacia
   * el punto que hay en el centro de la pantalla (lo que tapa una pared, lo
   * tapa también para el servidor). En isométrica: el yaw de apuntado y una
   * ligera ayuda vertical hacia el pecho del rival más alineado.
   */
  private computeAim(session: GameSession, input: PlayerInput): void {
    const local = session.localPlayer();
    const cams = this.cameras;
    const physics = this.physics;
    if (!local || !cams || !physics) return;
    const ex = local.position.x;
    const ey = local.position.y + EYE_HEIGHT;
    const ez = local.position.z;
    if (cams.mode !== 'isometric') {
      const cam = cams.perspective;
      const o = cam.position;
      const f = cams.forward();
      const origin = { x: o.x, y: o.y, z: o.z };
      const dir = { x: f.x, y: f.y, z: f.z };
      let t = physics.castStatic(origin, dir, 150) ?? 150;
      for (const st of session.players()) {
        if (st.id === session.localPlayerId || unpackGear(st.gear).dead) continue;
        const h = rayHitbox(origin, dir, st.position, t);
        const head = rayHead(origin,dir,st.position,t);
        if (h !== null) t = h;
        if (head !== null) t = Math.min(t,head);
      }
      for (const z of session.zombies?.() ?? []) {
        if (z.anim === 5) continue;
        const h = rayHitbox(origin, dir, z, t);
        if (h !== null) t = h;
      }
      let dx = o.x + f.x * t - ex;
      let dy = o.y + f.y * t - ey;
      let dz = o.z + f.z * t - ez;
      if (dx * f.x + dy * f.y + dz * f.z < 1) {
        dx = f.x;
        dy = f.y;
        dz = f.z;
      }
      input.aimYaw = wrapAngle(Math.atan2(dx, dz));
      input.aimPitch = Math.max(-AIM_PITCH_LIMIT, Math.min(AIM_PITCH_LIMIT, Math.atan2(dy, Math.hypot(dx, dz))));
      this.findAimedZombie(session, ex, ey, ez, input);
      return;
    }
    // Isométrica: sin apuntar se dispara hacia donde mira el personaje.
    if ((input.buttons & Buttons.AIM) === 0) input.aimYaw = local.yaw;
    let best = 0.2; // ±11° de ayuda vertical (nunca cambia el yaw)
    let pitch = 0;
    for (const st of session.players()) {
      if (st.id === session.localPlayerId) continue;
      if (unpackGear(st.gear).dead) continue;
      const dx = st.position.x - ex;
      const dz = st.position.z - ez;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.5 || dist > 50) continue;
      const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - input.aimYaw));
      if (off >= best) continue;
      best = off;
      pitch = Math.atan2(st.position.y + 1.0 - ey, dist);
    }
    for (const z of session.zombies?.() ?? []) {
      if (z.anim === 5) continue;
      const dx = z.x - ex, dz = z.z - ez, dist = Math.hypot(dx, dz);
      if (dist < 0.5 || dist > 50) continue;
      const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - input.aimYaw));
      if (off >= best) continue;
      best = off;
      pitch = Math.atan2(z.y + 1.0 - ey, dist);
    }
    input.aimPitch = Math.max(-AIM_PITCH_LIMIT, Math.min(AIM_PITCH_LIMIT, pitch));
    this.findAimedZombie(session, ex, ey, ez, input);
  }

  /** Zombi en la línea de tiro (para mostrar su barra de salud); nunca decide impactos. */
  private findAimedZombie(session: GameSession, ex: number, ey: number, ez: number, input: PlayerInput): void {
    this.aimZombie = null;
    const list = session.zombies?.() ?? [];
    if (!list.length || this.vitals.dead) return;
    const cp = Math.cos(input.aimPitch ?? 0);
    const o = { x: ex, y: ey, z: ez }, d = { x: Math.sin(input.aimYaw) * cp, y: Math.sin(input.aimPitch ?? 0), z: Math.cos(input.aimYaw) * cp };
    const wall = this.physics?.castStatic(o, d, 45) ?? 45;
    let best = wall;
    for (const z of list) {
      if (z.anim === 5) continue;
      // Hitbox algo más generosa en isométrica (apuntado asistido).
      const h = rayHitbox(o, d, z, best) ?? rayHitbox({ x: o.x, y: z.y + 1.0, z: o.z }, { x: d.x / cp || d.x, y: 0, z: d.z / cp || d.z }, z, best);
      if (h !== null && h < best) { best = h; this.aimZombie = z.num; }
    }
  }

  /** Efectos inmediatos del ataque propio (predicción visual: el servidor decide si acierta). */
  private playLocalAttack(session: GameSession, input: PlayerInput, weapon: HeldKind | 'axe'): void {
    const local = session.localPlayer();
    const physics = this.physics;
    if (!local || !physics) return;
    const eye = { x: local.position.x, y: local.position.y + EYE_HEIGHT, z: local.position.z };
    if (weapon === 'axe') {
      this.avatar?.swing();
      this.sound.play('axe');
      this.kickBack = MELEE.kick;
      return;
    }
    if (!isWeapon(weapon)) return;
    const kind = weapon;
    const inv = session.match.inventory;
    const s = WEAPON_STATS[kind];
    const muzzle = this.muzzleOf(session.localPlayerId, kind) ?? eye;
    const base = directionFromAim(input.aimYaw, input.aimPitch ?? 0);
    const spread = this.localWeapon.spread(inv, (input.buttons & Buttons.AIM) !== 0, Math.hypot(local.velocity.x, local.velocity.z), local.grounded);
    const pellets = Math.min(s.pellets, 5);
    for (let i = 0; i < pellets; i++) {
      const d = applySpread(base, spread, this.fxRng);
      let t = physics.castStatic(eye, d, s.range) ?? s.range;
      let onPlayer = false;
      for (const st of session.players()) {
        if (st.id === session.localPlayerId) continue;
        const h = rayHitbox(eye, d, st.position, t);
        if (h !== null) {
          t = h;
          onPlayer = true;
        }
      }
      const end = { x: eye.x + d.x * t, y: eye.y + d.y * t, z: eye.z + d.z * t };
      this.fx.tracer(muzzle, end);
      if (t < s.range) this.worldImpact(end, onPlayer);
    }
    this.fx.flash(muzzle, kind === 'shotgun' ? 0.14 : 0.09);
    this.sound.play(kind);
    this.avatar?.kick();
    this.kickBack = s.kick;
    // Retroceso visual de la cámara (solo vista, la dispersión real la decide el servidor).
    this.cameras?.addLook((this.fxRng() - 0.5) * s.kick * 0.4, -s.kick);
  }

  /** Boca del cañón de lo que lleva en la mano `owner` (último frame dibujado). */
  private muzzleOf(owner: string, kind: HeldKind): { x: number; y: number; z: number } | null {
    const m = this.heldMatrix.get(owner);
    if (!m) return null;
    const v = this.vTmp.set(0, 0.06, MUZZLE[kind]).applyMatrix4(m);
    return { x: v.x, y: v.y, z: v.z };
  }

  /** Eventos de combate autoritativos: FX de los demás, daño, bajas, salud y sonidos. */
  private onCombatEvent(e: ClientCombatEvent): void {
    const session = this.session;
    if (!session) return;
    const me = session.localPlayerId;
    switch (e.type) {
      case 'vitals': {
        const started = e.vitals.reload > 0 && this.vitals.reload <= 0;
        this.vitals = e.vitals;
        if (started) { const inv=session.match.inventory; this.sound.play(inv?.slots[inv.selected]?.kind==='sniper'?'sniperReload':'reload'); }
        this.events.emit('vitals', e.vitals);
        break;
      }
      case 'shot': {
        if (e.by === me) break; // ya se mostró con la predicción visual
        const muzzle = this.muzzleOf(e.by, e.weapon) ?? e.origin;
        const step = Math.max(1, Math.floor(e.ends.length / 4)); // escopeta: unas pocas trazadoras
        for (let i = 0; i < e.ends.length; i += step) {
          this.fx.tracer(muzzle, e.ends[i]!);
          this.worldImpact(e.ends[i]!, e.hits[i]!);
        }
        this.fx.flash(muzzle, e.weapon === 'shotgun' ? 0.14 : 0.09);
        this.remotes.get(e.by)?.kick();
        this.playAt(e.weapon, e.origin);
        break;
      }
      case 'melee':
        if (e.by === me) break;
        this.remotes.get(e.by)?.swing();
        if (e.hit) this.fx.impact(e.end, true);
        this.playAt('axe', e.origin);
        break;
      case 'damage':
        if (e.by === me) {
          // Fase 17.1: solo la cruz confirmada (sin números flotantes); cabeza en amarillo.
          this.overlay?.hit(e.hp <= 0, !!e.head);
          this.sound.play(e.hp <= 0 ? 'kill' : e.head ? 'headshot' : 'hit');
        }
        if (e.victim === me) {
          this.overlay?.hurtFlash();
          // Fase 17: procedencia (la posición que el cliente ya dibuja; nunca en el minimapa).
          if (e.weapon === 'storm') this.overlay?.damageFrom('storm');
          else if (e.weapon !== 'fall') {
            const src = this.damageSource(e.by);
            if (src) this.overlay?.damageFrom(e.weapon === 'zombie' || e.by.startsWith(ZOMBIE_PREFIX) ? 'zombie' : 'enemy', src.x, src.z);
          }
          this.sound.play('hurt');
        }
        break;
      case 'death': {
        // Fase 12: los zombis no salen en el registro de bajas (solo su sonido).
        if (e.victim.startsWith(ZOMBIE_PREFIX)) { this.playAt('zombie', e.at); break; }
        const killer = e.weapon === 'storm' ? 'Tormenta' : e.weapon === 'fall' ? 'Caída' : e.weapon === 'zombie' || e.killer.startsWith(ZOMBIE_PREFIX) ? 'Un zombi' : e.killer === me ? 'Tú' : session.identity(e.killer).name;
        const victim = e.victim === me ? 'ti' : session.identity(e.victim).name;
        this.events.emit('killfeed', { killer, victim, weapon: e.weapon, mine: e.killer === me, me: e.victim === me });
        if (e.victim === me) this.events.emit('eliminated', { by: e.killer === me ? 'ti mismo' : killer });
        break;
      }
      case 'healed':
        this.sound.play('heal');
        break;
      case 'empty':
        this.sound.play('empty');
        this.events.emit('notice', 'noammo');
        break;
      case 'respawn':
        break;
    }
  }

  /** Fase 17: impacto con partículas y sonido según el material (jugadores: chispa de siempre). */
  private worldImpact(at: { x: number; y: number; z: number }, onPlayer: boolean): void {
    if (onPlayer || !this.layout) { this.fx.impact(at, onPlayer); return; }
    const mat = impactMaterial(at, this.layout, this.buildingWorld?.state.pieces.values() ?? []);
    this.fx.materialImpact(at, mat);
    this.playAt(mat === 'wood' ? 'hitWood' : mat === 'stone' ? 'hitStone' : mat === 'dirt' ? 'hitDirt' : 'hitMetal', at);
  }

  /** Fase 17: posición visible del atacante (remoto o zombi) para el indicador de daño. */
  private damageSource(id: string): { x: number; z: number } | null {
    const r = this.remotes.get(id);
    if (r) return r.position;
    if (id.startsWith(ZOMBIE_PREFIX)) {
      const num = Number(id.slice(ZOMBIE_PREFIX.length));
      const z = this.zombieSeen?.find((q) => q.num === num);
      if (z) return { x: z.x, z: z.z };
    }
    return null;
  }

  /** Sonido posicional sencillo respecto al jugador local y la cámara. */
  private playAt(name: SoundName, at: { x: number; y: number; z: number }): void {
    const p = this.avatar?.position;
    if (!p) return this.sound.play(name);
    const dx = at.x - p.x;
    const dz = at.z - p.z;
    const dist = Math.hypot(dx, dz);
    // Derecha de la cámara: en isométrica es (+1, 0, -1)/√2; en perspectiva, según su yaw.
    const yaw = this.cameras && this.cameras.mode !== 'isometric' ? this.cameras.yaw : Math.PI * 0.75;
    const rx = -Math.cos(yaw);
    const rz = Math.sin(yaw);
    const pan = dist > 0.5 ? (dx * rx + dz * rz) / dist : 0;
    this.sound.play(name, dist, pan * 0.8);
  }

  /** Coloca armas, hacha y botiquines en la mano de todos (y el arma de 1ª persona). */
  private placeHeldItems(dt: number): void {
    const w = this.weapons;
    w.begin();
    const session = this.session;
    const cams = this.cameras;
    const first = cams?.mode === 'first';
    const place = (owner: string, av: PlayerAvatar) => {
      const g = av.gear;
      if (!g.held || av.downed || !av.root.visible) return;
      av.root.updateMatrixWorld(true);
      const m = this.heldMatrix.get(owner) ?? new Matrix4();
      m.multiplyMatrices(av.handBone.matrixWorld, GRIP_IN_ARM);
      this.heldMatrix.set(owner, m);
      w.place(owner, heldKey(g.held as HeldKind, g.rarity, g.scope), m);
      // Fase 17: cargador en la mano izquierda mientras se cambia (cubo del grupo de efectos: 0 draw calls).
      if (g.action === 'reload' && av.reloadState.mag > 0.5) {
        this.magM.multiplyMatrices(av.leftHandBone.matrixWorld, MAG_IN_HAND);
        this.fx.solid(this.magM, MAG_COLOR);
      }
    };
    if (session && this.avatar) {
      if (first && cams && !this.vitals.dead) {
        // 1ª persona: el arma delante de la cámara, con retroceso y bajada al recargar.
        const g = this.avatar.gear;
        if (g.held) {
          this.kickBack = Math.max(0, this.kickBack - dt * 0.6);
          // Fase 17: recarga procedural en 1ª persona (baja, gira, saca/mete el cargador, cerrojo).
          const rp = this.avatar.reloadState;
          const reloading = g.action === 'reload';
          const cam = cams.perspective;
          cam.updateMatrixWorld();
          this.mTmp.makeRotationY(Math.PI).scale(this.vTmp.set(0.68, 0.68, 0.68));
          this.mRot.makeRotationZ(reloading ? -rp.tilt : 0);
          this.viewmodel.makeTranslation(0.22, -0.23 - (reloading ? rp.drop + 0.04 : 0), -0.32 + this.kickBack * 1.2 + (reloading ? (rp.pump + rp.bolt) * 0.04 : 0)).multiply(this.mRot).multiply(this.mTmp);
          this.viewmodel.premultiply(cam.matrixWorld);
          if (reloading && rp.mag > 0.02) {
            this.magM.makeTranslation(0, -0.08 - rp.mag * 0.22, 0.05).premultiply(this.viewmodel).multiply(MAG_VIEW_SCALE);
            this.fx.solid(this.magM, MAG_COLOR);
          }
          const m = this.heldMatrix.get(session.localPlayerId) ?? new Matrix4();
          m.copy(this.viewmodel);
          this.heldMatrix.set(session.localPlayerId, m);
          w.place(session.localPlayerId, heldKey(g.held as HeldKind, g.rarity, g.scope), m);
        }
      } else {
        place(session.localPlayerId, this.avatar);
      }
    }
    for (const [id, av] of this.remotes) place(id, av);
    w.end();
  }

  private render(alpha: number, dt: number): void {
    const avatar = this.avatar;
    if (!avatar) return;
    avatar.render(alpha,dt,true,this.cameras?.mode==='first');
    if (this.buildingWorld) this.buildingView?.update(this.buildingWorld.state.snapshot(), dt);
    this.buildingView?.preview(this.buildOpen ? this.buildCandidate : null, this.buildValid);
    const cameras = this.cameras;
    // Mirada (ratón, táctil, mando, Q/E) a la frecuencia de render: respuesta inmediata.
    if (cameras) {
      const look = this.input.consumeLook(dt, this.aimAssistFactor(cameras));
      if (!this.inputSuspended) cameras.addLook(look.yaw, look.pitch);
    }
    // Los remotos fuera de cámara solo se mueven: no se calcula su animación.
    const cam = cameras ? cameras.camera : this.engine.iso.camera;
    this.projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    // Fase 15: además, los lejanos (> 45 m) no recalculan la animación (solo se mueven).
    let animated = 0;
    const me0 = avatar.position;
    for (const r of this.remotes.values()) {
      this.cullSphere.set(r.position, 1.5);
      this.cullSphere.center.y += 1;
      const far = (r.position.x - me0.x) ** 2 + (r.position.z - me0.z) ** 2 > 45 * 45;
      const animate = !far && this.frustum.intersectsSphere(this.cullSphere);
      if (animate) animated++;
      r.render(alpha,dt,animate,false,minimalGraphics(this.quality.tier)&&r.position.distanceToSquared(me0)>15*15?.1:0);
      // Fase 17: pasos, aterrizajes y recargas de los demás (posicionales; los lejanos no suenan).
      if (r.consumeStep()) this.playAt('step', r.position);
      if (r.consumeLanding() > 0) this.playAt('land', r.position);
      if (r.consumeReload()) this.playAt('reload', r.position);
    }
    if (avatar.consumeStep()) this.sound.play('step', 6);
    if (avatar.consumeLanding() > 0) this.sound.play('land', 2);
    avatar.consumeReload();
    this.animatedCount = animated;
    if (this.quality.blobShadows) this.blobs.update(this.allAvatars());
    const battle = this.session?.battle;
    const spectator = (this.vitals.lives ?? 3) === 0;
    const targets = spectator ? [...this.remotes.keys()].filter(id => (battle?.players.find(p => p.id === id)?.lives ?? 0) > 0) : [];
    if (!spectator) this.spectatedId = null;
    else if (!this.spectatedId || !targets.includes(this.spectatedId)) this.spectatedId = targets[0] ?? null;
    const watched = this.spectatedId ? this.remotes.get(this.spectatedId) : null;
    const followed = watched ?? avatar;
    let p = followed.position;
    // Fase 12: avión y paracaídas (vista; la autoridad decide embarque, salto y aterrizaje).
    const air = this.airView;
    air?.update(battle, dt);
    const running = battle?.phase === 'running';
    const me = running ? this.airPlayer(battle, this.session?.localPlayerId) : undefined;
    const myAir = me?.air ?? 0;
    if (air && !spectator && myAir === 1) {
      const pose = air.planePose(me?.plane);
      if (pose) {
        // Isométrica: centrada en el terreno bajo el avión (para elegir dónde saltar);
        // 3ª/1ª persona: desde el propio avión.
        const iso = !cameras || cameras.mode === 'isometric';
        p = this.airFocus.set(pose.x, iso && this.layout ? terrainHeight(pose.x, pose.z, this.layout.terrain) : pose.y - 5, pose.z);
      }
    }
    // Fase 15: cayendo o con paracaídas en isométrica, la cámara se centra en el suelo bajo el
    // jugador (se ve dónde se va a aterrizar en lugar del cielo).
    if (!spectator && (myAir === 2 || myAir === 3) && (!cameras || cameras.mode === 'isometric') && this.layout) {
      p = this.airFocus.set(p.x, Math.max(terrainHeight(p.x, p.z, this.layout.terrain), p.y - 6), p.z);
    }
    const cpos = this.engine.activeCamera.position;
    this.stormView?.update(battle?.phase === 'running' ? battle.zone.current : null, dt, !!battle && battle.phase === 'running' && !contains(battle.zone.current, p), cpos.x, cpos.z);
    const opticalItem = this.session?.match.inventory?.slots[this.session.match.inventory.selected];
    // Fase 17.1: sin x4; el francotirador lleva la misma mira x2 fija.
    const optic: 1|2 = opticalItem?.kind === 'sniper' || opticalItem?.scope === 'x2' ? 2 : 1;
    const ads = this.lastAiming && !this.inputSuspended && !this.vitals.dead && !this.vitals.descending && this.vitals.reload <= 0 && !!opticalItem && isWeapon(opticalItem.kind);
    if(cameras) { cameras.aiming=ads; cameras.magnification=optic; }
    this.overlay?.setScope(ads && optic > 1 ? 2 : 0);
    const zoom = this.input.consumeZoom();
    if (cameras) {
      if (zoom !== 0 && !this.inputSuspended) cameras.addZoom(zoom);
      cameras.crouched = followed.isCrouched;
      // Fase 17: al terminar un deslizamiento corriendo, el agachado conmutado se apaga.
      const loco = avatar.currentLocomotion;
      // Fase 17.1: también al levantarse del agachado para correr o saltar.
      if ((this.prevLocalLoco === 'slide' || this.prevLocalLoco === 'crouch') && (loco === 'run' || loco === 'walk' || loco === 'idle' || loco === 'jump')) this.input.releaseCrouch();
      this.prevLocalLoco = loco;
      cameras.update(p, followed.velocity.x, followed.velocity.z, dt);
      this.engine.activeCamera = cameras.camera;
      avatar.root.visible = !spectator && !cameras.hideAvatar;
      for (const [id, remote] of this.remotes) remote.root.visible = !(spectator && id === this.spectatedId && cameras.mode === 'first');
      this.lighting.follow(cameras.focus);
    }
    const zv = this.zombieView;
    if (zv) {
      const list = this.session?.zombies?.() ?? [];
      if (list !== this.zombieSeen) {
        this.zombieSeen = list;
        zv.sync(list);
        // Gruñido al atacar o caer (con distancia y panorámica).
        for (const z of list) {
          const prev = this.zombieAnim.get(z.num);
          if (prev !== z.anim && (z.anim === 3 || z.anim === 5)) this.playAt('zombie', z);
          // Fase 17: pasos de zombi (andando o persiguiendo), con su propio ritmo y tope de voces.
          if ((z.anim === 1 || z.anim === 2) && this.avatar) {
            const t = (this.zombieStepT.get(z.num) ?? 0) + 1 / 30;
            if (t >= (z.anim === 2 ? 0.42 : 0.62)) { this.zombieStepT.set(z.num, 0); this.playAt('zombieStep', z); }
            else this.zombieStepT.set(z.num, t);
          }
          this.zombieAnim.set(z.num, z.anim);
        }
        if (this.zombieAnim.size > list.length) for (const num of [...this.zombieAnim.keys()]) if (!list.some(z => z.num === num)) { this.zombieAnim.delete(num); this.zombieStepT.delete(num); }
      }
      zv.update(dt);
      const aimed = this.aimZombie !== null ? zv.list.get(this.aimZombie) : undefined;
      this.overlay?.aimTarget(aimed && aimed.anim !== 5 ? aimed.pos : null, (aimed?.hp ?? 0) / ZOMBIE.hp);
    }
    if (air) {
      // Dentro del avión no se ve al jugador; con el paracaídas abierto, la cúpula encima.
      air.beginChutes();
      if (myAir === 1) avatar.root.visible = false;
      // Propio: 1ª persona sin cúpula (la cámara estaría dentro); 3ª más pequeña; isométrica mínima.
      else if (myAir === 3) air.addChute(avatar.position.x, avatar.position.y, avatar.position.z, 0, !cameras || cameras.mode === 'isometric' ? 0.45 : cameras.mode === 'third' ? 0.7 : 0);
      if (running) for (const [id, remote] of this.remotes) {
        const a = this.airPlayer(battle, id)?.air ?? 0;
        if (a === 1) remote.root.visible = false;
        else if (a === 3) air.addChute(remote.position.x, remote.position.y, remote.position.z, 0);
      }
      // Fase 16: cajas de suministros (su paracaídas comparte la malla de los de jugadores).
      this.supplyView?.update(running ? battle?.drops : undefined, air.elapsed, air);
      air.endChutes();
    }
    if(this.presentation){
      this.lobbyCamera.aspect=this.engine.aspect??1;this.lobbyCamera.updateProjectionMatrix();
      this.lobbyCamera.position.set(avatar.position.x+2.8,avatar.position.y+1.7,avatar.position.z+4.3);
      this.lobbyCamera.lookAt(avatar.position.x,avatar.position.y+1,avatar.position.z);
      this.engine.activeCamera=this.lobbyCamera;avatar.root.visible=true;
      for(const av of this.remotes.values())av.root.visible=false;
    }
    // El "corte" de techos y paredes es propio de la vista isométrica.
    const cutaway = !cameras || cameras.mode === 'isometric';
    // Fase 15 (LOD desde el aire): en el avión o descendiendo no se ven cofres ni objetos del
    // suelo (2-4 draw calls menos) ni se recalcula el corte de techos e interiores.
    const aloft = myAir !== 0 && !spectator;
    if (!aloft || this.wasAloft !== aloft) for (const s of this.structures) s.update(p.x, p.y, p.z, dt, cutaway && !aloft);
    this.wasAloft = aloft;
    if (this.chestView) { this.chestView.body.visible = this.chestView.lid.visible = !aloft; if (!aloft) this.chestView.update(dt); }
    const lootCam=this.engine.activeCamera;
    lootCam.updateMatrixWorld();
    this.projScreen.multiplyMatrices(lootCam.projectionMatrix,lootCam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    this.pickupView.animate(dt,this.frustum,avatar.position,!aloft);
    this.placeHeldItems(dt);
    this.fx.update(dt);

    if (this.overlay) {
      const rect = this.engine.viewSize;
      let gap = 0;
      const inv = this.session?.match.inventory ?? null;
      const item = inv?.slots[inv.selected];
      if (cameras && cameras.mode !== 'isometric' && item && (item.kind === 'axe' || WEAPON_STATS[item.kind as keyof typeof WEAPON_STATS]) && !this.vitals.dead) {
        const spread = this.localWeapon.spread(inv, this.lastAiming, Math.hypot(avatar.velocity.x, avatar.velocity.z), true);
        const half = ((cameras.perspective.fov * Math.PI) / 180) / 2;
        gap = 5 + (Math.tan(spread) / Math.tan(half)) * (rect.height / 2);
      }
      this.overlay.root.style.visibility=this.presentation?'hidden':'visible';
      cam.getWorldDirection(this.camDir);
      this.overlay.setViewer(this.vitals.dead ? null : avatar.position, this.camDir.x, this.camDir.z);
      this.overlay.frame(cam, rect.width, rect.height, dt, gap);
      this.overlay.structures.frame(cam,rect.width,rect.height,dt,(id,from,to)=>this.buildingWorld?.visiblePiece(id,from,to)??false);
    }

    if(this.nameTags){
      this.nameTags.root.hidden=this.presentation;
      if(!this.presentation){
        const session=this.session,all=this.allAvatars();
        const entries=function*(){for(const av of all){const id=av===avatar?session?.localPlayerId??'':av.root.name.replace('remote:','');yield{id,name:session?.identity(id).name??'',position:av.position,shown:av.root.visible};}};
        const rect=this.engine.viewSize;
        this.nameTags.frame(entries(),this.engine.activeCamera??cam,rect.width,rect.height,dt,(a,b)=>this.physics?.lineOfSight(a,b)??false);
      }
    }
    this.statsTimer += dt;
    if (this.statsTimer >= 0.5) {
      this.statsTimer = 0;
      const f = this.engine.frameInfo();
      this.events.emit('stats', {
        fps: f.fps,
        frameMs: f.frameMs,
        worstMs: f.worstMs,
        cpuMs: f.cpuMs,
        refreshHz: f.refreshHz,
        tier: this.quality.tier,
        pixelRatio: f.pixelRatio,
        drawCalls: f.drawCalls,
        triangles: f.triangles,
        tick: this.loop?.ticks ?? 0,
      });
    }
  }

  /** Crea, actualiza y retira los avatares de los demás jugadores. */
  private *allAvatars(): Generator<PlayerAvatar> {
    if (this.avatar) yield this.avatar;
    yield* this.remotes.values();
  }

  get qualityTier(): QualityTier {
    return this.selectedTier;
  }

  /** Perspectiva actual. */
  get cameraMode(): CameraMode {
    return this.cameras?.mode ?? this.pendingMode;
  }

  /**
   * Cambia la perspectiva (solo desde Ajustes). Es SOLO vista: la simulación,
   * las colisiones y lo que se envía al servidor no cambian de formato.
   */
  setCameraMode(mode: CameraMode): void {
    this.pendingMode = mode;
    const cameras = this.cameras;
    if (!cameras || !this.avatar) return;
    cameras.setMode(mode, this.session?.localPlayer()?.yaw ?? cameras.yaw);
    cameras.snapTo(this.avatar.position);
    this.engine.activeCamera = cameras.camera;
    this.events.emit('camera', mode);
  }

  /** Fase 17.1: FOV horizontal (1ª/3ª persona), apuntado mantenido/conmutado e historial de bajas. */
  setViewSettings(v: { fov: number; aimMode: 'toggle' | 'hold'; killFeed: boolean }): void {
    if (this.cameras) this.cameras.horizontalFov = v.fov;
    this.pendingFov = v.fov;
    this.input.touch.aimHold = v.aimMode === 'hold';
    if (v.aimMode === 'hold' && this.input.touch.aiming) this.input.touch.setAimHeld(false);
    this.killFeedEnabled = v.killFeed;
  }
  killFeedEnabled = false;
  private pendingFov: number | null = null;

  /** Fase 17: intensidad de la asistencia de apuntado (0 = no) y recogida automática. */
  setAssists(aimAssist: number, autoPickup: boolean): void {
    this.aimAssist = Math.max(0, Math.min(1, aimAssist));
    this.autoPickup = autoPickup;
    this.session?.setAutoPickup?.(autoPickup);
  }
  private aimAssist = 0.5;
  private autoPickup = true;
  private assistFactor = 1;
  private assistFrame = 0;
  private readonly assistV = new Vector3();

  /**
   * Fase 17: fricción de la mirada cerca de un rival o zombi visible (3ª/1ª persona). Se recalcula
   * cada 3 frames; la visibilidad usa la misma línea de visión estática que el resto del juego.
   */
  private aimAssistFactor(cameras: NonNullable<Game['cameras']>): number {
    if (this.aimAssist <= 0 || cameras.mode === 'isometric' || this.vitals.dead || this.vitals.descending || !this.physics) return 1;
    if (++this.assistFrame % 3 !== 0) return this.assistFactor;
    const cam = cameras.camera;
    const h = this.engine.viewSize.height || 1, w = this.engine.viewSize.width || 1;
    const radius = AIM_ASSIST.radius * h;
    const eye = cam.position;
    let best: number | null = null;
    let bestAt: { x: number; y: number; z: number } | null = null;
    const consider = (x: number, y: number, z: number) => {
      if (Math.hypot(x - eye.x, z - eye.z) > AIM_ASSIST.range) return;
      const v = this.assistV.set(x, y, z).project(cam);
      if (v.z > 1 || v.z < -1) return;
      const d = Math.hypot(v.x * w / 2, v.y * h / 2);
      if (d < radius && (best === null || d < best)) { best = d; bestAt = { x, y, z }; }
    };
    for (const [id, r] of this.remotes) {
      if (r.downed || r.gear.dead || id === this.spectatedId) continue;
      const p = r.position;
      consider(p.x, p.y + 1.15, p.z);
    }
    for (const z of this.zombieSeen ?? []) if (z.anim !== 5) consider(z.x, z.y + 1.1, z.z);
    if (best !== null && bestAt && !this.physics.lineOfSight({ x: eye.x, y: eye.y, z: eye.z }, bestAt, 0.3)) best = null;
    this.assistFactor = aimAssistFactor(this.aimAssist, best, radius);
    return this.assistFactor;
  }

  setLookSettings(s: LookSettings): void {
    this.input.look = { ...s };
  }

  /** Pausa la entrada (Ajustes/editor de HUD abiertos). La partida y la red siguen. */
  setInputSuspended(v: boolean): void {
    this.inputSuspended = v;
    if (v) this.input.touch.reset();
  }

  /** En el avión, cayendo o con paracaídas (sin construir ni combatir; lo impone la autoridad). */
  private inAir(): boolean {
    const b = this.session?.battle;
    return b?.phase === 'running' && (this.airPlayer(b, this.session?.localPlayerId)?.air ?? 0) !== 0;
  }

  /** Estado aéreo de un jugador en la ronda (sin crear objetos). */
  private airPlayer(battle: RoundSnapshot | null | undefined, id: string | undefined): RoundSnapshot['players'][number] | undefined {
    if (!battle || !id) return undefined;
    for (const p of battle.players) if (p.id === id) return p;
    return undefined;
  }

  private mapMarkers: {x:number;z:number}[] = [];
  addMapMarker(x:number,z:number):void {
    const half=(this.layout?.terrain.size??0)/2;
    if(!half||!Number.isFinite(x)||!Number.isFinite(z))return;
    this.mapMarkers.push({x:Math.max(-half,Math.min(half,x)),z:Math.max(-half,Math.min(half,z))});
    if(this.mapMarkers.length>3)this.mapMarkers.shift();
  }
  clearMapMarkers():void{this.mapMarkers.length=0;}
  /** Posiciones para el minimapa (se consulta pocas veces por segundo). */
  minimapState(): {
    size: number;
    markers: readonly {x:number;z:number}[];
    local: { x: number; z: number; yaw: number } | null;
    chests: { x: number; z: number; opened: boolean }[];
    zone?: import('@shared/battle/zone').ZoneState;
    /** Fase 12: rutas de los aviones en vuelo y su posición actual. */
    /** Fase 16: cajas de suministros (públicas para todos; nunca jugadores). */
    drops?: { x: number; z: number; landed: boolean }[];
    planes?: { ax: number; az: number; bx: number; bz: number; x: number; z: number; mine: boolean }[];
  } {
    const local = this.session?.localPlayer();
    const m = this.session?.match;
    return {
      size: this.layout?.terrain.size ?? 0,
      markers: this.mapMarkers,
      zone: this.session?.battle?.phase === 'running' ? this.session.battle.zone : undefined,
      local: local ? { x: local.position.x, z: local.position.z, yaw: local.yaw } : null,
      chests: (m?.chests ?? []).map((c) => ({ x: c.x, z: c.z, opened: m?.opened[c.id] ?? false })),
      drops: this.session?.battle?.phase === 'running' ? this.session.battle.drops.map((d) => ({ x: d.x, z: d.z, landed: supplyHeight(d, this.airView?.elapsed ?? 0).landed })) : [],
      planes: this.session?.battle?.phase === 'running' ? this.session.battle.planes.filter(r=>this.airPlayer(this.session?.battle,this.session?.localPlayerId)?.plane===r.id).map((r) => {
        const pose = this.airView?.planePose(r.id);
        const mine = this.airPlayer(this.session?.battle, this.session?.localPlayerId)?.plane === r.id;
        return { ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, x: pose?.x ?? r.ax, z: pose?.z ?? r.az, mine };
      }) : [],
    };
  }

  setPresentation(value:boolean):void{this.presentation=value;}
  getFrontendState(){return{...this.lobbyUi,sessionKey:this.sessionSerial};}
  returnToMenu():void{if(this.online())this.goOffline();else (this.session as OfflineSession|null)?.resetPractice?.();}
  get lobbyUi(){return{lobby:this.session?.lobby,localId:this.session?.localPlayerId??'',battle:this.session?.battle,error:this.online()?.lobbyError??'',net:this.netStatus};}
  lobbyReady(ready:boolean):void{this.session?.lobbyReady?.(ready);}
  updateProfile(profile:Profile):void{this.session?.setProfile?.(profile);}
  returnToLobby():boolean{return this.session?.returnToLobby?.()??false;}
  rematch():boolean{return this.session?.rematch?.()??false;}
  get battleUi() {
    const round = this.session?.battle;
    const local = this.session?.localPlayer();
    const player = round?.players.find(p => p.id === this.session?.localPlayerId);
    const viewpoint = this.spectatedId ? this.remotes.get(this.spectatedId)?.position : local?.position;
    return { round, offline: this.session?.kind === 'offline', protection: player?.protection ?? 0,
      air: round?.phase === 'running' ? player?.air ?? 0 : 0,
      descending: player?.descending ?? false, spectator: (this.vitals.lives ?? 3) === 0,
      target: this.spectatedId ? this.session?.identity(this.spectatedId).name : null,
      outside: !!round && round.phase === 'running' && !!viewpoint && !contains(round.zone.current, viewpoint) };
  }
  startRound(): void { this.session?.startRound?.(); }
  /** Botón «Saltar» del avión / abrir paracaídas (mismo bit que el salto: lo decide la autoridad). */
  jumpFromPlane(): void { if (!this.inputSuspended) this.input.pulse(Buttons.JUMP); }
  spectateNext(direction = 1): void {
    const ids = this.session?.battle?.players.filter(p => p.id !== this.session?.localPlayerId && p.lives > 0).map(p => p.id) ?? [];
    const index = ids.indexOf(this.spectatedId ?? '');
    this.spectatedId = ids[(index + direction + ids.length) % ids.length] ?? null;
  }

  /** Salud y acciones propias actuales (lo decide la autoridad). */
  get currentVitals(): Vitals {
    return this.vitals;
  }

  /** Inventario propio actual (lo decide la autoridad). */
  get inventory(): Inventory | null {
    return this.session?.match.inventory ?? null;
  }

  /** Elegir hueco desde el HUD (toque/clic en el inventario). */
  equipScope(equipped: boolean): void { if(!this.inputSuspended) this.session?.equipScope(equipped); }

  /** Fase 17: mover/soltar del inventario (lo valida la autoridad; con el panel abierto también). */
  inventoryOp(op: InventoryOp): void { if (!this.vitals.dead) this.session?.inventoryOp(op); }

  /** Fase 17: madera propia (para el panel de inventario). */
  get wood(): number { return this.buildingWorld?.state.wood.get(this.session?.localPlayerId ?? '') ?? 0; }

  selectSlot(slot: number): void {
    if (!this.inputSuspended) this.session?.selectSlot(slot);
  }

  /** Botón Abrir/Recoger del HUD: pulsa la acción de interacción en el próximo tick. */
  pressInteract(): void {
    if (!this.inputSuspended) this.input.pulse(Buttons.INTERACT);
  }

  /** Conecta la sesión con las vistas de cofres/objetos y el HUD. */
  private attachSession(session: GameSession): void {
    this.sessionSerial++;
    session.onMatchEvent = (e) => this.onMatchEvent(e);
    session.onCombatEvent = (e) => this.onCombatEvent(e);
    this.vitals = { ...session.combat.vitals };
    this.events.emit('vitals', this.vitals);
    this.localWeapon.sync(session.match.inventory);
    this.chestView?.sync(session.match.opened);
    this.pickupView.reset(session.match.pickups.values());
    this.interactKey = '';
    const inv = session.match.inventory;
    if (inv) this.events.emit('inventory', inv);
  }

  private onMatchEvent(e: ClientMatchEvent): void {
    switch (e.type) {
      case 'chestOpened': {
        this.chestView?.setOpened(e.chestId, true);
        if (this.diagOn) this.diagLog.event('chest', `cofre ${e.chestId}`, this.diagClock());
        const c = this.session?.match.chests[e.chestId];
        if (c) this.playAt('pickup', c);
        break;
      }
      case 'pickupAdded':
      case 'pickupUpdated':
        this.pickupView.add(e.pickup);
        if (e.type === 'pickupUpdated') this.pickupView.update(e.pickup);
        break;
      case 'pickupRemoved':
        this.pickupView.remove(e.id);
        break;
      case 'inventory': {
        this.localWeapon.sync(e.inventory);
        // Fase 15 (H7): sonido al recoger (sube la cantidad total de objetos o munición).
        const total = e.inventory.slots.reduce((n, it) => n + (it?.qty ?? 0), 0) + Object.values(e.inventory.ammo).reduce((n, v) => n + (v ?? 0), 0);
        if (this.lastInvTotal >= 0 && total > this.lastInvTotal) this.sound.play('pickup');
        this.lastInvTotal = total;
        this.events.emit('inventory', e.inventory);
        break;
      }
      case 'notice':
        this.events.emit('notice', e.code);
        break;
      case 'reset':
        this.buildOpen = false; this.buildCandidate = null; this.spectatedId = null;
        this.localWeapon.sync(this.session?.match.inventory ?? null);
        if (this.session) {
          this.chestView?.sync(this.session.match.opened);
          this.pickupView.reset(this.session.match.pickups.values());
          const inv = this.session.match.inventory;
          if (inv) this.events.emit('inventory', inv);
        }
        break;
    }
  }

  /** Calcula (con las mismas reglas que el servidor) qué se puede abrir o recoger. */
  private updateInteractTarget(session: GameSession): void {
    const local = session.localPlayer();
    const physics = this.physics;
    if (!local || !physics) return;
    const m = session.match;
    // Fase 16: una caja de suministros aterrizada al alcance tiene prioridad (como en la autoridad).
    const b = session.battle;
    if (b?.phase === 'running') for (const d of b.drops) {
      if (supplyHeight(d, this.airView?.elapsed ?? b.elapsed).landed && Math.hypot(d.x - local.position.x, d.z - local.position.z) <= SUPPLY.reach && Math.abs(d.ground - local.position.y) < 1.6) {
        const key = `supply:${d.id}`;
        if (key !== this.interactKey) { this.interactKey = key; this.events.emit('interact', { type: 'chest', id: -d.id, action: 'Abrir', label: 'Suministro' }); }
        return;
      }
    }
    const t: InteractTarget | null = findTarget(m.chests, m.opened, m.pickups.values(), local.position, (a, b) => physics.lineOfSight(a, b));
    const key = t ? `${t.type}:${t.id}:${t.type === 'pickup' ? m.pickups.get(t.id)?.item.qty : ''}` : '';
    if (key === this.interactKey) return;
    this.interactKey = key;
    if (!t) return this.events.emit('interact', null);
    if (t.type === 'chest') return this.events.emit('interact', { type: 'chest', id: t.id, action: 'Abrir', label: 'Cofre' });
    const p = m.pickups.get(t.id);
    this.events.emit('interact', { type: 'pickup', id: t.id, action: 'Recoger', label: p ? itemName(p.item) : 'Objeto' });
  }

  get worldLayout(): WorldLayout | null {
    return this.layout;
  }

  private buildSampleContext(): SampleContext {
    const c = this.sampleCtx;
    const cameras = this.cameras;
    const mode = cameras?.mode ?? 'isometric';
    c.cameraYaw = mode === 'isometric' ? null : (cameras?.yaw ?? 0);
    c.alwaysAim = mode === 'first';
    c.mouseAim = null;
    // Isométrica + botón derecho: apuntar hacia el cursor (respecto al personaje en pantalla).
    if (mode === 'isometric' && this.input.mouse.aimHeld && this.avatar && cameras) {
      const rect = this.engine.canvas.getBoundingClientRect();
      this.projected.copy(this.avatar.position).setY(this.avatar.position.y + 1).project(cameras.camera);
      const px = rect.left + ((this.projected.x + 1) / 2) * rect.width;
      const py = rect.top + ((1 - this.projected.y) / 2) * rect.height;
      const dx = this.input.mouse.cursor.x - px;
      const dy = py - this.input.mouse.cursor.y;
      const len = Math.hypot(dx, dy);
      if (len > 8) {
        this.mouseAimVec.x = dx / len;
        this.mouseAimVec.y = dy / len;
        c.mouseAim = this.mouseAimVec;
      }
    }
    return c;
  }

  /**
   * Cambia la calidad en vivo (sin recargar). Solo cambia el render: el mundo,
   * las colisiones y la cámara siguen idénticos.
   */
  /** Fase 15.2: datos del panel de diagnóstico (los que el motor ya mide). */
  diagnostics() {
    const f = this.engine.frameInfo();
    return { ...f, fps: f.fps, avgFps: f.avgFps, low1Fps: f.low1Fps, cpuMs: f.cpuMs, frameMs: f.frameMs, worstMs: f.worstMs, drawCalls: f.drawCalls, triangles: f.triangles, pixelRatio: f.pixelRatio, ...this.qualityState,
      animated: this.animatedCount, remotes: this.remotes.size, zombies: this.zombieView?.mesh.count ?? 0,
      // Fase 17.1: objetos, colliders, efectos, voces de audio y suministros activos.
      pickups: this.session?.match.pickups.size ?? 0, colliders: this.physics?.world.colliders.len() ?? 0, fx: this.fx.active,
      voices: this.sound.activeVoices, supplies: this.session?.battle?.drops?.length ?? 0, logged: this.diagLog.size };
  }

  /** Fase 17.1: registro local de diagnóstico (solo con el panel activado). */
  readonly diagLog = new DiagLog();
  private diagOn = false;
  private diagT0 = typeof performance !== 'undefined' ? performance.now() : 0;
  private diagClock(): number { return ((typeof performance !== 'undefined' ? performance.now() : 0) - this.diagT0) / 1000; }
  setDiagnostics(on: boolean): void {
    this.diagOn = on;
    this.engine.setDiagnostics(on);
    this.engine.onDiag = on ? (kind, detail) => this.diagLog.event(kind, detail, this.diagClock()) : null;
  }
  /** Una muestra (1 Hz desde el panel). */
  diagSample(): void {
    if (!this.diagOn) return;
    const d = this.diagnostics();
    this.diagLog.sample({renderWidth:d.renderWidth,renderHeight:d.renderHeight,renderPixels:d.renderPixels,resolutionScale:d.resolutionScale,gpuMs:d.gpuMs,resolutionMode:d.resolutionMode, ...this.engine.resourceInfo(), audioSources:this.sound.activeSources,replayTicks:this.online()?.reconcileStats.replayTicks??0, t: this.diagClock(), fps: d.fps, avg: Math.round(d.avgFps), low: Math.round(d.low1Fps), ms: d.frameMs, cpu: d.cpuMs, dc: d.drawCalls, tri: d.triangles, pr: d.pixelRatio,
      q: `${d.selected}/${d.effective}`, pickups: d.pickups, colliders: d.colliders, fx: d.fx, voices: d.voices, animated: d.animated, zombies: d.zombies, supplies: d.supplies });
  }
  diagReport(header: Record<string, string | number>): string {const d=this.diagnostics();return this.diagLog.report({...header,renderizador:d.renderer,resolucion3D:`${d.renderWidth}x${d.renderHeight}`,viewport:`${d.screenWidth}x${d.screenHeight}`,pixeles:d.renderPixels,escalaNativa:d.resolutionScale,resolucion:d.resolutionMode,GPUms:d.gpuMs??'n/d'}); }
  /** Calidad elegida por el jugador (Ajustes) y efectiva (puede ser una bajada automática). */
  private selectedTier: QualityTier = 'normal';
  get resolutionMode():ResolutionMode{return this.engine.resolutionMode;}
  setResolution(mode:ResolutionMode):void{this.engine.setResolution(mode);}
  get qualityState(): { selected: QualityTier; effective: QualityTier; automatic: boolean } {
    return { selected: this.selectedTier, effective: this.quality.tier, automatic: this.engine.autoReduced };
  }
  /** Elección del jugador: se guarda y anula cualquier bajada automática. */
  setQuality(tier: QualityTier): void {
    this.selectedTier = tier;
    saveQuality(tier);
    this.applyQuality(tier, false);
  }
  private applyQuality(tier: QualityTier, automatic: boolean): void {
    if (this.diagOn) this.diagLog.event('quality', `${tier}${automatic ? ' (automática)' : ''}`, this.diagClock());
    this.engine.autoReduced = automatic;
    if (tier === this.quality.tier) return;
    const q = buildQuality(tier, window.devicePixelRatio || 1, this.isTouch);
    this.quality = q;
    this.engine.setQuality(q);
    this.applyVisualBudget();
    this.buildingView?.setShadows(q.shadows);
    this.lighting?.setShadows(q);
    for (const o of this.shadowCasters) o.castShadow = q.shadows;
    for (const a of this.allAvatars()) a.castShadow = q.shadows;
    this.blobs.visible = q.blobShadows;
    // El selector de Ajustes muestra la calidad ELEGIDA; la efectiva va en el panel de información.
    if (!automatic) this.events.emit('quality', tier);
  }

  private applyVisualBudget():void{const simple=minimalGraphics(this.quality.tier);this.stormView?.setSimple(simple);this.fx.decorative=!simple;}
  private syncRemotes(session: GameSession): void {
    const seen = this.seenRemotes;
    seen.clear();
    for (const st of session.players()) {
      if (st.id === session.localPlayerId) continue;
      seen.add(st.id);
      let av = this.remotes.get(st.id);
      const color=session.identity(st.id).color;
      if(av&&this.remoteColors.get(st.id)!==color){av.dispose();this.remotes.delete(st.id);av=undefined;}
      if (!av) {
        av = new PlayerAvatar(session.identity(st.id).color, this.quality.shadows);
        av.root.name = `remote:${st.id}`;
        this.engine.scene.add(av.root);
        this.remotes.set(st.id, av);
        this.remoteColors.set(st.id,color);
        av.pushState(st, true);
        this.engine.refreshMaterials?.();
      } else {
        av.pushState(st);
      }
    }
    for (const [id, av] of this.remotes) {
      if (seen.has(id)) continue;
      av.dispose();
      this.remotes.delete(id);
      this.remoteColors.delete(id);
      this.weapons.release(id);
      this.heldMatrix.delete(id);
    }
  }

  private clearRemotes(): void {
    for (const [id, av] of this.remotes) {
      av.dispose();
      this.weapons.release(id);
      this.heldMatrix.delete(id);
    }
    this.remotes.clear();
    this.remoteColors.clear();
  }

  /** Sustituye el avatar local (p. ej. para usar el color asignado por la sala). */
  private replaceLocalAvatar(color: number): void {
    const local = this.session?.localPlayer();
    if (!local) return;
    this.avatar?.dispose();
    this.localColor=color;
    this.avatar = new PlayerAvatar(color, this.quality.shadows);
    this.engine.scene.add(this.avatar.root);this.engine.refreshMaterials?.();
    this.avatar.pushState(local, true);
    this.avatar.render(1, 0);
  }

  private online(): OnlineSession | null {
    return this.session?.kind === 'online' ? (this.session as OnlineSession) : null;
  }

  get netStatus(): NetStatus {
    return this.connecting?'connecting':this.online()?.status??'offline';
  }

  /**
   * Pasa al modo en línea. Si falla, sigue en modo offline y emite el motivo.
   * El mundo local (mapa, física) se reutiliza: solo cambia la sesión.
   */
  async goOnline(req: OnlineRequest): Promise<void> {
    if (!this.physics || !this.layout || this.connecting || this.online()) return;
    this.connecting = true;
    const abort = new AbortController();
    this.connectionAbort = abort;
    this.events.emit('net', { status: 'connecting' });
    let current: OnlineSession | null = null;
    try {
      const { OnlineSession } = await import('@/net/OnlineSession');
      const online = await OnlineSession.connect({
        building: this.buildingWorld ?? undefined,
        signal: abort.signal,
        url: req.url,
        name: req.name,skin:req.skin??loadProfile().skin,mode:req.mode,visibility:req.visibility,
        code: req.code ?? '',
        physics: this.physics,
        seed: this.layout.seed,
        chests: this.layout.chests,
        onInfo: (info) => {
          // Solo cuenta cuando ya es la sesión activa (evita eventos durante la conexión).
          if (!current || this.session !== current) return;
          this.events.emit('net', info);
          if (info.status === 'disconnected') this.fallbackReason = info.reason ?? 'Conexión perdida';
        },
      });
      if (this.disposed) {
        online.dispose();
        return;
      }
      const old = this.session;
      if (old) {
        this.weapons.release(old.localPlayerId);
        this.heldMatrix.delete(old.localPlayerId);
      }
      this.clearRemotes();
      this.session = online;
      this.session.setAutoPickup?.(this.autoPickup);
      current = online;
      old?.dispose();
      this.attachSession(online);
      this.replaceLocalAvatar(online.identity(online.localPlayerId).color);
      if (this.avatar) this.engine.iso.snapTo(this.avatar.position);
      this.events.emit('net', { ...online.info });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.events.emit('net', { status: 'offline', reason });
    } finally {
      this.connecting = false;
      if (this.connectionAbort === abort) this.connectionAbort = null;
    }
  }

  /** Vuelve al modo offline conservando la posición actual del jugador. */
  goOffline(reason?: string): void {
    const online = this.online();
    if (!this.physics || !online) return;
    const pos = { ...online.localPlayer().position };
    online.dispose();
    this.clearRemotes();
    // Sin conexión la partida empieza de nuevo: cofres cerrados y el hacha de siempre.
    this.weapons.release(online.localPlayerId);
    this.heldMatrix.delete(online.localPlayerId);
    this.session = new OfflineSession(this.physics, pos, 'Jugador', this.layout?.chests ?? [], undefined, this.layout ? this.dummySpots(this.layout) : [], this.buildingWorld ?? undefined);
    this.session.setAutoPickup?.(this.autoPickup);
    this.attachSession(this.session);
    this.session.setProfile?.(loadProfile());
    this.replaceLocalAvatar(loadProfile().skin);
    this.events.emit('net', reason ? { status: 'offline', reason } : { status: 'offline' });
  }

  /** Para depuración y pruebas e2e (?debug). */
  debugState(): {
    trees: number;
    structures: { id: string; inside: InsideState }[];
    players: readonly import('@shared/types').PlayerState[];
    zoom: number;
    net: NetStatus;
    remoteAvatars: number;
    camera: { mode: CameraMode; distance: number; hit: number | null; yaw: number; avatarVisible: boolean };
    combat: { vitals: Vitals; heldItems: number; fx: number };
  } {
    return {
      combat: { vitals: { ...this.vitals }, heldItems: this.weapons.count, fx: this.fx.active },
      camera: {
        mode: this.cameraMode,
        distance: this.cameras?.distance ?? 0,
        hit: this.cameras?.lastHit ?? null,
        yaw: this.cameras?.yaw ?? 0,
        avatarVisible: this.avatar?.root.visible ?? true,
      },
      net: this.netStatus,
      remoteAvatars: this.remotes.size,
      trees: this.layout?.trees.length ?? 0,
      structures: this.structures.map((s) => ({ id: s.placed.def.id, inside: s.state })),
      players: this.session?.players() ?? [],
      zoom: this.engine.iso.zoom,
    };
  }

  /** Solo depuración (?debug, sin conexión): da un objeto al jugador local. */
  debugGive(item: import('@shared/items').ItemStack): void {
    const s = this.session;
    if (!(s instanceof OfflineSession)) return;
    const inv = s.state.inventory(s.localPlayerId);
    if (!inv) return;
    s.state.setInventory(s.localPlayerId, addItem(inv, item).inventory);
  }

  /** Solo depuración: teletransporta al jugador local. */
  debugTeleport(x: number, y: number, z: number): void {
    if (this.session instanceof OfflineSession) this.session.local.teleport({ x, y, z });
  }

  dispose(): void {
    this.disposed = true;
    this.connectionAbort?.abort();
    this.clearRemotes();
    this.avatar?.dispose();
    this.weapons.dispose();
    this.fx.dispose();
    this.overlay?.dispose();
    this.nameTags?.dispose();
    this.sound.dispose();
    this.stormView?.dispose();
    this.airView?.dispose();
    this.zombieView?.dispose();
    this.supplyView?.dispose();
    this.buildingView?.dispose();
    this.engine.dispose();
    this.input.dispose();
    this.session?.dispose();
    this.buildingWorld?.dispose();
    this.physics?.dispose();
    disposeAvatarResources();
    this.events.clear();
  }
}
