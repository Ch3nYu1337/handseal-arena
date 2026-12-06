import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getCharacter, type CharacterId } from '../data/characters';
import { buildCustomGlbBossRig, loadPrivateBossGltf } from '../three/bossLoader';
import { BONE_NAMES, loadCharacterTemplate, setBoneEuler, type BoneName } from '../three/danceAvatar';
import { ctx2d, makeCanvas, rect } from '../ui/pixelCanvas';
import type { Dir, NpcPreset } from './mapData';

/**
 * 地圖角色像素圖：
 * - 法師：把 3D 模型在離屏畫布擺出走路姿勢，從斜上方拍 4 方向 × 3 格，再縮成硬邊像素 + 黑色描邊
 * - 首領：同一套做法，站姿 / 跪姿（跟獲勝轉場同一個跪姿）
 * - 路人、貓、存檔星星：程式直接畫
 */

export interface SpriteSheet {
  frames: Record<Dir, HTMLCanvasElement[]>;
  w: number;
  h: number;
  /** 腳底在畫格內的位置 */
  anchorX: number;
  anchorY: number;
}

const DIRS: Dir[] = ['down', 'up', 'left', 'right'];
const OUTLINE = '#120c18';

// ---------------------------------------------------------------------------
// 3D → 像素
// ---------------------------------------------------------------------------

class SpriteBaker {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private scratch: HTMLCanvasElement;
  private readonly ss = 4;

  constructor(
    private outW: number,
    private outH: number
  ) {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(outW * this.ss, outH * this.ss, false);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6a5e74, 2.5));
    const key = new THREE.DirectionalLight(0xfff4e0, 2.1);
    key.position.set(-2, 5, 4);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xe8eeff, 1.1);
    fill.position.set(2, 2, 5);
    this.scene.add(fill);
    this.scratch = makeCanvas(outW * this.ss, outH * this.ss);
  }

  /** viewH：畫面縱向涵蓋的世界高度；centerY：畫面中心的高度 */
  bake(root: THREE.Object3D, viewH: number, centerY: number): HTMLCanvasElement {
    const halfH = viewH / 2;
    const halfW = halfH * (this.outW / this.outH);
    const cam = this.camera;
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    // 從前上方約 28° 往下拍（Undertale 式的斜俯視）
    const el = (28 * Math.PI) / 180;
    cam.position.set(0, centerY + Math.sin(el) * 20, Math.cos(el) * 20);
    cam.lookAt(0, centerY, 0);
    cam.updateProjectionMatrix();

    this.scene.add(root);
    this.renderer.render(this.scene, cam);
    this.scene.remove(root);

    const sg = this.scratch.getContext('2d', { willReadFrequently: true })!;
    sg.clearRect(0, 0, this.scratch.width, this.scratch.height);
    sg.drawImage(this.renderer.domElement, 0, 0);
    const src = sg.getImageData(0, 0, this.scratch.width, this.scratch.height).data;
    return downsample(src, this.outW, this.outH, this.ss);
  }

  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** 依覆蓋率縮圖成硬邊像素，限色後加描邊 */
function downsample(src: Uint8ClampedArray, w: number, h: number, ss: number): HTMLCanvasElement {
  const out = makeCanvas(w, h);
  const g = out.getContext('2d')!;
  const img = g.createImageData(w, h);
  const d = img.data;
  const srcW = w * ss;
  const opaque = new Uint8Array(w * h);
  const q = (v: number) => Math.max(0, Math.min(255, Math.round(v / 36) * 36 + 6));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let gg = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const i = ((y * ss + sy) * srcW + (x * ss + sx)) * 4;
          const al = src[i + 3];
          r += src[i] * al;
          gg += src[i + 1] * al;
          b += src[i + 2] * al;
          a += al;
        }
      }
      const coverage = a / (ss * ss * 255);
      if (coverage < 0.42) continue;
      const o = (y * w + x) * 4;
      d[o] = q(r / a);
      d[o + 1] = q(gg / a);
      d[o + 2] = q(b / a);
      d[o + 3] = 255;
      opaque[y * w + x] = 1;
    }
  }
  addOutline(d, opaque, w, h);
  g.putImageData(img, 0, 0);
  return out;
}

