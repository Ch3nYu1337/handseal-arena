import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

let dracoLoader: DRACOLoader | null = null;
function gltfLoader() {
  const loader = new GLTFLoader();
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  }
  loader.setDRACOLoader(dracoLoader);
  return loader;
}
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getCharacter, type CharacterId, type MageCharacter } from '../data/characters';

/**
 * 玩家角色（頭轉 / 青海搖 / 科目三）：三個 GLB 共用同一套 19 骨人形骨架，各帶一段舞步動畫。
 * - 戰鬥待機：以骨骼程式擺出站姿（呼吸 + 彈跳），蓄力時雙手前推
 * - 施法：播放舞步中最有力的一小段；奧義：完整跳一遍
 * - 準備 / 過關 / 全破：循環跳舞
 * - 格擋：雙拳護臉；落敗：跪倒
 * 站姿與舞步之間用逐骨 slerp 混合，切換平順。
 * 模型只在第一次用到時下載（選了哪位才載哪位）。
 */

export const BONE_NAMES = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftForearm',
  'LeftHand',
  'RightShoulder',
  'RightUpperArm',
  'RightForearm',
  'RightHand',
  'LeftThigh',
  'LeftShin',
  'LeftFoot',
  'RightThigh',
  'RightShin',
  'RightFoot',
] as const;
export type BoneName = (typeof BONE_NAMES)[number];

const templates = new Map<CharacterId, Promise<GLTF>>();

/** 每位角色只下載一次，之後都從同一份模板複製骨架 */
export function loadCharacterTemplate(id: CharacterId): Promise<GLTF> {
  let p = templates.get(id);
  if (!p) {
    p = gltfLoader().loadAsync(getCharacter(id).url).catch((err) => {
      templates.delete(id);
      throw err;
    });
    templates.set(id, p);
  }
  return p;
}

export type AvatarMode = 'battle' | 'showcase' | 'defeat';

export interface AvatarPoseInput {
  time: number;
  mode: AvatarMode;
  /** 0..1 蓄力 / 出手時雙手前推 */
  castKick: number;
  guarding: boolean;
  /** 0..1 受擊後仰 */
  hit: number;
}

const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _q = new THREE.Quaternion();
const _clipHips = new THREE.Vector3();
const _box = new THREE.Box3();

/** 量測 T-pose 模型高度（不同角色身高不同，統一縮放到同一個顯示高度） */
function measureHeight(model: THREE.Object3D): number {
  model.updateMatrixWorld(true);
  _box.setFromObject(model);
  const h = _box.max.y - _box.min.y;
  return Number.isFinite(h) && h > 0.2 ? h : 1.74;
}

/** 直接把骨頭設成某個尤拉角（骨架是全單位旋轉的 T-pose） */
export function setBoneEuler(bone: THREE.Bone | undefined, rx: number, ry: number, rz: number) {
  if (!bone) return;
  _euler.set(rx, ry, rz, 'XYZ');
  bone.quaternion.setFromEuler(_euler);
}

export class DanceAvatar {
  /** 掛到法師 root 底下（root 的前方是 -Z） */
  readonly object = new THREE.Group();
  readonly character: MageCharacter;
  private model: THREE.Object3D;
  private mixer: THREE.AnimationMixer;
  private action: THREE.AnimationAction | null = null;
  private duration = 0;
  private bones: Partial<Record<BoneName, THREE.Bone>> = {};
  private boneList: THREE.Bone[] = [];
  private idleQ: THREE.Quaternion[] = [];
  private hipsIdle = new THREE.Vector3();
  private hipsRestY = 0.92;
  private danceWeight = 0;
  private danceT = 0;
  private burst: { end: number; speed: number } | null = null;

