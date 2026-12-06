import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

/** Draco 解碼器：模型改用 Draco 壓縮，首頁載入量從 16MB 降到不到 1MB */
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
import { BOSSES } from '../data/grimoire';

export interface CustomBossBones {
  root: THREE.Bone | null;
  spine: THREE.Bone | null;
  chest: THREE.Bone | null;
  neck: THREE.Bone | null;
  head: THREE.Bone | null;
  shoulderL: THREE.Bone | null;
  upperArmL: THREE.Bone | null;
  forearmL: THREE.Bone | null;
  handL: THREE.Bone | null;
  shoulderR: THREE.Bone | null;
  upperArmR: THREE.Bone | null;
  forearmR: THREE.Bone | null;
  handR: THREE.Bone | null;
  thighL: THREE.Bone | null;
  shinL: THREE.Bone | null;
  footL: THREE.Bone | null;
  thighR: THREE.Bone | null;
  shinR: THREE.Bone | null;
  footR: THREE.Bone | null;
  certIntact: THREE.Bone | null;
  certLTop: THREE.Bone | null;
  certRTop: THREE.Bone | null;
}

export interface CustomBossRig3D {
  root: THREE.Group;
  body: THREE.Group;
  modelRoot: THREE.Object3D;
  mixer: THREE.AnimationMixer | null;
  awardAction: THREE.AnimationAction | null;
  awardDuration: number;
  setAwardClipTime: (sec: number) => void;
  resetToLocomotionPose: () => void;
  bones: CustomBossBones;
  restQuats: Map<THREE.Bone, THREE.Quaternion>;
  restPositions: Map<THREE.Bone, THREE.Vector3>;
  isTPoseRig: boolean;
  hasHumanoidBones: boolean;
  materials: THREE.MeshStandardMaterial[];
  baseEmissives: THREE.Color[];
  shieldMesh: THREE.Mesh;
  telegraphRing: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  coreY: number;
  headY: number;
  facingOffsetY: number;
}

const BOSS_GLB_URL = './models/boss.glb?v=v2-real-1';

let cachedGltfPromise: Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> | null = null;

export function preloadBossGltf(
  url = BOSS_GLB_URL
): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  if (cachedGltfPromise) return cachedGltfPromise;
  const loader = gltfLoader();
  cachedGltfPromise = new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => resolve({ scene: gltf.scene, animations: gltf.animations || [] }),
      undefined,
      (err) => {
        cachedGltfPromise = null;
        reject(err);
      }
    );
  });
  return cachedGltfPromise;
}

/**
 * Wraps the unified photo-baked 26-joint v2 Boss GLB (王育文 — 再拔一獎) into an arena-ready rig:
 * - Normalized cleanly to 4.4 world units tall with sneakers grounded at Y = 0
 * - Exposes native 30-channel DoubleAwardVictory AnimationClip via setAwardClipTime(sec)
 * - Exposes all humanoid joints + rest pose for athletic running, aerial flight, blink & stagger!
 */
/** 另外載入一份獨立的首領模型（不跟戰鬥畫面共用同一個物件，例如地圖像素圖烘焙用） */
export function loadPrivateBossGltf(): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> {
  return gltfLoader().loadAsync(BOSS_GLB_URL).then((g) => ({ scene: g.scene, animations: g.animations }));
}

/**
 * 注意：預設使用共用的模型物件——同一時間只能有一個 rig 掛著它。
 * 需要第二份（例如離屏烘焙）時請傳入 loadPrivateBossGltf() 的結果。
 */