function addOutline(d: Uint8ClampedArray, opaque: Uint8Array, w: number, h: number) {
  const oc = new THREE.Color(OUTLINE);
  const or = Math.round(oc.r * 255);
  const og = Math.round(oc.g * 255);
  const ob = Math.round(oc.b * 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (opaque[y * w + x]) continue;
      const n =
        (x > 0 && opaque[y * w + x - 1]) ||
        (x < w - 1 && opaque[y * w + x + 1]) ||
        (y > 0 && opaque[(y - 1) * w + x]) ||
        (y < h - 1 && opaque[(y + 1) * w + x]);
      if (!n) continue;
      const o = (y * w + x) * 4;
      d[o] = or;
      d[o + 1] = og;
      d[o + 2] = ob;
      d[o + 3] = 255;
    }
  }
}

/** 畫格最下方不透明列 = 腳底 */
function feetRow(c: HTMLCanvasElement): number {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const data = g.getImageData(0, 0, c.width, c.height).data;
  for (let y = c.height - 1; y >= 0; y--) {
    for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 0) return y;
  }
  return c.height - 1;
}

// 左右用 3/4 側面（純側面時身形只剩幾個像素寬）
const DIR_YAW: Record<Dir, number> = { down: 0, up: Math.PI, left: (-55 * Math.PI) / 180, right: (55 * Math.PI) / 180 };

/** 走路姿勢：s = 0 站立、1 左腳在前、-1 右腳在前（骨架是全單位旋轉的 T-pose） */
function walkPose(bones: Partial<Record<BoneName, THREE.Bone>>, hipsRestY: number, s: number) {
  for (const name of BONE_NAMES) setBoneEuler(bones[name], 0, 0, 0);
  const a = 0.42 * s;
  if (bones.Hips) bones.Hips.position.set(0, hipsRestY - (s !== 0 ? hipsRestY * 0.02 : 0), 0);
  setBoneEuler(bones.LeftThigh, -a, 0, 0.04);
  setBoneEuler(bones.RightThigh, a, 0, -0.04);
  setBoneEuler(bones.LeftShin, s < 0 ? 0.4 : 0.06, 0, 0);
  setBoneEuler(bones.RightShin, s > 0 ? 0.4 : 0.06, 0, 0);
  setBoneEuler(bones.LeftUpperArm, a * 0.8, 0, -1.25);
  setBoneEuler(bones.RightUpperArm, -a * 0.8, 0, 1.25);
  setBoneEuler(bones.LeftForearm, 0, -0.3, 0);
  setBoneEuler(bones.RightForearm, 0, 0.3, 0);
  setBoneEuler(bones.Spine, 0.04, 0, 0);
}

const mageCache = new Map<CharacterId, Promise<SpriteSheet>>();

/** 法師的走路像素圖（24×36，4 方向 × 3 格） */
export function getMageSheet(id: CharacterId): Promise<SpriteSheet> {
  let p = mageCache.get(id);
  if (!p) {
    p = loadCharacterTemplate(id).then((gltf) => {
      const W = 24;
      const H = 36;
      const baker = new SpriteBaker(W, H);
      try {
        const model = cloneSkinned(gltf.scene);
        model.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
        });
        const bones: Partial<Record<BoneName, THREE.Bone>> = {};
        for (const name of BONE_NAMES) {
          const b = model.getObjectByName(name) as THREE.Bone | undefined;
          if (b) bones[name] = b;
        }
        const hipsRestY = bones.Hips?.position.y ?? 0.92;
        walkPose(bones, hipsRestY, 0);
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const height = Math.max(0.5, box.max.y - box.min.y);
        model.scale.setScalar(1.9 / height);
        const root = new THREE.Group();
        root.add(model);

        const frames = {} as Record<Dir, HTMLCanvasElement[]>;
        for (const dir of DIRS) {
          root.rotation.y = DIR_YAW[dir];
          frames[dir] = [0, 1, -1].map((s) => {
            walkPose(bones, hipsRestY, s);
            return baker.bake(root, 2.3, 0.98);
          });
        }
        return { frames, w: W, h: H, anchorX: W / 2, anchorY: feetRow(frames.down[0]) + 1 };
      } finally {
        baker.dispose();
      }
    });
    p.catch(() => mageCache.delete(id));
    mageCache.set(id, p);
  }
  return p;
}