  constructor(gltf: GLTF, characterId: CharacterId, height = 1.9) {
    this.character = getCharacter(characterId);
    this.model = cloneSkinned(gltf.scene);
    this.model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
    });
    this.model.scale.setScalar(height / measureHeight(this.model));
    // glTF 正面是 +Z；法師 root 的正面是 -Z（面向首領）
    this.model.rotation.y = Math.PI;
    this.object.add(this.model);

    for (const name of BONE_NAMES) {
      const b = this.model.getObjectByName(name) as THREE.Bone | undefined;
      if (b) {
        this.bones[name] = b;
        this.boneList.push(b);
        this.idleQ.push(new THREE.Quaternion());
      }
    }
    if (this.bones.Hips) this.hipsRestY = this.bones.Hips.position.y;

    this.mixer = new THREE.AnimationMixer(this.model);
    const clip = gltf.animations.find((a) => a.name === this.character.clip) ?? gltf.animations[0];
    if (clip) {
      this.action = this.mixer.clipAction(clip);
      this.action.play();
      this.duration = clip.duration;
    }
  }

  get loaded() {
    return this.boneList.length > 0;
  }

  /** 施法時跳一小段招牌動作；奧義時完整跳一遍 */
  burstDance(kind: 'cast' | 'ult') {
    if (!this.action) return;
    if (kind === 'ult') {
      this.danceT = 0;
      this.burst = { end: this.duration, speed: this.character.ultSpeed };
    } else {
      const c = this.character.cast;
      this.danceT = c.start;
      this.burst = { end: Math.min(c.end, this.duration), speed: c.speed };
    }
  }

  private set(name: BoneName, rx: number, ry: number, rz: number) {
    setBoneEuler(this.bones[name], rx, ry, rz);
  }

  /** 骨架是全單位旋轉的 T-pose：左臂沿 +X、右臂沿 -X、腿沿 -Y，正面 +Z */
  private applyIdle(p: AvatarPoseInput) {
    const t = p.time;
    const breathe = Math.sin(t * 2.4);
    const bounce = Math.abs(Math.sin(t * 3.2));
    const hips = this.bones.Hips;
    const restY = this.hipsRestY;

    if (p.mode === 'defeat') {
      if (hips) hips.position.set(0, restY * 0.46, 0);
      this.set('Hips', 0, 0, 0);
      this.set('Spine', 0.7, 0, 0);
      this.set('Chest', 0.2, 0, 0);
      this.set('Neck', 0.2, 0, 0);
      this.set('Head', 0.4 + breathe * 0.02, 0, 0);
      this.set('LeftShoulder', 0, 0, 0);
      this.set('RightShoulder', 0, 0, 0);
      this.set('LeftUpperArm', -0.35, 0, -1.35);
      this.set('RightUpperArm', -0.35, 0, 1.35);
      this.set('LeftForearm', 0, -0.3, 0);
      this.set('RightForearm', 0, 0.3, 0);
      this.set('LeftHand', 0, 0, 0);
      this.set('RightHand', 0, 0, 0);
      this.set('LeftThigh', -1.45, 0, 0.12);
      this.set('RightThigh', -1.45, 0, -0.12);
      this.set('LeftShin', 2.3, 0, 0);
      this.set('RightShin', 2.3, 0, 0);
      this.set('LeftFoot', 0, 0, 0);
      this.set('RightFoot', 0, 0, 0);
      return;
    }

    const guard = p.guarding ? 1 : 0;
    const kick = Math.max(0, Math.min(1, p.castKick)) * (1 - guard);
    const hit = Math.max(0, Math.min(1, p.hit));

    if (hips) hips.position.set(0, restY - 0.035 * bounce - 0.06 * guard, 0);
    this.set('Hips', 0, Math.sin(t * 1.6) * 0.06, 0);
    this.set('Spine', 0.05 + breathe * 0.02 + guard * 0.18 - hit * 0.25, 0, 0);
    this.set('Chest', 0.03 + kick * 0.1, 0, 0);
    this.set('Neck', 0, 0, 0);
    this.set('Head', -0.05 - hit * 0.25 + guard * 0.1, Math.sin(t * 0.9) * 0.08, 0);
    this.set('LeftShoulder', 0, 0, 0);
    this.set('RightShoulder', 0, 0, 0);

    // 手臂：待機下垂 → 蓄力往前推 → 格擋雙拳護臉
    const idleRx = -0.15 + breathe * 0.03;
    const armRx = idleRx * (1 - kick) + -1.35 * kick;
    const armRz = 1.25 * (1 - kick) + 0.9 * kick;
    const foreBend = 0.55 * (1 - kick) + 0.08 * kick;
    this.set('LeftUpperArm', armRx * (1 - guard) + -1.15 * guard, 0, -(armRz * (1 - guard) + 0.95 * guard));
    this.set('RightUpperArm', armRx * (1 - guard) + -1.15 * guard, 0, armRz * (1 - guard) + 0.95 * guard);
    this.set('LeftForearm', 0, -(foreBend * (1 - guard) + 1.9 * guard), 0);
    this.set('RightForearm', 0, foreBend * (1 - guard) + 1.9 * guard, 0);
    this.set('LeftHand', 0, 0, 0);
    this.set('RightHand', 0, 0, 0);

    // 腿：小彈跳
    this.set('LeftThigh', -0.06 - 0.16 * bounce - 0.2 * guard, 0, 0.1);
    this.set('RightThigh', -0.06 - 0.16 * bounce - 0.2 * guard, 0, -0.1);
    this.set('LeftShin', 0.1 + 0.3 * bounce + 0.35 * guard, 0, 0);
    this.set('RightShin', 0.1 + 0.3 * bounce + 0.35 * guard, 0, 0);
    this.set('LeftFoot', 0, 0, 0);
    this.set('RightFoot', 0, 0, 0);
  }

  update(dt: number, p: AvatarPoseInput) {
    if (!this.loaded) return;

    // 1. 舞步時間軸
    if (p.mode === 'showcase' && this.action) {
      this.burst = null;
      this.danceT = (this.danceT + dt) % Math.max(0.1, this.duration);
    } else if (this.burst) {
      this.danceT += dt * this.burst.speed;
      if (this.danceT >= this.burst.end) {
        this.danceT = this.burst.end;
        this.burst = null;
      }
    }
    const wantDance = Boolean(this.action) && (p.mode === 'showcase' || this.burst !== null);
    this.danceWeight += ((wantDance ? 1 : 0) - this.danceWeight) * Math.min(1, dt * 14);

    // 2. 站姿（程式擺骨）
    this.applyIdle(p);

    // 3. 疊上舞步：逐骨 slerp（weight 0 = 站姿，1 = 舞步）
    const w = this.danceWeight;
    if (w > 0.002 && this.action) {
      const hips = this.bones.Hips;
      this.boneList.forEach((b, i) => this.idleQ[i].copy(b.quaternion));
      if (hips) this.hipsIdle.copy(hips.position);
      this.action.time = this.danceT;
      this.mixer.update(0);
      this.boneList.forEach((b, i) => {
        _q.copy(this.idleQ[i]).slerp(b.quaternion, w);
        b.quaternion.copy(_q);
      });
      if (hips) {
        _clipHips.copy(hips.position);
        hips.position.lerpVectors(this.hipsIdle, _clipHips, w);
      }
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.object.parent?.remove(this.object);
  }
}