export async function buildCustomGlbBossRig(
  stageIndex: number,
  privateGltf?: { scene: THREE.Group; animations: THREE.AnimationClip[] }
): Promise<CustomBossRig3D> {
  const boss = BOSSES[stageIndex] || BOSSES[0];
  const mainColor = new THREE.Color(boss.color);
  const gltf = privateGltf ?? (await preloadBossGltf(BOSS_GLB_URL));

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const modelRoot = gltf.scene;

  // Compute exact bind-pose bounding box ONCE so re-mounts never drift if clip was mid-pose
  if (!modelRoot.userData.normFit) {
    modelRoot.position.set(0, 0, 0);
    modelRoot.rotation.set(0, 0, 0);
    modelRoot.scale.set(1, 1, 1);
    modelRoot.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(modelRoot);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const targetHeight = 4.4;
    const scale = targetHeight / Math.max(0.1, size.y);
    modelRoot.userData.normFit = {
      scale,
      offsetX: -center.x * scale,
      offsetY: -box.min.y * scale,
      offsetZ: -center.z * scale,
      normHeight: Math.max(2.6, size.y * scale),
    };
  }

  const fit = modelRoot.userData.normFit as {
    scale: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    normHeight: number;
  };
  modelRoot.scale.setScalar(fit.scale);
  modelRoot.position.set(fit.offsetX, fit.offsetY, fit.offsetZ);
  modelRoot.rotation.set(0, 0, 0);

  // Collect PBR materials & all skeleton bones (storing true bind-pose quaternions & positions)
  const materials: THREE.MeshStandardMaterial[] = [];
  const baseEmissives: THREE.Color[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  const restQuats = new Map<THREE.Bone, THREE.Quaternion>();
  const restPositions = new Map<THREE.Bone, THREE.Vector3>();
  const allBones: THREE.Bone[] = [];

  modelRoot.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      const bone = obj as THREE.Bone;
      const normKey = bone.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      boneMap.set(normKey, bone);
      allBones.push(bone);

      if (!bone.userData.bindRestQuat) {
        bone.userData.bindRestQuat = bone.quaternion.clone();
        bone.userData.bindRestPos = bone.position.clone();
      } else {
        bone.quaternion.copy(bone.userData.bindRestQuat as THREE.Quaternion);
        bone.position.copy(bone.userData.bindRestPos as THREE.Vector3);
      }
      restQuats.set(bone, (bone.userData.bindRestQuat as THREE.Quaternion).clone());
      restPositions.set(bone, (bone.userData.bindRestPos as THREE.Vector3).clone());
    }
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((m) => {
      const std = m as THREE.MeshStandardMaterial;
      if (std && 'emissive' in std) {
        if (!materials.includes(std)) {
          materials.push(std);
          baseEmissives.push(std.emissive ? std.emissive.clone() : new THREE.Color(0x000000));
        }
      }
    });
  });

  const findBone = (...keys: string[]) => {
    for (const k of keys) {
      const hit = boneMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  const bones: CustomBossBones = {
    root: findBone('hips', 'root', 'pelvis'),
    spine: findBone('spine', 'torso'),
    chest: findBone('chest'),
    neck: findBone('neck'),
    head: findBone('head'),
    shoulderL: findBone('leftshoulder'),
    upperArmL: findBone('leftupperarm', 'upperarml', 'leftarm'),
    forearmL: findBone('leftforearm', 'forearml', 'lowerarml'),
    handL: findBone('lefthand'),
    shoulderR: findBone('rightshoulder'),
    upperArmR: findBone('rightupperarm', 'upperarmr', 'rightarm'),
    forearmR: findBone('rightforearm', 'forearmr', 'lowerarmr'),
    handR: findBone('righthand'),
    thighL: findBone('leftthigh', 'thighl', 'leftupleg'),
    shinL: findBone('leftshin', 'shinl', 'leftleg'),
    footL: findBone('leftfoot'),
    thighR: findBone('rightthigh', 'thighr', 'rightupleg'),
    shinR: findBone('rightshin', 'shinr', 'rightleg'),
    footR: findBone('rightfoot'),
    certIntact: findBone('certintact'),
    certLTop: findBone('certltop'),
    certRTop: findBone('certrtop'),
  };

  const hasHumanoidBones = Boolean(bones.thighL && bones.thighR && bones.upperArmL && bones.upperArmR);
  const isTPoseRig = Boolean(boneMap.has('leftupperarm') && boneMap.has('rightupperarm'));

  body.add(modelRoot);

  // Setup AnimationMixer for the built-in 30-channel DoubleAwardVictory clip!
  let mixer: THREE.AnimationMixer | null = null;
  let awardAction: THREE.AnimationAction | null = null;
  let awardDuration = 3.809;
  const clip = gltf.animations[0] || null;
  if (clip) {
    mixer = new THREE.AnimationMixer(modelRoot);
    awardAction = mixer.clipAction(clip);
    awardAction.setLoop(THREE.LoopOnce, 1);
    awardAction.clampWhenFinished = true;
    awardDuration = Math.max(0.1, clip.duration);
  }

  const setAwardClipTime = (sec: number) => {
    if (!mixer || !awardAction) return;
    const clamped = Math.max(0, Math.min(awardDuration, sec));
    if (!awardAction.isRunning()) {
      awardAction.play();
    }
    awardAction.enabled = true;
    awardAction.paused = false;
    mixer.setTime(clamped);
  };

  const resetToLocomotionPose = () => {
    // Restore bind-pose positions & rotations cleanly before applying procedural run/fly/stagger
    for (const bone of allBones) {
      const rq = restQuats.get(bone);
      const rp = restPositions.get(bone);
      if (rq) bone.quaternion.copy(rq);
      if (rp) bone.position.copy(rp);
      bone.scale.set(1, 1, 1);
    }
    // Hide the 3 certificate prop bones during non-attack locomotion/flight/stagger
    if (bones.certIntact) bones.certIntact.scale.set(0, 0, 0);
    if (bones.certLTop) bones.certLTop.scale.set(0, 0, 0);
    if (bones.certRTop) bones.certRTop.scale.set(0, 0, 0);
  };

  // Start cleanly in locomotion stance (certificate hidden until Boss Entrance / Attack!)
  resetToLocomotionPose();

  const normHeight = fit.normHeight;
  const coreY = normHeight * 0.56;
  const headY = normHeight + 0.35;

  // Translucent Boss Shield Barrier (visible only when bossShield > 0)
  const shieldMesh = new THREE.Mesh(
    new THREE.SphereGeometry(Math.max(2.2, normHeight * 0.58), 36, 28),
    new THREE.MeshPhysicalMaterial({
      color: 0x5b9bff,
      emissive: 0x1d5fbf,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.2,
      roughness: 0.08,
      clearcoat: 1.0,
    })
  );
  shieldMesh.position.y = normHeight * 0.5;
  shieldMesh.visible = false;
  root.add(shieldMesh);

  // Floor Telegraph Ring around Boss feet
  const telegraphMat = new THREE.MeshBasicMaterial({
    color: mainColor,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
  });
  const telegraphRing = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.84, 64), telegraphMat);
  telegraphRing.rotation.x = -Math.PI / 2;
  telegraphRing.position.y = 0.06;
  root.add(telegraphRing);

  return {
    root,
    body,
    modelRoot,
    mixer,
    awardAction,
    awardDuration,
    setAwardClipTime,
    resetToLocomotionPose,
    bones,
    restQuats,
    restPositions,
    isTPoseRig,
    hasHumanoidBones,
    materials,
    baseEmissives,
    shieldMesh,
    telegraphRing,
    telegraphMat,
    coreY,
    headY,
    facingOffsetY: 0,
  };
}