export interface BossSprites {
  stand: HTMLCanvasElement;
  kneel: HTMLCanvasElement;
  w: number;
  h: number;
  anchorX: number;
  anchorYStand: number;
  anchorYKneel: number;
}

let bossSprites: Promise<BossSprites> | null = null;

/**
 * 首領像素圖（32×48）：站姿與跪姿（右手按胸口）。
 * 三幕是同一位學生，只有氣場顏色不同，所以只烘焙一次；
 * 使用獨立載入的模型，不會動到戰鬥畫面裡的首領。
 */
export function getBossSprites(_bossIndex: number): Promise<BossSprites> {
  if (!bossSprites) {
    bossSprites = loadPrivateBossGltf().then((gltf) => buildCustomGlbBossRig(0, gltf)).then((rig) => {
      const W = 32;
      const H = 48;
      const baker = new SpriteBaker(W, H);
      try {
        rig.shieldMesh.visible = false;
        rig.telegraphRing.visible = false;
        const b = rig.bones;
        const tmpE = new THREE.Euler();
        const tmpQ = new THREE.Quaternion();
        const delta = (bone: THREE.Bone | null, rx: number, ry: number, rz: number) => {
          if (!bone) return;
          const base = rig.restQuats.get(bone);
          if (!base) return;
          tmpE.set(rx, ry, rz);
          tmpQ.setFromEuler(tmpE);
          bone.quaternion.copy(base).multiply(tmpQ);
        };
        const normH = rig.headY - 0.35;
        const viewH = normH * 1.28;

        rig.resetToLocomotionPose();
        rig.body.position.y = 0;
        delta(b.upperArmL, -0.1, 0, -1.24);
        delta(b.upperArmR, -0.1, 0, 1.24);
        delta(b.forearmL, 0, -0.35, 0);
        delta(b.forearmR, 0, 0.35, 0);
        delta(b.head, 0.06, 0, 0);
        rig.root.updateMatrixWorld(true);
        const stand = baker.bake(rig.root, viewH, normH * 0.47);

        rig.resetToLocomotionPose();
        rig.body.position.y = -Math.max(0.3, normH * 0.27);
        delta(b.root, 0.06, 0, 0);
        delta(b.spine, 0.2, 0, 0);
        delta(b.chest, 0.12, 0, 0);
        delta(b.head, 0.42, 0.05, 0);
        delta(b.thighL, -1.4, 0, 0.06);
        delta(b.shinL, 1.45, 0, 0);
        delta(b.thighR, 0.12, 0, -0.04);
        delta(b.shinR, 1.55, 0, 0);
        delta(b.upperArmR, -0.4, 0.15, 1.42);
        delta(b.forearmR, 0, 1.95, 0);
        delta(b.upperArmL, -0.75, 0, -1.15);
        delta(b.forearmL, 0, -0.55, 0);
        rig.root.updateMatrixWorld(true);
        const kneel = baker.bake(rig.root, viewH, normH * 0.47);

        return {
          stand,
          kneel,
          w: W,
          h: H,
          anchorX: W / 2,
          anchorYStand: feetRow(stand) + 1,
          anchorYKneel: feetRow(kneel) + 1,
        };
      } finally {
        baker.dispose();
      }
    });
    bossSprites.catch(() => {
      bossSprites = null;
    });
  }
  return bossSprites;
}

// ---------------------------------------------------------------------------
// 程式繪製：路人 / 貓 / 存檔星星
// ---------------------------------------------------------------------------

interface NpcLook {
  skin: string;
  hair: string;
  hairStyle: 'short' | 'long' | 'bald' | 'cap';
  top: string;
  topAccent?: string;
  bottom: string;
  skirt?: boolean;
  shoes: string;
  glasses?: boolean;
}

