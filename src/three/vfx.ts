import * as THREE from 'three';
import type { SealId } from '../types/game';

/**
 * HandSeal Arena — GPU 粒子特效系統
 *
 * - 單一 InstancedBufferGeometry + ShaderMaterial：數千顆粒子只需 1 次 draw call
 * - 程序化形狀（柔光 / 拖尾火花 / 四芒星 / 光環 / 碎片 / 霧氣），不需貼圖
 * - 依速度在螢幕空間拉長的拖尾火花（velocity-stretched sparks）
 * - 固定數量的燈光池：燈光數量永不改變，避免 three.js 重新編譯 shader 造成卡頓
 * - 各元素專屬命中、拖尾、蓄力、首領氣場等特效配方
 */

export type VfxElement = SealId | 'arcane';

export const Shape = {
  GLOW: 0,
  SPARK: 1,
  STAR: 2,
  RING: 3,
  SHARD: 4,
  MIST: 5,
} as const;
export type ShapeId = (typeof Shape)[keyof typeof Shape];

/** 給 UI / 3D 共用的高彩度元素色（暗色背景上可讀） */
export const ELEMENT_HEX: Record<VfxElement, string> = {
  fire: '#ff6a1f',
  water: '#3fb2ff',
  thunder: '#ffe11a',
  earth: '#2ee06a',
  arcane: '#9fd0ff',
};

const PALETTE_HEX: Record<VfxElement, { core: string; glow: string; deep: string }> = {
  fire: { core: '#fff0c4', glow: '#ff7a2e', deep: '#d8261a' },
  water: { core: '#e8f7ff', glow: '#48b6ff', deep: '#2357e0' },
  thunder: { core: '#fffbe6', glow: '#ffd84a', deep: '#a970ff' },
  earth: { core: '#effff2', glow: '#5fe3a1', deep: '#e0b04e' },
  arcane: { core: '#ffffff', glow: '#8cb8ff', deep: '#b26cff' },
};

interface Palette {
  core: THREE.Color;
  glow: THREE.Color;
  deep: THREE.Color;
}

const PALETTES: Record<VfxElement, Palette> = Object.fromEntries(
  (Object.keys(PALETTE_HEX) as VfxElement[]).map((k) => [
    k,
    {
      core: new THREE.Color(PALETTE_HEX[k].core),
      glow: new THREE.Color(PALETTE_HEX[k].glow),
      deep: new THREE.Color(PALETTE_HEX[k].deep),
    },
  ])
) as Record<VfxElement, Palette>;

export function getPalette(el: VfxElement): Palette {
  return PALETTES[el] || PALETTES.arcane;
}

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  sizeEnd?: number;
  color: THREE.Color;
  colorEnd?: THREE.Color;
  /** HDR 亮度倍率（>1 觸發 bloom） */
  intensity?: number;
  alpha?: number;
  /** 每秒指數阻尼係數 */
  drag?: number;
  /** 向下重力（負值 = 上升） */
  gravity?: number;
  /** 以速度 × stretch 秒作為拖尾長度 */
  stretch?: number;
  /** 靜態拖尾軸（閃電線段用），世界座標長度 */
  axisX?: number;
  axisY?: number;
  axisZ?: number;
  shape?: ShapeId;
  rotation?: number;
  spin?: number;
  /** 0..1 閃爍強度 */
  flicker?: number;
  delay?: number;
}

export interface RingSpec {
  mode: 'ground' | 'billboard';
  color: THREE.Color;
  r0?: number;
  r1: number;
  life: number;
  thickness?: number;
  intensity?: number;
  alpha?: number;
  delay?: number;
}

const MAX_PARTICLES = 4200;
const MAX_RINGS = 28;
const LIGHT_POOL = 4;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _c = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);

