import { BackSide, CylinderGeometry, FrontSide, Mesh, ShaderMaterial } from 'three';
import type { Circle } from '@shared/battle/zone';
import type { TerrainParams } from '@shared/world/terrain';

/** Altura de la barrera (m): supera tejados y el mirador; el avión vuela por encima. */
export const STORM_WALL = { bottom: -4, height: 46, segments: 72 } as const;

const vertex = /* glsl */ `
varying vec2 vUv;
varying float vY;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vY = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const fragment = /* glsl */ `
uniform float uTime;
uniform float uRadius;
uniform float uPulse;
varying vec2 vUv;
varying float vY;
void main() {
  #ifdef BR_SIMPLE_STORM
  // Misma barrera, geometría, lado y transparencia; sin trigonometría por píxel.
  gl_FragColor=vec4(0.50,0.20,0.78,0.38*(1.0-vUv.y)*(0.9+0.25*uPulse));
  return;
  #endif
  // Franjas verticales que suben despacio + bandas horizontales: se nota el borde sin tapar el combate.
  float around = vUv.x * max(8.0, uRadius * 1.1);
  float streak = 0.5 + 0.5 * sin(around * 6.2831 + vY * 0.35 - uTime * 2.2);
  float band = smoothstep(0.82, 1.0, 0.5 + 0.5 * sin(vY * 0.9 - uTime * 3.0));
  float fade = (1.0 - smoothstep(0.55, 1.0, vUv.y)) * smoothstep(0.0, 0.08, vUv.y);
  // Fase 15: morado claro sobre el cielo (mezcla normal, no aditiva: antes se veía azul/blanca).
  vec3 deep = vec3(0.36, 0.12, 0.62);
  vec3 violet = vec3(0.62, 0.26, 0.92);
  vec3 color = mix(deep, violet, streak) + band * vec3(0.18, 0.06, 0.22);
  float alpha = (0.30 + 0.16 * streak + 0.18 * band) * fade * (0.9 + 0.25 * uPulse);
  gl_FragColor = vec4(color, alpha);
}`;

/**
 * Barrera de energía de la tormenta: UN cilindro abierto (1 draw call, sin texturas ni
 * sombras) escalado al círculo actual. Aditiva, sin escribir profundidad: deja ver a través.
 */
export class StormView {
  readonly mesh: Mesh<CylinderGeometry, ShaderMaterial>;
  private time = 0;
  constructor(_terrain: TerrainParams) {
    const geometry = new CylinderGeometry(1, 1, 1, STORM_WALL.segments, 1, true);
    geometry.translate(0, 0.5, 0);
    const material = new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, side: BackSide, 
      uniforms: { uTime: { value: 0 }, uRadius: { value: 1 }, uPulse: { value: 0 } },
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
    this.mesh.matrixAutoUpdate = false;
  }
  setSimple(simple:boolean):void{const mat=this.mesh.material;if(Boolean(mat.defines.BR_SIMPLE_STORM)===simple)return;mat.defines.BR_SIMPLE_STORM=simple?1:0;if(!simple)delete mat.defines.BR_SIMPLE_STORM;mat.needsUpdate=true;}
  /** `outside` = el jugador seguido recibe daño: la barrera late más fuerte. */
  /**
   * Fase 15.2: se dibuja UNA sola cara (la mitad de fragmentos transparentes): la interior
   * cuando la cámara está dentro de la zona y la exterior cuando está fuera. `camX/camZ` = cámara.
   */
  update(circle: Circle | null, dt = 0, outside = false, camX = NaN, camZ = NaN): void {
    const m = this.mesh;
    m.visible = circle !== null && circle.radius > 0.05;
    if (!circle || !m.visible) return;
    this.time = (this.time + dt) % 1000;
    const u = m.material.uniforms;
    u.uTime!.value = this.time;
    u.uRadius!.value = circle.radius;
    u.uPulse!.value = outside ? 0.5 + 0.5 * Math.sin(this.time * 6.2831) : 0;
    const camInside = !Number.isFinite(camX) || Math.hypot(camX - circle.x, camZ - circle.z) < circle.radius;
    const side = camInside ? BackSide : FrontSide;
    if (m.material.side !== side) { m.material.side = side; m.material.needsUpdate = true; }
    m.position.set(circle.x, STORM_WALL.bottom, circle.z);
    m.scale.set(circle.radius, STORM_WALL.height, circle.radius);
    m.updateMatrix();
  }
  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