const LOOKS: Record<NpcPreset, NpcLook> = {
  guard: { skin: '#e2b08a', hair: '#9a9aa0', hairStyle: 'cap', top: '#2b3a67', topAccent: '#ffd84a', bottom: '#1f2433', shoes: '#14141c' },
  dean: { skin: '#e2b08a', hair: '#3a2c20', hairStyle: 'bald', top: '#565c68', topAccent: '#b3261e', bottom: '#3a3f4a', shoes: '#14141c', glasses: true },
  teacher: { skin: '#f0c8a4', hair: '#5a3a22', hairStyle: 'long', top: '#8e2f3c', topAccent: '#f2e6d8', bottom: '#3a3046', skirt: true, shoes: '#2a1a14' },
  girl: { skin: '#f3cba8', hair: '#1d1a22', hairStyle: 'long', top: '#f2f2f2', topAccent: '#2a3560', bottom: '#2a3560', skirt: true, shoes: '#1a1a24' },
  boy: { skin: '#e8b894', hair: '#1d1a22', hairStyle: 'short', top: '#f2f2f2', topAccent: '#2a3560', bottom: '#2a3560', shoes: '#1a1a24' },
  glasses: { skin: '#eebf9a', hair: '#4a3020', hairStyle: 'short', top: '#2f6fbf', topAccent: '#f2f2f2', bottom: '#1f3f7f', shoes: '#f2f2f2', glasses: true },
  junior: { skin: '#ebbc98', hair: '#1e1b24', hairStyle: 'short', top: '#2b5f8f', topAccent: '#ffd84a', bottom: '#243044', shoes: '#1a1a24', glasses: true },
  instructor: { skin: '#e6b48e', hair: '#2e2624', hairStyle: 'short', top: '#dde4ec', topAccent: '#2b4a6f', bottom: '#2f3846', shoes: '#1a1a22', glasses: true },
};

/** 輪廓：把非透明像素周圍補上描邊 */
function outlineCanvas(c: HTMLCanvasElement) {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, c.width, c.height);
  const opaque = new Uint8Array(c.width * c.height);
  for (let i = 0; i < opaque.length; i++) opaque[i] = img.data[i * 4 + 3] > 0 ? 1 : 0;
  addOutline(img.data, opaque, c.width, c.height);
  g.putImageData(img, 0, 0);
}

function drawNpcFrame(look: NpcLook, dir: Dir, step: number): HTMLCanvasElement {
  const c = makeCanvas(24, 36);
  const g = ctx2d(c);
  const cx = 12;
  const side = dir === 'left' || dir === 'right';
  const flip = dir === 'left';
  const X = (x: number, w = 1) => (flip ? 2 * cx - x - w : x);
  const R = (x: number, y: number, w: number, h: number, col: string) => rect(g, X(x, w), y, w, h, col);

  // 腿（走路時左右交替）
  const legL = step === 1 ? -1 : 0;
  const legR = step === 2 ? -1 : 0;
  if (look.skirt) {
    R(cx - 5, 21, 10, 5, look.bottom);
    R(cx - 3, 26, 2, 5 + legL, look.skin);
    R(cx + 1, 26, 2, 5 + legR, look.skin);
  } else {
    R(cx - 4, 21, 4, 10 + legL, look.bottom);
    R(cx, 21, 4, 10 + legR, look.bottom);
  }
  R(cx - 4, 31 + legL, 4, 2, look.shoes);
  R(cx, 31 + legR, 4, 2, look.shoes);

  // 身體與手臂
  R(cx - 5, 12, 10, 10, look.top);
  if (look.topAccent) {
    if (dir === 'down') R(cx - 1, 12, 2, 5, look.topAccent);
    else if (dir === 'up') R(cx - 5, 12, 10, 1, look.topAccent);
    else R(cx - 1, 12, 3, 2, look.topAccent);
  }
  const swing = step === 0 ? 0 : step === 1 ? 1 : -1;
  if (side) {
    R(cx - 1 + swing, 13, 3, 8, look.top);
    R(cx - 1 + swing, 21, 3, 2, look.skin);
  } else {
    R(cx - 7, 13 + swing, 2, 8, look.top);
    R(cx + 5, 13 - swing, 2, 8, look.top);
    R(cx - 7, 21 + swing, 2, 2, look.skin);
    R(cx + 5, 21 - swing, 2, 2, look.skin);
  }

  // 頭
  R(cx - 4, 3, 8, 9, look.skin);
  const hair = look.hair;
  switch (look.hairStyle) {
    case 'long':
      R(cx - 5, 2, 10, 4, hair);
      if (dir === 'up') R(cx - 5, 2, 10, 13, hair);
      else if (side) R(cx - 5, 2, 5, 13, hair);
      else {
        R(cx - 5, 5, 2, 10, hair);
        R(cx + 3, 5, 2, 10, hair);
      }
      break;
    case 'short':
      R(cx - 5, 2, 10, 3, hair);
      if (dir === 'up') R(cx - 4, 2, 8, 9, hair);
      else if (side) R(cx - 5, 2, 4, 6, hair);
      else {
        R(cx - 5, 4, 1, 3, hair);
        R(cx + 4, 4, 1, 3, hair);
      }
      break;
    case 'bald':
      if (dir === 'up') R(cx - 4, 7, 8, 4, hair);
      else {
        R(cx - 5, 6, 1, 4, hair);
        R(cx + 4, 6, 1, 4, hair);
      }
      break;
    case 'cap':
      R(cx - 5, 1, 10, 4, look.top);
      R(cx - 1, 2, 2, 2, look.topAccent ?? '#ffd84a');
      if (dir === 'down') R(cx - 5, 5, 10, 1, '#14141c');
      else if (side) R(cx + 1, 5, 5, 1, '#14141c');
      if (dir === 'up') R(cx - 4, 5, 8, 4, hair);
      break;
  }
  // 臉
  if (dir === 'down') {
    R(cx - 3, 7, 2, 2, '#2a1a22');
    R(cx + 1, 7, 2, 2, '#2a1a22');
    if (look.glasses) {
      R(cx - 4, 6, 8, 1, '#2a1a22');
    }
    R(cx - 1, 10, 2, 1, '#b0605a');
  } else if (side) {
    R(cx + 1, 7, 2, 2, '#2a1a22');
    if (look.glasses) R(cx, 6, 4, 1, '#2a1a22');
  }
  outlineCanvas(c);
  return c;
}