function randomUnit(out: THREE.Vector3): THREE.Vector3 {
  const u = Math.random() * 2 - 1;
  const t = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

const PARTICLE_VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iAxis;
attribute vec4 iColor;
attribute vec4 iParams; // x: size, y: shape, z: rotation
uniform float uPxH; // 渲染緩衝區高度（像素）

varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vShape;
varying float vStreak;

void main() {
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  vec3 axV = (modelViewMatrix * vec4(iAxis, 0.0)).xyz;
  vec2 ax = axV.xy;
  float len = length(ax);
  // 至少佔 ~1.1 個像素，避免低解析度下閃爍消失
  float minSize = 1.1 * max(0.05, -mv.z) / max(1.0, projectionMatrix[1][1] * uPxH * 0.5);
  float size = iParams.x > 0.0 ? max(iParams.x, minSize) : 0.0;
  vec2 c = position.xy;
  vec2 off;
  if (len > 0.0001) {
    vec2 dir = ax / len;
    vec2 perp = vec2(-dir.y, dir.x);
    off = dir * c.x * (len * 0.5 + size) + perp * c.y * size;
    vStreak = 1.0;
  } else {
    float cs = cos(iParams.z);
    float sn = sin(iParams.z);
    off = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * size;
    vStreak = 0.0;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vUv = c;
  vColor = iColor.rgb;
  vAlpha = iColor.a;
  vShape = iParams.y;
}
`;

const PARTICLE_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vShape;
varying float vStreak;

// 8-bit 風：全部硬邊形狀，透明度分 4 階
void main() {
  vec2 uv = vUv;
  vec2 q = abs(uv);
  float box = max(q.x, q.y);
  float dia = q.x + q.y;
  float a = 0.0;
  float hot = 0.0;

  if (vShape < 0.5) {
    // 菱形光點（核心白熱）
    a = step(dia, 0.95);
    hot = step(dia, 0.42);
  } else if (vShape < 1.5) {
    // 方塊火花 / 拖尾長條
    if (vStreak > 0.5) {
      a = step(q.y, 0.7) * step(-1.0, uv.x) * step(uv.x, 1.0);
      a *= uv.x > -0.2 ? 1.0 : 0.5;
      hot = step(q.y, 0.3) * step(0.2, uv.x);
    } else {
      a = step(box, 0.8);
      hot = step(box, 0.35);
    }
  } else if (vShape < 2.5) {
    // 十字星
    float cross = max(step(q.x, 0.2) * step(q.y, 1.0), step(q.y, 0.2) * step(q.x, 1.0));
    a = max(cross, step(box, 0.32));
    hot = step(box, 0.32);
  } else if (vShape < 3.5) {
    // 方框光環
    a = step(box, 0.95) * (1.0 - step(box, 0.72));
    hot = 0.0;
  } else if (vShape < 4.5) {
    // 方形碎片
    a = step(box, 0.75);
    hot = step(uv.x, -0.25) * step(uv.y, -0.25) * a;
  } else {
    // 霧：棋盤格稀疏方塊（交給後製抖色）
    a = step(box, 0.9) * 0.45;
  }

  a *= vAlpha;
  a = floor(a * 4.0 + 0.5) / 4.0;
  if (a < 0.01) discard;
  float lum = max(vColor.r, max(vColor.g, vColor.b));
  vec3 col = mix(vColor, vec3(lum), clamp(hot, 0.0, 1.0) * 0.8);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RING_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uThickness;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(p);
  float edge = 1.0 - uThickness;
  float r = (d - edge) / max(0.001, uThickness);
  float ring = step(abs(r), 0.9);
  float inner = step(edge - uThickness * 2.5, d) * (1.0 - step(edge, d)) * 0.25;
  float a = (ring + inner) * uAlpha * step(d, 1.0);
  a = floor(a * 4.0 + 0.5) / 4.0;
  if (a < 0.01) discard;
  vec3 col = mix(uColor, vec3(max(uColor.r, max(uColor.g, uColor.b))), ring * ring * 0.4);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

interface RingSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  life: number;
  r0: number;
  r1: number;
  thick: number;
  alpha: number;
  mode: 'ground' | 'billboard';
  color: THREE.Color;
  intensity: number;
}

interface LightSlot {
  light: THREE.PointLight;
  age: number;
  life: number;
  peak: number;
}

export class VfxSystem {
  readonly group = new THREE.Group();
  /** 0.35..1 — 「減少動態」時降低粒子量 */
  quality = 1;

  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private mesh: THREE.Mesh;
  private aPos: THREE.InstancedBufferAttribute;
  private aAxis: THREE.InstancedBufferAttribute;
  private aColor: THREE.InstancedBufferAttribute;
  private aParams: THREE.InstancedBufferAttribute;

  private count = 0;
  private px = new Float32Array(MAX_PARTICLES);
  private py = new Float32Array(MAX_PARTICLES);
  private pz = new Float32Array(MAX_PARTICLES);
  private vx = new Float32Array(MAX_PARTICLES);
  private vy = new Float32Array(MAX_PARTICLES);
  private vz = new Float32Array(MAX_PARTICLES);
  private ax = new Float32Array(MAX_PARTICLES);
  private ay = new Float32Array(MAX_PARTICLES);
  private az = new Float32Array(MAX_PARTICLES);
  private age = new Float32Array(MAX_PARTICLES);
  private life = new Float32Array(MAX_PARTICLES);
  private s0 = new Float32Array(MAX_PARTICLES);
  private s1 = new Float32Array(MAX_PARTICLES);
  private a0 = new Float32Array(MAX_PARTICLES);
  private drag = new Float32Array(MAX_PARTICLES);
  private grav = new Float32Array(MAX_PARTICLES);
  private stretch = new Float32Array(MAX_PARTICLES);
  private rot = new Float32Array(MAX_PARTICLES);
  private spin = new Float32Array(MAX_PARTICLES);
  private flick = new Float32Array(MAX_PARTICLES);
  private inten = new Float32Array(MAX_PARTICLES);
  private r0 = new Float32Array(MAX_PARTICLES);
  private g0 = new Float32Array(MAX_PARTICLES);
  private b0 = new Float32Array(MAX_PARTICLES);
  private r1 = new Float32Array(MAX_PARTICLES);
  private g1 = new Float32Array(MAX_PARTICLES);
  private b1 = new Float32Array(MAX_PARTICLES);
  private shape = new Uint8Array(MAX_PARTICLES);

  private rings: RingSlot[] = [];
  private ringDelays: Array<{ t: number; spec: RingSpec; x: number; y: number; z: number }> = [];
  private ringGeo = new THREE.PlaneGeometry(2, 2);
  private lights: LightSlot[] = [];

  constructor(scene: THREE.Scene) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
    this.aAxis = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4);
    this.aParams = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4);
    for (const a of [this.aPos, this.aAxis, this.aColor, this.aParams]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos);
    geo.setAttribute('iAxis', this.aAxis);
    geo.setAttribute('iColor', this.aColor);
    geo.setAttribute('iParams', this.aParams);
    geo.instanceCount = 0;
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { uPxH: { value: 240 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.group.add(this.mesh);

    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color() },
          uAlpha: { value: 0 },
          uThickness: { value: 0.1 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 19;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        mat,
        active: false,
        age: 0,
        life: 1,
        r0: 0,
        r1: 1,
        thick: 0.1,
        alpha: 1,
        mode: 'billboard',
        color: new THREE.Color(),
        intensity: 1,
      });
    }

    for (let i = 0; i < LIGHT_POOL; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 16, 1.6);
      this.group.add(light);
      this.lights.push({ light, age: 0, life: 0, peak: 0 });
    }

    scene.add(this.group);
  }


  /** 告知粒子 shader 目前渲染緩衝區高度（像素化解析度） */
  setPixelHeight(px: number) {
    this.mat.uniforms.uPxH.value = px;
  }

  /** 依品質縮放粒子數 */
  n(base: number): number {
    return Math.max(1, Math.round(base * this.quality));
  }

  spawn(s: ParticleSpec) {
    if (this.count >= MAX_PARTICLES) return;
    const i = this.count++;
    this.px[i] = s.x;
    this.py[i] = s.y;
    this.pz[i] = s.z;
    this.vx[i] = s.vx ?? 0;
    this.vy[i] = s.vy ?? 0;
    this.vz[i] = s.vz ?? 0;
    this.ax[i] = s.axisX ?? 0;
    this.ay[i] = s.axisY ?? 0;
    this.az[i] = s.axisZ ?? 0;
    this.age[i] = -(s.delay ?? 0);
    this.life[i] = Math.max(0.016, s.life);
    this.s0[i] = s.size;
    this.s1[i] = s.sizeEnd ?? s.size * 0.25;
    this.a0[i] = s.alpha ?? 1;
    this.drag[i] = s.drag ?? 0;
    this.grav[i] = s.gravity ?? 0;
    this.stretch[i] = s.stretch ?? 0;
    this.rot[i] = s.rotation ?? Math.random() * Math.PI * 2;
    this.spin[i] = s.spin ?? 0;
    this.flick[i] = s.flicker ?? 0;
    this.inten[i] = s.intensity ?? 1.6;
    const c0 = s.color;
    const c1 = s.colorEnd ?? s.color;
    this.r0[i] = c0.r;
    this.g0[i] = c0.g;
    this.b0[i] = c0.b;
    this.r1[i] = c1.r;
    this.g1[i] = c1.g;
    this.b1[i] = c1.b;
    this.shape[i] = s.shape ?? Shape.GLOW;
  }

  ring(x: number, y: number, z: number, spec: RingSpec) {
    if (spec.delay && spec.delay > 0) {
      this.ringDelays.push({ t: spec.delay, spec: { ...spec, delay: 0 }, x, y, z });
      return;
    }
    let slot = this.rings.find((r) => !r.active);
    if (!slot) {
      // 回收最老的光環
      slot = this.rings.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
    }
    slot.active = true;
    slot.age = 0;
    slot.life = spec.life;
    slot.r0 = spec.r0 ?? 0.2;
    slot.r1 = spec.r1;
    slot.thick = spec.thickness ?? 0.12;
    slot.alpha = spec.alpha ?? 1;
    slot.mode = spec.mode;
    slot.color.copy(spec.color);
    slot.intensity = spec.intensity ?? 1.8;
    slot.mesh.position.set(x, y, z);
    slot.mesh.visible = true;
    if (spec.mode === 'ground') {
      slot.mesh.rotation.set(-Math.PI / 2, 0, 0);
    }
  }

  flash(x: number, y: number, z: number, color: THREE.Color, intensity: number, life = 0.32, distance = 16) {
    let slot = this.lights[0];
    for (const l of this.lights) {
      const remain = l.life > 0 ? Math.max(0, 1 - l.age / l.life) * l.peak : 0;
      const best = slot.life > 0 ? Math.max(0, 1 - slot.age / slot.life) * slot.peak : 0;
      if (remain < best) slot = l;
    }
    slot.light.position.set(x, y, z);
    slot.light.color.copy(color);
    slot.light.distance = distance;
    slot.age = 0;
    slot.life = life;
    slot.peak = intensity;
    slot.light.intensity = intensity;
  }

  /** 程序化鋸齒閃電（中點位移），每段是一顆靜態拖尾粒子 */
  bolt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    color: THREE.Color,
    opts: { width?: number; life?: number; jitter?: number; depth?: number; branches?: number; intensity?: number } = {}
  ) {
    const width = opts.width ?? 0.05;
    const life = opts.life ?? 0.16;
    const jitter = opts.jitter ?? 0.32;
    const depth = opts.depth ?? 4;
    const branches = opts.branches ?? 2;
    const intensity = opts.intensity ?? 3.2;

    let pts: THREE.Vector3[] = [from.clone(), to.clone()];
    const len = from.distanceTo(to);
    let disp = len * jitter * 0.5;
    for (let lvl = 0; lvl < depth; lvl++) {
      const next: THREE.Vector3[] = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mid = _v.copy(a).add(b).multiplyScalar(0.5);
        randomUnit(_v2).multiplyScalar(disp);
        next.push(mid.clone().add(_v2), b);
      }
      pts = next;
      disp *= 0.55;
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      _v3.copy(b).sub(a);
      this.spawn({
        x: (a.x + b.x) * 0.5,
        y: (a.y + b.y) * 0.5,
        z: (a.z + b.z) * 0.5,
        axisX: _v3.x,
        axisY: _v3.y,
        axisZ: _v3.z,
        life,
        size: width,
        sizeEnd: width * 0.6,
        color: WHITE,
        colorEnd: color,
        intensity,
        shape: Shape.SPARK,
        flicker: 0.55,
      });
    }

    // 外圍柔光，讓閃電有體積感
    for (let i = 0; i < pts.length; i += 3) {
      const p = pts[i];
      this.spawn({
        x: p.x,
        y: p.y,
        z: p.z,
        life: life * 1.1,
        size: width * 7,
        sizeEnd: width * 5,
        color,
        intensity: 0.9,
        alpha: 0.5,
        shape: Shape.GLOW,
        flicker: 0.5,
      });
    }

    for (let b = 0; b < branches; b++) {
      const startIdx = 2 + Math.floor(Math.random() * Math.max(1, pts.length - 4));
      const start = pts[Math.min(pts.length - 1, startIdx)];
      _v3.copy(to).sub(from).normalize();
      randomUnit(_v2).multiplyScalar(0.9).add(_v3);
      const end = start.clone().addScaledVector(_v2.normalize(), len * rand(0.18, 0.38));
      this.bolt(start, end, color, {
        width: width * 0.62,
        life: life * 0.85,
        jitter: jitter * 1.1,
        depth: Math.max(2, depth - 1),
        branches: 0,
        intensity: intensity * 0.8,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 特效配方
  // ---------------------------------------------------------------------------

  /** 球形爆發（通用） */
  burst(
    pos: THREE.Vector3,
    color: THREE.Color,
    opts: {
      count?: number;
      speed?: [number, number];
      life?: [number, number];
      size?: [number, number];
      gravity?: number;
      drag?: number;
      stretch?: number;
      shape?: ShapeId;
      colorEnd?: THREE.Color;
      intensity?: number;
      upBias?: number;
      spread?: number;
    } = {}
  ) {
    const count = this.n(opts.count ?? 20);
    const [smin, smax] = opts.speed ?? [3, 7];
    const [lmin, lmax] = opts.life ?? [0.35, 0.7];
    const [zmin, zmax] = opts.size ?? [0.05, 0.1];
    for (let i = 0; i < count; i++) {
      randomUnit(_v);
      _v.y += opts.upBias ?? 0;
      _v.normalize();
      const sp = rand(smin, smax);
      const spread = opts.spread ?? 0;
      this.spawn({
        x: pos.x + (Math.random() - 0.5) * spread,
        y: pos.y + (Math.random() - 0.5) * spread,
        z: pos.z + (Math.random() - 0.5) * spread,
        vx: _v.x * sp,
        vy: _v.y * sp,
        vz: _v.z * sp,
        life: rand(lmin, lmax),
        size: rand(zmin, zmax),
        color,
        colorEnd: opts.colorEnd,
        gravity: opts.gravity ?? 0,
        drag: opts.drag ?? 2,
        stretch: opts.stretch ?? 0.04,
        shape: opts.shape ?? Shape.SPARK,
        intensity: opts.intensity ?? 2.2,
        spin: opts.shape === Shape.SHARD ? rand(-14, 14) : 0,
      });
    }
  }

  /** 法術命中：依元素分別設計 */
  impact(element: VfxElement, pos: THREE.Vector3, opts: { scale?: number; crit?: boolean; ult?: boolean } = {}) {
    const sz = opts.scale ?? 1;
    const pal = getPalette(element);
    const { x, y, z } = pos;

    // 共通：白熱閃光 + 擴散光環 + 動態光源
    this.spawn({ x, y, z, life: 0.18, size: 0.8 * sz, sizeEnd: 1.6 * sz, color: pal.core, colorEnd: pal.glow, intensity: 2.2, shape: Shape.GLOW });
    this.spawn({ x, y, z, life: 0.45, size: 1.1 * sz, sizeEnd: 1.8 * sz, color: pal.glow, colorEnd: pal.deep, intensity: 0.5, alpha: 0.3, shape: Shape.MIST });
    this.ring(x, y, z, { mode: 'billboard', color: pal.glow, r0: 0.3, r1: 2.4 * sz, life: 0.42, thickness: 0.14, intensity: 1.6 });
    this.flash(x, y + 0.4, z + 0.6, pal.glow, 9 * sz, 0.32, 12);

    switch (element) {
      case 'fire': {
        for (let i = 0, n = this.n(36 * sz); i < n; i++) {
          randomUnit(_v);
          _v.y = Math.abs(_v.y) * 0.8 + 0.3;
          _v.normalize();
          const sp = rand(2.4, 7.5) * sz;
          this.spawn({
            x, y, z,
            vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
            life: rand(0.7, 1.35), size: rand(0.06, 0.13), sizeEnd: 0.015,
            color: pal.core, colorEnd: pal.deep, gravity: -1.4, drag: 2.0, stretch: 0.05,
            shape: Shape.SPARK, intensity: 2.6, flicker: 0.25,
          });
        }
        for (let i = 0, n = this.n(10 * sz); i < n; i++) {
          randomUnit(_v).multiplyScalar(rand(0.6, 1.8));
          this.spawn({
            x: x + _v.x * 0.3, y: y + _v.y * 0.3, z: z + _v.z * 0.3,
            vx: _v.x, vy: _v.y + 1.4, vz: _v.z,
            life: rand(0.45, 0.75), size: rand(0.3, 0.45) * sz, sizeEnd: rand(0.8, 1.2) * sz,
            color: pal.glow, colorEnd: pal.deep, intensity: 1.1, alpha: 0.6, drag: 1.5, shape: Shape.GLOW,
          });
        }
        this.burst(pos, pal.core, { count: 16 * sz, speed: [9, 16], life: [0.22, 0.4], size: [0.05, 0.08], drag: 5, stretch: 0.035, colorEnd: pal.glow, intensity: 3 });
        this.ring(x, 0.06, z, { mode: 'ground', color: pal.deep, r0: 0.4, r1: 3.2 * sz, life: 0.65, thickness: 0.18, intensity: 1.3 });
        break;
      }
      case 'water': {
        for (let i = 0, n = this.n(32 * sz); i < n; i++) {
          randomUnit(_v);
          _v.y = Math.abs(_v.y) + 0.35;
          _v.normalize();
          const sp = rand(3, 8) * sz;
          this.spawn({
            x, y, z,
            vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
            life: rand(0.6, 1.05), size: rand(0.045, 0.085), sizeEnd: 0.02,
            color: pal.core, colorEnd: pal.glow, gravity: 9.8, drag: 0.7, stretch: 0.06,
            shape: Shape.SPARK, intensity: 2.1,
          });
        }
        for (let k = 0; k < 3; k++) {
          this.ring(x, y, z, { mode: 'billboard', color: k === 1 ? pal.core : pal.glow, r0: 0.3, r1: (1.6 + k * 0.6) * sz, life: 0.6, thickness: 0.1, delay: k * 0.09, intensity: 1.4 });
        }
        for (let i = 0, n = this.n(8 * sz); i < n; i++) {
          randomUnit(_v).multiplyScalar(rand(0.3, 1.0));
          this.spawn({
            x: x + _v.x, y: y + _v.y, z: z + _v.z,
            vx: _v.x * 0.6, vy: 0.35, vz: _v.z * 0.6,
            life: rand(0.8, 1.3), size: rand(0.35, 0.55) * sz, sizeEnd: rand(1.1, 1.6) * sz,
            color: pal.glow, colorEnd: pal.deep, intensity: 0.6, alpha: 0.4, shape: Shape.MIST,
          });
        }
        for (let i = 0, n = this.n(12 * sz); i < n; i++) {
          randomUnit(_v).multiplyScalar(rand(0.4, 1.6));
          this.spawn({
            x: x + _v.x, y: y + _v.y, z: z + _v.z,
            vy: rand(0.2, 0.8),
            life: rand(0.4, 0.8), size: rand(0.14, 0.24), sizeEnd: 0,
            color: pal.core, intensity: 2.4, shape: Shape.STAR, rotation: 0,
          });
        }
        break;
      }
      case 'thunder': {
        const boltCount = this.n(7 * Math.min(1.6, sz));
        for (let i = 0; i < boltCount; i++) {
          randomUnit(_v).multiplyScalar(rand(1.6, 3.2) * sz);
          this.bolt(pos, _v2.copy(pos).add(_v).clone(), pal.glow, { width: 0.045, life: rand(0.14, 0.24), branches: 1 });
        }
        // 天雷直劈
        const sky = new THREE.Vector3(x + rand(-1.2, 1.2), y + 9, z + rand(-0.5, 0.5));
        this.bolt(sky, pos.clone(), pal.glow, { width: 0.085, life: 0.28, jitter: 0.22, depth: 5, branches: 3, intensity: 4 });
        this.spawn({ x, y, z, life: 0.3, size: 1.4 * sz, sizeEnd: 2.2 * sz, color: pal.deep, intensity: 0.9, alpha: 0.5, shape: Shape.GLOW });
        this.burst(pos, pal.core, { count: 28 * sz, speed: [8, 18], life: [0.18, 0.4], size: [0.04, 0.07], drag: 6, gravity: 3, stretch: 0.03, colorEnd: pal.glow, intensity: 3.2 });
        this.ring(x, 0.06, z, { mode: 'ground', color: pal.glow, r0: 0.3, r1: 3.0 * sz, life: 0.4, thickness: 0.12, intensity: 2.2 });
        this.flash(x, y + 3, z, pal.core, 14 * sz, 0.2, 18);
        break;
      }
      case 'earth': {
        for (let i = 0, n = this.n(24 * sz); i < n; i++) {
          randomUnit(_v);
          _v.y = Math.abs(_v.y) * 0.9 + 0.25;
          _v.normalize();
          const sp = rand(3, 7.5) * sz;
          this.spawn({
            x, y, z,
            vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
            life: rand(0.7, 1.15), size: rand(0.12, 0.22), sizeEnd: 0.06,
            color: pal.glow, colorEnd: pal.deep, gravity: 9, drag: 0.9,
            shape: Shape.SHARD, spin: rand(-14, 14), intensity: 1.7,
          });
        }
        this.burst(pos, pal.deep, { count: 16 * sz, speed: [2, 6], life: [0.5, 0.9], size: [0.04, 0.07], drag: 2.5, gravity: 1.5, colorEnd: pal.glow, intensity: 2.2 });
        this.ring(x, y, z, { mode: 'billboard', color: pal.glow, r0: 0.5, r1: 2.2 * sz, life: 0.5, thickness: 0.2, intensity: 1.4 });
        this.ring(x, 0.06, z, { mode: 'ground', color: pal.deep, r0: 0.5, r1: 3.6 * sz, life: 0.75, thickness: 0.14, intensity: 1.3 });
        break;
      }
      case 'arcane':
      default: {
        const big = opts.ult ? 1.2 : 1;
        this.spawn({ x, y, z, life: 0.5, size: 1.5 * sz * big, sizeEnd: 2.5 * sz * big, color: pal.core, colorEnd: pal.glow, intensity: 2.2, shape: Shape.STAR, rotation: 0 });
        this.spawn({ x, y, z, life: 0.42, size: 1.1 * sz * big, sizeEnd: 1.9 * sz * big, color: pal.deep, intensity: 1.6, shape: Shape.STAR, rotation: Math.PI / 4 });
        const cols = [pal.core, pal.glow, pal.deep];
        for (let k = 0; k < 3; k++) {
          this.ring(x, y, z, { mode: 'billboard', color: cols[k], r0: 0.4, r1: (2.4 + k * 0.9) * sz * big, life: 0.7, thickness: 0.08, delay: k * 0.07, intensity: 1.7 });
        }
        this.ring(x, 0.06, z, { mode: 'ground', color: pal.glow, r0: 0.6, r1: 4.8 * sz * big, life: 0.9, thickness: 0.07, intensity: 1.6 });
        for (let i = 0, n = this.n(56 * sz * big); i < n; i++) {
          const a = (i / n) * Math.PI * 2 * 3 + Math.random() * 0.4;
          const radial = rand(4, 9);
          const tang = rand(2, 5);
          const lift = rand(-2, 3);
          this.spawn({
            x, y, z,
            vx: Math.cos(a) * radial - Math.sin(a) * tang,
            vy: lift,
            vz: Math.sin(a) * radial * 0.6 + Math.cos(a) * tang * 0.6,
            life: rand(0.5, 0.95), size: rand(0.05, 0.09), sizeEnd: 0.01,
            color: cols[i % 3], colorEnd: pal.deep, drag: 2.2, stretch: 0.045,
            shape: Shape.SPARK, intensity: 2.2,
          });
        }
        for (let i = 0, n = this.n(20 * sz * big); i < n; i++) {
          randomUnit(_v).multiplyScalar(rand(0.6, 2.6) * sz);
          this.spawn({
            x: x + _v.x, y: y + _v.y, z: z + _v.z,
            vy: rand(0.2, 1.2),
            life: rand(0.7, 1.5), size: rand(0.12, 0.26), sizeEnd: 0,
            color: i % 2 ? pal.core : pal.glow, intensity: 2.0, shape: Shape.STAR, rotation: 0, flicker: 0.4,
          });
        }
        this.flash(x, y + 1, z + 1, pal.glow, 16 * sz, 0.5, 16);
        break;
      }
    }

    if (opts.crit) {
      this.spawn({ x, y, z, life: 0.4, size: 1.2 * sz, sizeEnd: 1.9 * sz, color: WHITE, colorEnd: pal.glow, intensity: 2.2, shape: Shape.STAR, rotation: Math.PI / 8 });
      this.burst(pos, WHITE, { count: 12, speed: [10, 18], life: [0.2, 0.32], size: [0.05, 0.07], drag: 6, stretch: 0.03, colorEnd: pal.glow, intensity: 3.4 });
    }
  }

  /** 首領攻擊擊中玩家 */
  playerHit(pos: THREE.Vector3, color: THREE.Color, heavy: boolean) {
    const s = heavy ? 1.25 : 0.9;
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.2, size: 0.6 * s, sizeEnd: 1.2 * s, color: WHITE, colorEnd: color, intensity: 2, shape: Shape.GLOW });
    this.burst(pos, color, { count: 26 * s, speed: [3, 8], life: [0.35, 0.6], size: [0.04, 0.08], drag: 3, gravity: 3, stretch: 0.04, colorEnd: _c.set('#3a0a12'), intensity: 2.4 });
    this.ring(pos.x, pos.y, pos.z, { mode: 'billboard', color, r0: 0.2, r1: 1.6 * s, life: 0.4, thickness: 0.16, intensity: 1.5 });
    this.flash(pos.x, pos.y, pos.z, color, 7 * s, 0.3, 10);
  }

  /** 完美格擋：翡翠六角光環 + 往首領方向噴出的碎片 */
  parry(pos: THREE.Vector3) {
    const pal = getPalette('earth');
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.34, size: 0.9, sizeEnd: 1.6, color: pal.core, colorEnd: pal.glow, intensity: 2.2, shape: Shape.STAR, rotation: 0 });
    for (let k = 0; k < 2; k++) {
      this.ring(pos.x, pos.y, pos.z, { mode: 'billboard', color: k ? pal.deep : pal.glow, r0: 0.5, r1: 1.8 + k * 0.7, life: 0.5, thickness: 0.14, delay: k * 0.06, intensity: 1.8 });
    }
    for (let i = 0, n = this.n(28); i < n; i++) {
      randomUnit(_v);
      _v.z = -Math.abs(_v.z) - 0.6;
      _v.normalize();
      const sp = rand(4, 10);
      this.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
        life: rand(0.45, 0.8), size: rand(0.1, 0.18), sizeEnd: 0.04,
        color: pal.glow, colorEnd: pal.deep, drag: 2.4, gravity: 3,
        shape: Shape.SHARD, spin: rand(-16, 16), intensity: 2,
      });
    }
    this.burst(pos, pal.deep, { count: 18, speed: [2, 6], life: [0.5, 0.9], size: [0.04, 0.07], drag: 2.5, intensity: 2.4 });
    this.flash(pos.x, pos.y, pos.z - 0.5, pal.glow, 9, 0.4, 10);
  }

  /** 印記寫入：在法印珠位置的小型爆發 */
  sealLock(pos: THREE.Vector3, element: VfxElement) {
    const pal = getPalette(element);
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.32, size: 0.5, sizeEnd: 1.0, color: pal.core, colorEnd: pal.glow, intensity: 3, shape: Shape.STAR, rotation: 0 });
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.4, size: 0.3, sizeEnd: 1.2, color: pal.glow, intensity: 2, shape: Shape.RING });
    this.burst(pos, pal.core, { count: 14, speed: [1.6, 3.6], life: [0.3, 0.55], size: [0.025, 0.045], drag: 3.5, stretch: 0.05, colorEnd: pal.glow, intensity: 2.6 });
  }

  /** 雙手划開瞬間：前方噴射 */
  castRelease(pos: THREE.Vector3, target: THREE.Vector3, element: VfxElement, ult: boolean) {
    const pal = getPalette(element);
    const s = ult ? 1.5 : 1;
    _v3.copy(target).sub(pos).normalize();
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.22, size: 0.45 * s, sizeEnd: 0.9 * s, color: pal.core, colorEnd: pal.glow, intensity: 2.2, shape: Shape.GLOW });
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.35, size: 0.4 * s, sizeEnd: 1.5 * s, color: pal.glow, intensity: 1.6, shape: Shape.RING });
    for (let i = 0, n = this.n(22 * s); i < n; i++) {
      randomUnit(_v).multiplyScalar(0.55).add(_v3).normalize();
      const sp = rand(6, 14);
      this.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
        life: rand(0.2, 0.38), size: rand(0.03, 0.06), sizeEnd: 0.01,
        color: pal.core, colorEnd: pal.glow, drag: 4, stretch: 0.04,
        shape: Shape.SPARK, intensity: 3,
      });
    }
    this.flash(pos.x, pos.y, pos.z, pal.glow, 6 * s, 0.28, 8);
  }

  /** 蓄力：粒子從外圈螺旋匯聚到雙手中心（每幀呼叫） */
  chargeSwirl(center: THREE.Vector3, element: VfxElement, cp: number, dt: number, radius = 1.5) {
    const pal = getPalette(element);
    const rate = (40 + cp * 220) * this.quality;
    const expected = rate * dt;
    let n = Math.floor(expected);
    if (Math.random() < expected - n) n++;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * rand(0.85, 1.25);
      const sx = Math.cos(a) * r;
      const sy = Math.sin(a) * r * 0.78;
      const speed = rand(2.6, 4.2) * (1 + cp * 0.8);
      const inv = 1 / Math.hypot(sx, sy);
      const tx = -sy * inv;
      const ty = sx * inv;
      this.spawn({
        x: center.x + sx, y: center.y + sy, z: center.z + rand(-0.15, 0.15),
        vx: -sx * inv * speed + tx * speed * 0.55,
        vy: -sy * inv * speed + ty * speed * 0.55,
        vz: 0,
        life: (r / speed) * 0.92, size: rand(0.022, 0.04) * (1 + cp), sizeEnd: 0.012,
        color: pal.glow, colorEnd: pal.core, stretch: 0.06, shape: Shape.SPARK,
        intensity: 2.4 + cp * 1.4, alpha: 0.5 + cp * 0.5,
      });
    }
    if (Math.random() < dt * (6 + cp * 20)) {
      this.spawn({ x: center.x, y: center.y, z: center.z, life: 0.22, size: 0.25 + cp * 0.65, sizeEnd: 0.1, color: pal.core, colorEnd: pal.glow, intensity: 2.6, shape: Shape.STAR, rotation: Math.random() * 0.6 });
    }
  }

  /** 投射物拖尾（每幀呼叫） */
  projectileTrail(element: VfxElement, pos: THREE.Vector3, dir: THREE.Vector3, opts: { ult?: boolean; fromBoss?: boolean; color?: THREE.Color; time: number }) {
    const q = this.quality;
    const s = opts.ult ? 1.5 : 1;
    if (opts.fromBoss) {
      const col = opts.color ?? PALETTES.fire.deep;
      for (let i = 0, n = Math.ceil(3 * q); i < n; i++) {
        randomUnit(_v).multiplyScalar(0.35 * s);
        this.spawn({
          x: pos.x + _v.x, y: pos.y + _v.y, z: pos.z + _v.z,
          vx: _v.x * 2 - dir.x * 1.5, vy: _v.y * 2 + 0.6, vz: _v.z * 2 - dir.z * 1.5,
          life: rand(0.3, 0.55), size: rand(0.18, 0.32) * s, sizeEnd: 0.04,
          color: col, colorEnd: _c.set('#2a0610'), intensity: 1.6, alpha: 0.8, drag: 2, shape: Shape.GLOW,
        });
      }
      return;
    }

    const pal = getPalette(element);
    switch (element) {
      case 'fire': {
        for (let i = 0, n = Math.ceil(4 * q * s); i < n; i++) {
          randomUnit(_v).multiplyScalar(0.22);
          this.spawn({
            x: pos.x + _v.x, y: pos.y + _v.y, z: pos.z + _v.z,
            vx: _v.x * 3 - dir.x * 1.2, vy: _v.y * 3 + 0.8, vz: _v.z * 3 - dir.z * 1.2,
            life: rand(0.3, 0.6), size: rand(0.035, 0.07), sizeEnd: 0.01,
            color: pal.core, colorEnd: pal.deep, gravity: -2.2, drag: 2.5, stretch: 0.05, shape: Shape.SPARK, intensity: 2.6,
          });
        }
        this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.26, size: 0.55 * s, sizeEnd: 0.12, color: pal.glow, colorEnd: pal.deep, intensity: 1.8, alpha: 0.8, shape: Shape.GLOW });
        break;
      }
      case 'water': {
        // 雙螺旋水珠
        for (let k = 0; k < 2; k++) {
          const a = opts.time * 22 + k * Math.PI;
          _v.set(-dir.z, 0, dir.x).normalize();
          _v2.set(0, 1, 0);
          const ox = (_v.x * Math.cos(a) + _v2.x * Math.sin(a)) * 0.28 * s;
          const oy = (_v.y * Math.cos(a) + _v2.y * Math.sin(a)) * 0.28 * s;
          const oz = (_v.z * Math.cos(a) + _v2.z * Math.sin(a)) * 0.28 * s;
          this.spawn({
            x: pos.x + ox, y: pos.y + oy, z: pos.z + oz,
            vx: ox * 2, vy: oy * 2, vz: oz * 2,
            life: 0.42, size: 0.06, sizeEnd: 0.015, color: pal.core, colorEnd: pal.glow, gravity: 3, intensity: 2.4, shape: Shape.SPARK,
          });
        }
        this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.5, size: 0.4 * s, sizeEnd: 0.9 * s, color: pal.glow, colorEnd: pal.deep, intensity: 0.8, alpha: 0.45, shape: Shape.MIST });
        break;
      }
      case 'thunder': {
        if (Math.random() < 0.7) {
          randomUnit(_v).multiplyScalar(rand(0.4, 0.9) * s);
          this.bolt(pos, _v2.copy(pos).add(_v).clone(), pal.glow, { width: 0.025, life: 0.08, depth: 3, branches: 0, jitter: 0.5, intensity: 3 });
        }
        for (let i = 0, n = Math.ceil(3 * q); i < n; i++) {
          randomUnit(_v);
          const sp = rand(2, 5);
          this.spawn({
            x: pos.x, y: pos.y, z: pos.z,
            vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp,
            life: rand(0.12, 0.25), size: 0.03, sizeEnd: 0.01, color: pal.core, colorEnd: pal.glow, drag: 4, stretch: 0.04, shape: Shape.SPARK, intensity: 3.2,
          });
        }
        break;
      }
      case 'earth': {
        for (let i = 0, n = Math.ceil(2 * q * s); i < n; i++) {
          randomUnit(_v).multiplyScalar(0.3);
          this.spawn({
            x: pos.x + _v.x, y: pos.y + _v.y, z: pos.z + _v.z,
            vx: _v.x * 2, vy: rand(-0.5, 1), vz: _v.z * 2,
            life: rand(0.4, 0.7), size: rand(0.06, 0.11), sizeEnd: 0.03, color: pal.glow, colorEnd: pal.deep, gravity: 6,
            shape: Shape.SHARD, spin: rand(-12, 12), intensity: 1.8,
          });
        }
        this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.3, size: 0.04, sizeEnd: 0.01, vx: rand(-1, 1), vy: rand(-1, 1), vz: rand(-1, 1), color: pal.deep, intensity: 2.6, shape: Shape.SPARK });
        break;
      }
      case 'arcane':
      default: {
        for (let i = 0, n = Math.ceil(5 * q * s); i < n; i++) {
          randomUnit(_v).multiplyScalar(rand(0.15, 0.55) * s);
          this.spawn({
            x: pos.x + _v.x, y: pos.y + _v.y, z: pos.z + _v.z,
            vx: _v.x * 1.5, vy: _v.y * 1.5, vz: _v.z * 1.5,
            life: rand(0.35, 0.7), size: rand(0.08, 0.16), sizeEnd: 0,
            color: i % 2 ? pal.core : pal.deep, intensity: 2.6, shape: Shape.STAR, rotation: 0,
          });
        }
        this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.32, size: 0.8 * s, sizeEnd: 0.2, color: pal.glow, colorEnd: pal.deep, intensity: 1.6, alpha: 0.7, shape: Shape.GLOW });
        break;
      }
    }
  }

  /** 首領氣場（每幀呼叫） */
  bossAura(base: THREE.Vector3, height: number, color: THREE.Color, mode: 'normal' | 'enraged' | 'stagger', dt: number) {
    const rate = (mode === 'enraged' ? 38 : mode === 'stagger' ? 18 : 12) * this.quality;
    const expected = rate * dt;
    let n = Math.floor(expected);
    if (Math.random() < expected - n) n++;
    const col = mode === 'enraged' ? PALETTES.fire.glow : mode === 'stagger' ? PALETTES.water.glow : color;
    const colEnd = mode === 'enraged' ? PALETTES.fire.deep : mode === 'stagger' ? PALETTES.arcane.deep : PALETTES.arcane.deep;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(0.6, 1.2);
      this.spawn({
        x: base.x + Math.cos(a) * r, y: base.y + rand(0, height * 0.6), z: base.z + Math.sin(a) * r,
        vx: Math.cos(a) * 0.2, vy: rand(1.0, 2.4) * (mode === 'enraged' ? 1.5 : 1), vz: Math.sin(a) * 0.2,
        life: rand(0.8, 1.5), size: rand(0.03, 0.06), sizeEnd: 0.01,
        color: col, colorEnd: colEnd, drag: 0.4, stretch: 0.08, shape: Shape.SPARK, intensity: 2.0, flicker: 0.2,
      });
    }
    if (mode === 'stagger' && Math.random() < dt * 7) {
      const a = Math.random() * Math.PI * 2;
      const from = new THREE.Vector3(base.x + Math.cos(a) * 0.5, base.y + rand(0.6, height), base.z + Math.sin(a) * 0.5);
      const to = from.clone().add(randomUnit(_v).multiplyScalar(rand(0.7, 1.3)));
      this.bolt(from, to, PALETTES.water.glow, { width: 0.03, life: 0.12, depth: 3, branches: 0, intensity: 3 });
    }
  }

  /** 側閃殘影：沿首領身高排一列淡出的像素方塊（每幀呼叫） */
  afterimage(pos: THREE.Vector3, height: number, color: THREE.Color) {
    const n = Math.max(3, Math.round(7 * this.quality));
    for (let i = 0; i < n; i++) {
      this.spawn({
        x: pos.x + rand(-0.35, 0.35),
        y: pos.y + rand(0.2, height),
        z: pos.z + rand(-0.2, 0.2),
        life: rand(0.18, 0.32),
        size: rand(0.12, 0.22),
        sizeEnd: 0.05,
        color: WHITE,
        colorEnd: color,
        intensity: 1.3,
        alpha: 0.7,
        shape: Shape.SHARD,
        rotation: 0,
      });
    }
  }

  /** 攻擊落空（首領閃開）：只有小火花和一圈淡淡的方框，不閃光、不震動 */
  whiff(element: VfxElement, pos: THREE.Vector3) {
    const pal = getPalette(element);
    this.burst(pos, pal.glow, { count: 10, speed: [2, 4.5], life: [0.25, 0.45], size: [0.03, 0.05], drag: 3, gravity: 4, colorEnd: pal.deep, intensity: 1.6 });
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.3, size: 0.3, sizeEnd: 0.9, color: pal.glow, intensity: 1.2, alpha: 0.6, shape: Shape.RING });
  }

  /** 首領瞬移：消失 */
  blinkOut(pos: THREE.Vector3, height: number) {
    const pal = getPalette('arcane');
    for (let i = 0, n = this.n(34); i < n; i++) {
      randomUnit(_v).multiplyScalar(rand(1.2, 1.9));
      const sp = rand(5, 8);
      const inv = 1 / _v.length();
      this.spawn({
        x: pos.x + _v.x, y: pos.y + _v.y, z: pos.z + _v.z,
        vx: -_v.x * inv * sp, vy: -_v.y * inv * sp, vz: -_v.z * inv * sp,
        life: 0.22, size: 0.05, sizeEnd: 0.02, color: pal.glow, colorEnd: pal.core, stretch: 0.05, shape: Shape.SPARK, intensity: 2.8,
      });
    }
    for (let i = 0, n = this.n(10); i < n; i++) {
      this.spawn({
        x: pos.x + rand(-0.5, 0.5), y: pos.y - height * 0.4 + rand(0, height), z: pos.z + rand(-0.4, 0.4),
        vy: rand(8, 14), life: rand(0.25, 0.4), size: 0.05, sizeEnd: 0.02, color: pal.core, colorEnd: pal.deep, stretch: 0.06, shape: Shape.SPARK, intensity: 3,
      });
    }
    this.ring(pos.x, pos.y, pos.z, { mode: 'billboard', color: pal.deep, r0: 2.2, r1: 0.2, life: 0.24, thickness: 0.2, intensity: 2.2 });
  }

  /** 首領瞬移：出現 */
  blinkIn(pos: THREE.Vector3, groundY: number) {
    const pal = getPalette('arcane');
    this.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.3, size: 1.0, sizeEnd: 1.8, color: pal.core, colorEnd: pal.glow, intensity: 2.2, shape: Shape.STAR, rotation: 0 });
    this.burst(pos, pal.glow, { count: 28, speed: [5, 10], life: [0.25, 0.5], size: [0.04, 0.07], drag: 4, stretch: 0.04, colorEnd: pal.deep, intensity: 2.8 });
    this.ring(pos.x, pos.y, pos.z, { mode: 'billboard', color: pal.glow, r0: 0.3, r1: 2.6, life: 0.45, thickness: 0.12, intensity: 1.6 });
    this.ring(pos.x, groundY + 0.06, pos.z, { mode: 'ground', color: pal.deep, r0: 0.4, r1: 2.8, life: 0.55, thickness: 0.16, intensity: 1.4 });
    this.flash(pos.x, pos.y, pos.z + 0.6, pal.glow, 8, 0.3, 10);
  }

  /** 「再拔一獎」頒獎彩紙：金箔 + 朱紅 */
  confetti(pos: THREE.Vector3, count = 70) {
    const gold = _c.set('#ffd27a').clone();
    const red = new THREE.Color('#ff4d5e');
    const white = new THREE.Color('#fff4dc');
    for (let i = 0, n = this.n(count); i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(2.5, 6.5);
      const pick = Math.random();
      const col = pick < 0.55 ? gold : pick < 0.85 ? red : white;
      this.spawn({
        x: pos.x + rand(-0.3, 0.3), y: pos.y, z: pos.z + rand(-0.3, 0.3),
        vx: Math.cos(a) * sp * 0.7, vy: rand(4, 8), vz: Math.sin(a) * sp * 0.5 + 1.2,
        life: rand(1.8, 2.8), size: rand(0.07, 0.12), sizeEnd: 0.07,
        color: col, intensity: 1.35, gravity: 3.2, drag: 1.6,
        shape: Shape.SHARD, spin: rand(-9, 9), alpha: 0.95,
      });
    }
  }

  /** 奧義光束上的能量流（每幀呼叫） */
  beamStream(from: THREE.Vector3, to: THREE.Vector3, strength: number, dt: number) {
    const pal = getPalette('arcane');
    _v3.copy(to).sub(from);
    const len = _v3.length();
    _v3.divideScalar(len);
    const rate = 140 * strength * this.quality;
    const expected = rate * dt;
    let n = Math.floor(expected);
    if (Math.random() < expected - n) n++;
    for (let i = 0; i < n; i++) {
      const t = Math.random() * 0.6;
      randomUnit(_v).multiplyScalar(rand(0.2, 0.9) * strength);
      const sp = rand(22, 36);
      this.spawn({
        x: from.x + _v3.x * len * t + _v.x, y: from.y + _v3.y * len * t + _v.y, z: from.z + _v3.z * len * t + _v.z,
        vx: _v3.x * sp, vy: _v3.y * sp, vz: _v3.z * sp,
        life: rand(0.18, 0.32), size: rand(0.04, 0.08), sizeEnd: 0.02,
        color: i % 3 === 0 ? pal.deep : pal.core, colorEnd: pal.glow, stretch: 0.03, shape: Shape.SPARK, intensity: 3,
      });
    }
  }

  // ---------------------------------------------------------------------------

  update(dt: number, camera: THREE.Camera) {
    // 延遲光環
    for (let i = this.ringDelays.length - 1; i >= 0; i--) {
      const d = this.ringDelays[i];
      d.t -= dt;
      if (d.t <= 0) {
        this.ringDelays.splice(i, 1);
        this.ring(d.x, d.y, d.z, d.spec);
      }
    }

    // 模擬 + 壓實（swap-compact）
    let w = 0;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const age = this.age[i] + dt;
      if (age >= this.life[i]) continue;
      if (w !== i) this.copy(i, w);
      this.age[w] = age;
      if (age >= 0) {
        const damp = this.drag[w] > 0 ? Math.exp(-this.drag[w] * dt) : 1;
        this.vx[w] *= damp;
        this.vy[w] = this.vy[w] * damp - this.grav[w] * dt;
        this.vz[w] *= damp;
        this.px[w] += this.vx[w] * dt;
        this.py[w] += this.vy[w] * dt;
        this.pz[w] += this.vz[w] * dt;
        this.rot[w] += this.spin[w] * dt;
      }
      w++;
    }
    this.count = w;

    const P = this.aPos.array as Float32Array;
    const A = this.aAxis.array as Float32Array;
    const C = this.aColor.array as Float32Array;
    const R = this.aParams.array as Float32Array;
    for (let i = 0; i < w; i++) {
      const age = this.age[i];
      const i3 = i * 3;
      const i4 = i * 4;
      if (age < 0) {
        C[i4 + 3] = 0;
        R[i4] = 0;
        P[i3] = this.px[i];
        P[i3 + 1] = this.py[i];
        P[i3 + 2] = this.pz[i];
        A[i3] = A[i3 + 1] = A[i3 + 2] = 0;
        continue;
      }
      const t = age / this.life[i];
      const fadeIn = Math.min(1, t * 14);
      const fadeOut = 1 - t * t;
      let alpha = this.a0[i] * fadeIn * fadeOut;
      if (this.flick[i] > 0) alpha *= 1 - this.flick[i] * Math.random();
      const k = this.inten[i];
      C[i4] = (this.r0[i] + (this.r1[i] - this.r0[i]) * t) * k;
      C[i4 + 1] = (this.g0[i] + (this.g1[i] - this.g0[i]) * t) * k;
      C[i4 + 2] = (this.b0[i] + (this.b1[i] - this.b0[i]) * t) * k;
      C[i4 + 3] = alpha;
      R[i4] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      R[i4 + 1] = this.shape[i];
      R[i4 + 2] = this.rot[i];
      R[i4 + 3] = 0;

      const st = this.stretch[i];
      if (st > 0) {
        const sx = this.vx[i] * st;
        const sy = this.vy[i] * st;
        const sz = this.vz[i] * st;
        A[i3] = sx;
        A[i3 + 1] = sy;
        A[i3 + 2] = sz;
        P[i3] = this.px[i] - sx * 0.5;
        P[i3 + 1] = this.py[i] - sy * 0.5;
        P[i3 + 2] = this.pz[i] - sz * 0.5;
      } else {
        A[i3] = this.ax[i];
        A[i3 + 1] = this.ay[i];
        A[i3 + 2] = this.az[i];
        P[i3] = this.px[i];
        P[i3 + 1] = this.py[i];
        P[i3 + 2] = this.pz[i];
      }
    }
    for (const attr of [this.aPos, this.aAxis]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(1, w * 3));
      attr.needsUpdate = true;
    }
    for (const attr of [this.aColor, this.aParams]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, Math.max(1, w * 4));
      attr.needsUpdate = true;
    }
    this.geo.instanceCount = w;

    // 光環
    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const radius = r.r0 + (r.r1 - r.r0) * ease;
      r.mesh.scale.setScalar(Math.max(0.01, radius));
      if (r.mode === 'billboard') r.mesh.quaternion.copy(camera.quaternion);
      const u = r.mat.uniforms;
      (u.uColor.value as THREE.Color).copy(r.color).multiplyScalar(r.intensity);
      u.uAlpha.value = r.alpha * (1 - t) * Math.min(1, t * 10);
      u.uThickness.value = r.thick * (1 - t * 0.55);
    }

    // 燈光
    for (const l of this.lights) {
      if (l.life <= 0) continue;
      l.age += dt;
      const t = l.age / l.life;
      if (t >= 1) {
        l.life = 0;
        l.light.intensity = 0;
      } else {
        l.light.intensity = l.peak * (1 - t) * (1 - t);
      }
    }
  }

  clear() {
    this.count = 0;
    this.geo.instanceCount = 0;
    this.ringDelays.length = 0;
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const l of this.lights) {
      l.life = 0;
      l.light.intensity = 0;
    }
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
    this.ringGeo.dispose();
    for (const r of this.rings) r.mat.dispose();
    this.group.parent?.remove(this.group);
  }

  private copy(from: number, to: number) {
    this.px[to] = this.px[from];
    this.py[to] = this.py[from];
    this.pz[to] = this.pz[from];
    this.vx[to] = this.vx[from];
    this.vy[to] = this.vy[from];
    this.vz[to] = this.vz[from];
    this.ax[to] = this.ax[from];
    this.ay[to] = this.ay[from];
    this.az[to] = this.az[from];
    this.life[to] = this.life[from];
    this.s0[to] = this.s0[from];
    this.s1[to] = this.s1[from];
    this.a0[to] = this.a0[from];
    this.drag[to] = this.drag[from];
    this.grav[to] = this.grav[from];
    this.stretch[to] = this.stretch[from];
    this.rot[to] = this.rot[from];
    this.spin[to] = this.spin[from];
    this.flick[to] = this.flick[from];
    this.inten[to] = this.inten[from];
    this.r0[to] = this.r0[from];
    this.g0[to] = this.g0[from];
    this.b0[to] = this.b0[from];
    this.r1[to] = this.r1[from];
    this.g1[to] = this.g1[from];
    this.b1[to] = this.b1[from];
    this.shape[to] = this.shape[from];
  }
}

/** 中性白色柔光貼圖（舊版 glow 貼圖帶藍色，會把所有元素染藍） */
export function createNeutralGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// -----------------------------------------------------------------------------
// 環境飄浮光點（GPU 動畫，零 CPU 成本）
// -----------------------------------------------------------------------------

const MOTE_VERT = /* glsl */ `
attribute vec4 aSeed;
attribute vec3 aColor;
attribute float aSize;
uniform float uTime;
uniform float uHeight;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vTw;
void main() {
  float speed = 0.18 + fract(aSeed.w * 7.13) * 0.42;
  float y = mod(aSeed.y + uTime * speed, uHeight);
  vec3 p = vec3(
    aSeed.x + sin(uTime * 0.55 + aSeed.w * 6.2831) * 0.7,
    y,
    aSeed.z + cos(uTime * 0.4 + aSeed.w * 4.0) * 0.55
  );
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float edge = smoothstep(0.0, 1.4, y) * (1.0 - smoothstep(uHeight - 3.0, uHeight, y));
  vTw = (0.45 + 0.55 * sin(uTime * (1.2 + aSeed.w * 3.0) + aSeed.w * 40.0)) * edge;
  gl_PointSize = clamp(floor(aSize * uPixelRatio * (200.0 / max(0.5, -mv.z)) + 0.5), 1.0, 3.0);
  vColor = aColor;
}
`;

const MOTE_FRAG = /* glsl */ `
uniform float uIntensity;
varying vec3 vColor;
varying float vTw;
void main() {
  float a = floor(vTw * 3.0 + 0.5) / 3.0;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * uIntensity, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createAmbientMotes(count = 260, height = 14): THREE.Points & { material: THREE.ShaderMaterial } {
  const seeds = new Float32Array(count * 4);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const warm = new THREE.Color('#ffc874');
  const ember = new THREE.Color('#ff7a4a');
  const cool = new THREE.Color('#8fb8ff');
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = (Math.random() - 0.5) * 36;
    seeds[i * 4 + 1] = Math.random() * height;
    seeds[i * 4 + 2] = (Math.random() - 0.5) * 30 - 3;
    seeds[i * 4 + 3] = Math.random();
    const pick = Math.random();
    const c = pick < 0.62 ? warm : pick < 0.8 ? ember : cool;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    sizes[i] = 0.5 + Math.random() * 1.1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  const mat = new THREE.ShaderMaterial({
    vertexShader: MOTE_VERT,
    fragmentShader: MOTE_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uHeight: { value: height },
      uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
      uIntensity: { value: 1.6 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat) as THREE.Points & { material: THREE.ShaderMaterial };
  pts.frustumCulled = false;
  return pts;
}

// -----------------------------------------------------------------------------
// 奧義光束 shader（流動能量 + 菲涅耳邊緣）
// -----------------------------------------------------------------------------

export function createBeamMaterial(core: string, edge: string, outer: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAlpha;
      uniform vec3 uCore;
      uniform vec3 uEdge;
      uniform float uOuter;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float flow = 0.55 + 0.45 * sin(vUv.y * 46.0 - uTime * 34.0 + sin(vUv.x * 18.85) * 2.2);
        float flow2 = 0.5 + 0.5 * sin(vUv.y * 13.0 - uTime * 16.0 + vUv.x * 6.2831);
        float body = uOuter > 0.5 ? pow(facing, 1.6) * 0.6 : pow(facing, 0.7);
        vec3 col = mix(uEdge, uCore, pow(facing, 2.0)) * (1.1 + flow * 0.9 + flow2 * 0.4);
        float ends = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
        float a = uAlpha * body * ends * (0.65 + flow * 0.35);
        if (a < 0.002) discard;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: 0 },
      uCore: { value: new THREE.Color(core).multiplyScalar(outer ? 1.1 : 1.7) },
      uEdge: { value: new THREE.Color(edge).multiplyScalar(outer ? 0.9 : 1.3) },
      uOuter: { value: outer ? 1 : 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

// -----------------------------------------------------------------------------
// 8-bit 後製：限色調色盤 + 4×4 Bayer 抖色（在 OutputPass 之後、sRGB 空間執行）
// -----------------------------------------------------------------------------

export const RetroShader = {
  name: 'RetroShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(320, 180) },
    uLevels: { value: new THREE.Vector3(7, 7, 6) },
    uDither: { value: 0.9 },
    uSaturation: { value: 1.18 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec3 uLevels;
    uniform float uDither;
    uniform float uSaturation;
    varying vec2 vUv;
    const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      if (tex.a < 0.01) {
        gl_FragColor = vec4(0.0);
        return;
      }
      vec3 c = tex.rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, uSaturation);
      vec2 px = floor(vUv * uResolution);
      int idx = int(mod(px.x, 4.0)) + int(mod(px.y, 4.0)) * 4;
      float d = (BAYER[idx] + 0.5) / 16.0 - 0.5;
      vec3 L = uLevels - 1.0;
      vec3 q = floor(clamp(c, 0.0, 1.0) * L + 0.5 + d * uDither) / L;
      gl_FragColor = vec4(clamp(q, 0.0, 1.0), tex.a);
    }
  `,
};
