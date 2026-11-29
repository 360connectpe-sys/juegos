import { DynamicDrawUsage, Sphere, type Frustum, Color, Euler, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { BoxGeometry } from 'three';
import { ITEMS, type ItemKind, type ItemStack } from '@shared/items';
import type { Pickup } from '@shared/match/MatchState';
import type { Vec3 } from '@shared/types';
import type { ChestPlacement } from '@shared/world/layout';
import { CHEST } from '@shared/world/structures';
import { box, merge, paint, transform } from './geometry';

/** Material compartido por cofres y objetos (color por vértice + tinte por instancia). */
let lootMaterial: MeshLambertMaterial | null = null;
const material = () => (lootMaterial ??= new MeshLambertMaterial({ vertexColors: true }));

const LID_OPEN = 1.9; // rad
const CLOSED_TINT = new Color(1, 1, 1);
const OPENED_TINT = new Color(0.55, 0.55, 0.58);
const HINGE = new Vector3(0, CHEST.height * 0.68, -CHEST.depth / 2);

/**
 * Todos los cofres del mapa con 2 InstancedMesh (cuerpo y tapa): 2 draw
 * calls tengan los cofres que tengan. Al abrirse, la tapa gira sobre su
 * bisagra durante 0,4 s; solo se actualizan los que se están animando.
 */
export class ChestView {
  readonly body: InstancedMesh;
  readonly lid: InstancedMesh;
  private readonly base: Matrix4[];
  private readonly angle: number[];
  private readonly target: number[];
  /** Fase 17: rebote corto de la tapa al abrirse (0 = sin rebote). */
  private readonly overshoot: number[];
  private readonly m = new Matrix4();
  private readonly hinge = new Matrix4();
  private readonly rot = new Matrix4();

  constructor(readonly chests: readonly ChestPlacement[], castShadow: boolean) {
    const bodyH = HINGE.y;
    const bodyGeo = merge([
      box(CHEST.width, bodyH, CHEST.depth, '#8b5a2b', 0, bodyH / 2, 0),
      box(CHEST.width + 0.02, 0.06, CHEST.depth + 0.02, '#5e3b1c', 0, 0.03, 0),
      box(0.08, bodyH + 0.01, CHEST.depth + 0.03, '#d9b44a', -CHEST.width * 0.32, bodyH / 2, 0),
      box(0.08, bodyH + 0.01, CHEST.depth + 0.03, '#d9b44a', CHEST.width * 0.32, bodyH / 2, 0),
    ]);
    const lidH = CHEST.height - bodyH;
    // Tapa con el pivote en la bisagra (borde trasero superior).
    const lidGeo = merge([
      box(CHEST.width + 0.02, lidH, CHEST.depth + 0.02, '#a06a35', 0, lidH / 2, CHEST.depth / 2),
      box(0.16, 0.14, 0.04, '#e8c35a', 0, 0.02, CHEST.depth + 0.02),
      box(0.08, lidH + 0.01, CHEST.depth + 0.04, '#d9b44a', -CHEST.width * 0.32, lidH / 2, CHEST.depth / 2),
      box(0.08, lidH + 0.01, CHEST.depth + 0.04, '#d9b44a', CHEST.width * 0.32, lidH / 2, CHEST.depth / 2),
    ]);
    const n = Math.max(chests.length, 1);
    this.body = new InstancedMesh(bodyGeo, material(), n);
    this.lid = new InstancedMesh(lidGeo, material(), n);
    this.body.name = 'chests';
    this.lid.name = 'chest-lids';
    this.body.count = this.lid.count = chests.length;
    this.base = chests.map((c) => new Matrix4().compose(new Vector3(c.x, c.y, c.z), new Quaternion().setFromEuler(new Euler(0, c.yaw, 0)), new Vector3(1, 1, 1)));
    this.angle = chests.map(() => 0);
    this.target = chests.map(() => 0);
    this.overshoot = chests.map(() => 0);
    chests.forEach((_, i) => { this.body.setColorAt(i, CLOSED_TINT); this.lid.setColorAt(i, CLOSED_TINT); });
    this.hinge.makeTranslation(HINGE.x, HINGE.y, HINGE.z);
    chests.forEach((_, i) => {
      this.body.setMatrixAt(i, this.base[i]!);
      this.writeLid(i);
    });
    this.body.instanceMatrix.needsUpdate = true;
    this.lid.instanceMatrix.needsUpdate = true;
    void castShadow;
    for (const mesh of [this.body, this.lid]) {
      // Los cofres son bajos: su sombra apenas se ve y costaría 2 draw calls más.
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.matrixAutoUpdate = false;
    }
  }

  /** Los cofres no proyectan sombra en ninguna calidad (ver constructor). */
  set castShadow(_v: boolean) {
    this.body.castShadow = this.lid.castShadow = false;
  }

  private writeLid(i: number): void {
    this.rot.makeRotationX(-this.angle[i]!);
    this.m.multiplyMatrices(this.base[i]!, this.hinge).multiply(this.rot);
    this.lid.setMatrixAt(i, this.m);
  }

  /** Estado de todos los cofres (al cambiar de sesión). `instant` sin animación. */
  sync(opened: readonly boolean[], instant = true): void {
    opened.forEach((o, i) => this.setOpened(i, o, instant));
  }

  setOpened(id: number, open: boolean, instant = false): void {
    if (id < 0 || id >= this.chests.length) return;
    this.target[id] = open ? LID_OPEN : 0;
    // Fase 17: un cofre abierto se ve claramente apagado (tinte por instancia, sin material nuevo).
    const c = open ? OPENED_TINT : CLOSED_TINT;
    this.body.setColorAt(id, c); this.lid.setColorAt(id, c);
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    if (this.lid.instanceColor) this.lid.instanceColor.needsUpdate = true;
    this.overshoot[id] = open && !instant ? 0.0001 : 0;
    if (instant) {
      this.angle[id] = this.target[id]!;
      this.writeLid(id);
      this.lid.instanceMatrix.needsUpdate = true;
    }
  }

  /** Anima las tapas que se están abriendo (normalmente ninguna: coste 0). */
  update(dt: number): void {
    let changed = false;
    for (let i = 0; i < this.angle.length; i++) {
      const a = this.angle[i]!;
      const t = this.target[i]!;
      if (a === t && this.overshoot[i]! > 0) {
        // Rebote: la tapa pasa un poco de su tope y vuelve (0,25 s).
        const k = (this.overshoot[i]! += dt) / 0.25;
        this.angle[i] = t + Math.sin(Math.min(1, k) * Math.PI) * 0.22;
        if (k >= 1) { this.overshoot[i] = 0; this.angle[i] = t; }
        this.writeLid(i);
        this.angle[i] = t;
        changed = true;
        continue;
      }
      if (a === t) continue;
      const step = (LID_OPEN / 0.4) * dt;
      this.angle[i] = Math.abs(t - a) <= step ? t : a + Math.sign(t - a) * step;
      this.writeLid(i);
      changed = true;
    }
    if (changed) this.lid.instanceMatrix.needsUpdate = true;
  }
}

type Category = 'weapon' | 'ammo' | 'heal' | 'attachment';
const RARITY_TINT: Record<string, string> = { common: '#c9ced6', rare: '#4d9de0', epic: '#b35cff' };
const AMMO_TINT: Partial<Record<ItemKind, string>> = { ammo_light: '#f2c94c', ammo_medium: '#6fcf97', ammo_shells: '#eb5757', wood: '#9a6a3a' };

export function pickupTint(item: ItemStack): Color {
  if (item.rarity) return new Color(RARITY_TINT[item.rarity] ?? '#ffffff');
  return new Color(AMMO_TINT[item.kind] ?? '#ffffff');
}

const categoryOf = (item: ItemStack): Category => {
  const c = ITEMS[item.kind].category;
  // Fase 17: la madera soltada reutiliza la malla de munición (tinte marrón): 0 draw calls nuevas.
  return c === 'weapon' ? 'weapon' : c === 'ammo' || c === 'resource' ? 'ammo' : c === 'attachment' ? 'attachment' : 'heal';
};

/**
 * Objetos en el suelo: 4 InstancedMesh (armas, munición, botiquines, miras) con
 * color por instancia (rareza o tipo de munición). Giran y flotan un poco
 * para verse; se recolocan como mucho unas decenas por frame.
 */
interface PickupEntry {cat:Category;p:Pickup;color:Color;dirty:boolean;distance:number}
const CATEGORIES:readonly Category[]=['weapon','ammo','heal','attachment'];
export class PickupView {
  static readonly CAPACITY = 256;
  readonly meshes: Record<Category, InstancedMesh>;
  private readonly where=new Map<number,PickupEntry>();
  private readonly visible:Record<Category,PickupEntry[]>={weapon:[],ammo:[],heal:[],attachment:[]};
  private readonly owners:Record<Category,number[]>={weapon:[],ammo:[],heal:[],attachment:[]};
  private readonly sphere=new Sphere(new Vector3(),.7);
  private loading=false;
  private lastFrustum:Frustum|undefined;
  private lastViewer:Vec3|undefined;
  private enabled=true;
  animated=0;
  private time = 0;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly up = new Vector3(0, 1, 0);

  constructor() {
    const weapon = merge([box(0.75, 0.13, 0.16, '#ffffff', 0, 0, 0), box(0.14, 0.24, 0.12, '#5b4636', -0.18, -0.15, 0), box(0.12, 0.1, 0.1, '#3a3a3a', 0.36, 0.02, 0)]);
    const ammo = merge([box(0.32, 0.22, 0.22, '#ffffff', 0, 0, 0), box(0.34, 0.05, 0.24, '#3a3a3a', 0, 0.09, 0)]);
    const heal = merge([
      transform(paint(new BoxGeometry(0.38, 0.26, 0.3), '#ffffff'), 0, 0, 0),
      box(0.22, 0.06, 0.02, '#e04848', 0, 0, 0.16),
      box(0.06, 0.2, 0.02, '#e04848', 0, 0, 0.16),
    ]);
    const make = (geo: typeof weapon, name: string) => {
      const mesh = new InstancedMesh(geo, material(), PickupView.CAPACITY);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false; // sin objetos no se dibuja (ni gasta draw call en la pasada de sombras)
      mesh.name = name;
      mesh.frustumCulled = false; // los objetos están repartidos; son 4 draw calls como mucho
      mesh.setColorAt(0, new Color(1, 1, 1));
      mesh.instanceColor!.setUsage(DynamicDrawUsage);
      return mesh;
    };
    const attachment = merge([box(.28,.19,.4,'#454851',0,.04,0),box(.285,.15,.02,'#67bacb',0,.04,.21),box(.16,.06,.18,'#777b83',0,-.08,0)]);
    this.meshes = { attachment: make(attachment, 'pickups-scopes'), weapon: make(weapon, 'pickups-weapons'), ammo: make(ammo, 'pickups-ammo'), heal: make(heal, 'pickups-heal') };
  }

  get size():number{return this.where.size;}
  reset(pickups:Iterable<Pickup>):void {
    this.where.clear();this.loading=true;
    for(const cat of CATEGORIES){this.owners[cat].length=0;this.meshes[cat].count=0;}
    for(const p of pickups)this.add(p);
    this.loading=false;this.animate(0,this.lastFrustum,this.lastViewer,this.enabled);
  }
  add(p:Pickup):void {
    if(this.where.has(p.id)){this.update(p);return;}
    // No perder objetos lógicos al agotar el buffer GPU. Se seleccionan los visibles más cercanos.
    this.where.set(p.id,{p,cat:categoryOf(p.item),color:pickupTint(p.item),dirty:true,distance:0});
    if(!this.loading)this.animate(0,this.lastFrustum,this.lastViewer,this.enabled);
  }
  update(p:Pickup):void {
    const w=this.where.get(p.id);if(!w){this.add(p);return;}
    w.p=p;w.cat=categoryOf(p.item);w.color.copy(pickupTint(p.item));w.dirty=true;
  }
  remove(id:number):void {if(this.where.delete(id))this.animate(0,this.lastFrustum,this.lastViewer,this.enabled);}
  private place(w:PickupEntry,index:number):void {
    const id=w.p.id,spin=this.time*1.6+id;
    this.q.setFromAxisAngle(this.up,spin);this.v.set(w.p.x,w.p.y+.35+Math.sin(this.time*2.4+id)*.06,w.p.z);
    this.m.compose(this.v,this.q,this.one);this.meshes[w.cat].setMatrixAt(index,this.m);this.animated++;
  }
  /** Frustum y distancia comunes a las calidades; los objetos invisibles no animan ni suben matrices. */
  animate(dt:number,frustum?:Frustum,viewer?:Vec3,enabled=true):void {
    this.time+=dt;this.lastFrustum=frustum;this.lastViewer=viewer;this.enabled=enabled;this.animated=0;
    for(const cat of CATEGORIES)this.visible[cat].length=0;
    if(enabled)for(const w of this.where.values()){
      const p=w.p;w.distance=viewer?(p.x-viewer.x)**2+(p.y-viewer.y)**2+(p.z-viewer.z)**2:0;
      if(viewer&&w.distance>60*60)continue;
      if(frustum){this.sphere.center.set(p.x,p.y+.4,p.z);if(!frustum.intersectsSphere(this.sphere))continue;}
      this.visible[w.cat].push(w);
    }
    for(const cat of CATEGORIES){
      const list=this.visible[cat],mesh=this.meshes[cat],owners=this.owners[cat];
      if(list.length>PickupView.CAPACITY)list.sort((a,b)=>a.distance-b.distance||a.p.id-b.p.id);
      const count=Math.min(list.length,PickupView.CAPACITY);let colorChanged=false;
      for(let i=0;i<count;i++){const w=list[i]!;this.place(w,i);
        if(owners[i]!==w.p.id||w.dirty){mesh.setColorAt(i,w.color);mesh.instanceColor!.addUpdateRange(i*3,3);owners[i]=w.p.id;w.dirty=false;colorChanged=true;}
      }
      mesh.count=count;mesh.visible=count>0;
      if(count){mesh.instanceMatrix.clearUpdateRanges();mesh.instanceMatrix.addUpdateRange(0,count*16);mesh.instanceMatrix.needsUpdate=true;}
      if(colorChanged&&mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
  }
}