const npcCache = new Map<NpcPreset, SpriteSheet>();

export function getNpcSheet(preset: NpcPreset): SpriteSheet {
  let s = npcCache.get(preset);
  if (!s) {
    const look = LOOKS[preset];
    const frames = {} as Record<Dir, HTMLCanvasElement[]>;
    for (const dir of DIRS) frames[dir] = [0, 1, 2].map((st) => drawNpcFrame(look, dir, st));
    s = { frames, w: 24, h: 36, anchorX: 12, anchorY: 34 };
    npcCache.set(preset, s);
  }
  return s;
}

let catFrames: HTMLCanvasElement[] | null = null;

/** 坐著的橘貓，尾巴左右擺 */
export function getCatFrames(): HTMLCanvasElement[] {
  if (catFrames) return catFrames;
  catFrames = [0, 1].map((f) => {
    const c = makeCanvas(16, 14);
    const g = ctx2d(c);
    const O = '#e8923a';
    const D = '#b8661e';
    rect(g, 4, 6, 8, 7, O);
    rect(g, 5, 2, 6, 5, O);
    rect(g, 5, 1, 2, 2, O);
    rect(g, 9, 1, 2, 2, O);
    rect(g, 6, 7, 1, 5, D);
    rect(g, 9, 7, 1, 5, D);
    rect(g, 6, 4, 1, 1, '#1a1a1a');
    rect(g, 9, 4, 1, 1, '#1a1a1a');
    rect(g, 7, 5, 2, 1, '#f2b0a0');
    if (f === 0) rect(g, 12, 9, 3, 2, O);
    else rect(g, 12, 6, 2, 4, O);
    outlineCanvas(c);
    return c;
  });
  return catFrames;
}

let starFrames: HTMLCanvasElement[] | null = null;

/** Undertale 存檔點：閃爍的黃色星星 */
export function getSaveFrames(): HTMLCanvasElement[] {
  if (starFrames) return starFrames;
  starFrames = [0, 1].map((f) => {
    const c = makeCanvas(14, 14);
    const g = ctx2d(c);
    const Y = '#ffe11a';
    rect(g, 6, 1, 2, 12, Y);
    rect(g, 1, 6, 12, 2, Y);
    rect(g, 4, 4, 6, 6, Y);
    rect(g, 3, 5, 8, 4, Y);
    rect(g, 6, 6, 2, 2, f ? '#ffffff' : '#fff7b0');
    outlineCanvas(c);
    return c;
  });
  return starFrames;
}

/** 主角色顯示名稱（存檔畫面用） */
export function mageName(id: CharacterId): string {
  return getCharacter(id).nameZh;
}
