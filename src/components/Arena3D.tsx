import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { BOSSES, SEALS } from '../data/grimoire';
import { qualityOffset, type QualityPref } from '../three/quality';
import type { BattleEngine } from '../engine/battleEngine';
import {
  buildBossRig3D,
  buildMageRig,
  create3DHandRig,
  createRuneFloorTexture,
  createSkyDome,
  createSoftGlowTexture,
  update3DHandFromLandmarks,
  update3DHandPresetPose,
  type BossRig3D,
  type HandRig3D,
  type MageRig3D,
} from '../three/models';
import { buildCustomGlbBossRig, type CustomBossRig3D } from '../three/bossLoader';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DanceAvatar, loadCharacterTemplate, type AvatarMode } from '../three/danceAvatar';
import { isCharacterId, type CharacterId } from '../data/characters';
import {
  ELEMENT_HEX,
  RetroShader,
  VfxSystem,
  createAmbientMotes,
  createBeamMaterial,
  createNeutralGlowTexture,
  getPalette,
  type VfxElement,
} from '../three/vfx';
import { spellSynth } from '../audio/spellSynth';
import type { AimState, CameraMode, HandTelemetry, RoomPlayer, SealId } from '../types/game';

interface Arena3DProps {
  engine: BattleEngine;
  theme: 'light' | 'dark';
  cameraMode: CameraMode;
  handRef: MutableRefObject<HandTelemetry>;
  teammatesRef: MutableRefObject<RoomPlayer[]>;
  castProgressRef: MutableRefObject<number>;
  aimStateRef: MutableRefObject<AimState>;
  localPlayerColor: string;
  reduceMotion?: boolean;
  /** 獲勝轉場：'closeup' 時首領跪地、鏡頭切特寫 */
  cinematicShotRef?: MutableRefObject<'none' | 'closeup'>;
  /** false 時暫停渲染與戰鬥模擬（主畫面 / 地圖探索時不佔 GPU） */
  active?: boolean;
  /** 玩家選擇的法師 */
  characterId?: CharacterId;
  /** 畫質：自動依 FPS 調整內部解析度 */
  quality?: QualityPref;
}

// Semicircle positions for up to 3 remote co-op teammates flanking the local player at (0, 0, 5.2)
// 本機玩家站在左前方（畫面左下，不會被底部戰鬥框擋住）；隊友依序排在右前、左右兩翼
const LOCAL_SPOT: [number, number] = [-4.2, 3.6];
/** 首領頭上預警框的字 */
const KIND_GLYPH: Partial<Record<string, string>> = {
  attack: '擊',
  heavy: '!',
  seal_break: '印',
  barrier: '盾',
  combo: '連',
  rain: '雨',
  dash: '衝',
  lock: '封',
};
const KIND_LABEL: Partial<Record<string, string>> = {
  attack: '攻擊',
  heavy: '重擊',
  combo: '連擊',
  rain: '落雨',
  dash: '衝刺',
  lock: '封印',
};
/** 隊友相對本機法師站位的倍率 / 前後位移（x 乘上本機 x、z 加上位移） */
const MATE_OFFSETS: Array<[number, number]> = [
  [-0.95, -4.4],
  [0.7, -6.0],
  [-0.7, -6.0],
];
const TEAMMATE_SPOTS: Array<[number, number]> = [
  [4.2, 3.6],
  [-6.6, 1.4],
  [6.6, 1.4],
  [-7.6, -1.5],
];

/** 俐方體11號：12px 網格點陣字，用 12 / 24 / 36px 才會清楚 */
const PIXEL_FONT = '"Cubic 11", "Microsoft JhengHei UI", monospace';

/** 每個「遊戲像素」佔幾個 CSS 像素：約 270 行掃描線的復古解析度 */
const pixelSizeFor = (cssHeight: number) => Math.max(2, Math.round(cssHeight / 270));

interface ProjectileGeoCache {
  sphere: THREE.SphereGeometry;
  torus: THREE.TorusGeometry;
  octa: THREE.OctahedronGeometry;
  spikeRing: THREE.TorusGeometry;
}

interface ProjectileEntry {
  group: THREE.Group;
  element: VfxElement;
  kind: string;
  fromBoss: boolean;
  fromSlot?: number;
  isCrit: boolean;
  powerScale: number;
  parried: boolean;
  /** 首領閃避：抵達時只冒小火花，不播命中特效 */
  missed: boolean;
  color: THREE.Color;
  lastPos: THREE.Vector3;
  dir: THREE.Vector3;
  spinners: THREE.Object3D[];
  materials: THREE.Material[];
}

/** 依元素打造的投射物：白熱核心 + 元素光暈 + 專屬造型（不再每顆掛 PointLight） */
function createProjectileVisual(
  element: VfxElement,
  colorHex: string,
  isUltimate: boolean,
  fromBoss: boolean,
  glowTex: THREE.Texture,
  geos: ProjectileGeoCache
): { group: THREE.Group; spinners: THREE.Object3D[]; materials: THREE.Material[] } {
  const g = new THREE.Group();
  const pal = getPalette(element);
  const spinners: THREE.Object3D[] = [];
  const materials: THREE.Material[] = [];
  const r = isUltimate ? (fromBoss ? 0.46 : 0.5) : fromBoss ? 0.38 : 0.24;
  const bossCol = new THREE.Color(colorHex);

  const coreMat = new THREE.MeshBasicMaterial({
    color: fromBoss ? bossCol.clone().lerp(new THREE.Color('#ffe2d0'), 0.35).multiplyScalar(1.6) : pal.core.clone().multiplyScalar(2.2),
  });
  materials.push(coreMat);
  const core = new THREE.Mesh(geos.sphere, coreMat);
  core.scale.setScalar(r);
  if (element === 'thunder' && !fromBoss) core.scale.set(r * 0.5, r * 0.5, r * 3.2);
  g.add(core);

  const haloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: (fromBoss ? bossCol.clone() : pal.glow.clone()).multiplyScalar(fromBoss ? 1.2 : 1.3),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.push(haloMat);
  const halo = new THREE.Sprite(haloMat);
  halo.scale.setScalar(r * (isUltimate ? 5.5 : 5));
  g.add(halo);

  const addRing = (color: THREE.Color, scale: number, tilt: number, geo: THREE.TorusGeometry = geos.torus) => {
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(m);
    const ring = new THREE.Mesh(geo, m);
    ring.scale.setScalar(scale);
    ring.rotation.x = tilt;
    g.add(ring);
    spinners.push(ring);
    return ring;
  };

  if (fromBoss) {
    addRing(bossCol.clone().multiplyScalar(2.4), r * 1.7, Math.PI / 2, geos.spikeRing);
    addRing(new THREE.Color('#ffd27a').multiplyScalar(1.6), r * 2.2, 0.3);
  } else if (element === 'earth') {
    const crystalMat = new THREE.MeshBasicMaterial({ color: pal.glow.clone().multiplyScalar(1.7) });
    materials.push(crystalMat);
    const crystal = new THREE.Mesh(geos.octa, crystalMat);
    crystal.scale.set(r * 1.2, r * 1.7, r * 1.2);
    g.add(crystal);
    spinners.push(crystal);
    addRing(pal.deep.clone().multiplyScalar(2.2), r * 2.1, Math.PI / 2);
  } else if (element === 'water') {
    addRing(pal.glow.clone().multiplyScalar(2.4), r * 1.8, 0);
  } else if (element === 'fire') {
    const flameMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: pal.deep.clone().multiplyScalar(2.0),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.push(flameMat);
    const flame = new THREE.Sprite(flameMat);
    flame.scale.set(r * 5, r * 9, 1);
    flame.position.y = r * 0.8;
    g.add(flame);
  }

  if (element === 'arcane' || isUltimate) {
    addRing(pal.core.clone().multiplyScalar(2.6), r * 2.0, Math.PI / 2);
    addRing(pal.deep.clone().multiplyScalar(2.4), r * 2.6, 0.4);
  }

  return { group: g, spinners, materials };
}

export function Arena3D({
  engine,
  theme,
  cameraMode,
  handRef,
  teammatesRef,
  castProgressRef,
  aimStateRef,
  localPlayerColor,
  reduceMotion = false,
  cinematicShotRef,
  active = true,
  characterId = 'headspin',
  quality = 'auto',
}: Arena3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const mouseRef = useRef({ x: 0, y: 0, screenX: 0.5, screenY: 0.44, lastMoveAt: 0 });
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  cameraModeRef.current = cameraMode;
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const cineShotHolder = useRef(cinematicShotRef);
  cineShotHolder.current = cinematicShotRef;
  const activeRef = useRef(active);
  activeRef.current = active;
  /** 額外的像素放大倍率：畫質設定 + 自動調整 */
  const psBoostRef = useRef(qualityOffset(quality));
  psBoostRef.current = quality === 'auto' ? psBoostRef.current : qualityOffset(quality);
  const characterRef = useRef<CharacterId>(characterId);
  characterRef.current = characterId;

  useEffect(() => {
    const container = containerRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!container || !hudCanvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('瀏覽器未啟用 WebGL，請確認硬體加速設定。');
      return;
    }

    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.domElement.className = 'arena-webgl-canvas';
    // 正式版不做同步的著色器錯誤檢查（會讓每次編譯都卡住主執行緒）
    renderer.debug.checkShaderErrors = import.meta.env.DEV;

    container.insertBefore(renderer.domElement, hudCanvas);

    // ---- Scene, Studio IBL Environment Reflections, Crimson-Gold Twilight Sky & Fog ----
    const scene = new THREE.Scene();
    const bgHex = theme === 'dark' ? 0x100918 : 0x140c1f;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(0x140b1d, 0.017);
    if (import.meta.env.DEV) Object.assign(window, { __hsRenderer: renderer, __hsScene: scene });

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.42;

    const glowTex = createSoftGlowTexture();
    const neutralGlowTex = createNeutralGlowTexture();
    const skyDome = createSkyDome();
    scene.add(skyDome);

    const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 120);
    camera.position.set(0, 4.2, 11.2);
    const camLookTarget = new THREE.Vector3(0, 2.3, -4.5);

    // ---- Post-processing: HDR 渲染 → Bloom 輝光 → ACES 色調映射輸出 ----
    // 8-bit 像素化：整個場景以低解析度渲染，再由 CSS image-rendering: pixelated 放大
    const composer = new EffectComposer(
      renderer,
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      })
    );
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(320, 180), 0.3, 0.2, 0.95);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    const retroPass = new ShaderPass(RetroShader);
    composer.addPass(retroPass);

    /**
     * 預先編譯著色器：暫時讓隱藏物件可見，並以「後製管線的離屏緩衝」為目標編譯——
     * 場景實際畫進那裡（不做色調映射、線性色彩），用螢幕當目標會編出用不到的版本。
     */
    const prewarmShaders = () => {
      const hidden: THREE.Object3D[] = [];
      scene.traverse((o) => {
        if (!o.visible && !(o as THREE.Light).isLight) {
          hidden.push(o);
          o.visible = true;
        }
      });
      const prevTarget = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(composer.readBuffer);
        renderer.compile(scene, camera);
      } catch (err) {
        console.warn('[Arena3D] shader prewarm failed', err);
      } finally {
        renderer.setRenderTarget(prevTarget);
        hidden.forEach((o) => {
          o.visible = false;
        });
      }
    };

    // ---- GPU 粒子特效系統 ----
    const vfx = new VfxSystem(scene);

    // ---- Warm-vs-Cool Cinema Lighting (Gold Key + Cool Moonlight Rim + Crimson Horizon) ----
    const hemi = new THREE.HemisphereLight(0xffd7a8, 0x1d1126, 1.05);
    scene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xffe6bd, 1.55);
    dirLight.position.set(7, 15, 10);
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x78aaff, 0.85);
    rimLight.position.set(-9, 7, -11);
    scene.add(rimLight);

    const horizonGlowLight = new THREE.PointLight(0xe86a4a, 6.5, 36);
    horizonGlowLight.position.set(0, 6.5, -15.5);
    scene.add(horizonGlowLight);

    const bossLight = new THREE.PointLight(0xd94826, 8, 22);
    bossLight.position.set(0, 3.4, -4.8);
    scene.add(bossLight);

    const castLight = new THREE.PointLight(0xf5c46b, 2.8, 12);
    castLight.position.set(0, 2.0, 4.6);
    scene.add(castLight);

    // ---- Grand Obsidian-Lacquer & Brushed-Gold Tiered Sanctum Dais ----
    const platformMat = new THREE.MeshPhysicalMaterial({
      color: 0x0a0810,
      roughness: 0.55,
      metalness: 0.4,
      clearcoat: 0.25,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.18,
    });
    const goldMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6b862,
      emissive: 0x7c4a12,
      emissiveIntensity: 0.45,
      metalness: 0.92,
      roughness: 0.22,
      clearcoat: 0.5,
    });
    const lacquerRedMat = new THREE.MeshPhysicalMaterial({
      color: 0x8f1d28,
      emissive: 0x2c070c,
      emissiveIntensity: 0.35,
      roughness: 0.26,
      metalness: 0.32,
      clearcoat: 0.75,
    });

    const upperDeck = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 10.75, 0.64, 64), platformMat);
    upperDeck.position.y = -0.32;
    const lowerDeck = new THREE.Mesh(new THREE.CylinderGeometry(11.4, 12.6, 0.92, 64), platformMat);
    lowerDeck.position.y = -1.08;
    scene.add(upperDeck, lowerDeck);

    // Double beveled Brushed-Gold perimeter inlays
    const trimRing = new THREE.Mesh(new THREE.TorusGeometry(10.18, 0.095, 16, 96), goldMat);
    trimRing.rotation.x = Math.PI / 2;
    trimRing.position.y = 0.02;
    const outerTrimRing = new THREE.Mesh(new THREE.TorusGeometry(11.35, 0.075, 14, 96), goldMat);
    outerTrimRing.rotation.x = Math.PI / 2;
    outerTrimRing.position.y = -0.62;
    scene.add(trimRing, outerTrimRing);

    const runeTex = createRuneFloorTexture(renderer.capabilities.getMaxAnisotropy());
    const runeFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(18.2, 18.2),
      new THREE.MeshBasicMaterial({
        map: runeTex,
        color: new THREE.Color(1.25, 1.05, 0.82),
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    runeFloor.rotation.x = -Math.PI / 2;
    runeFloor.position.y = 0.03;
    scene.add(runeFloor);

    // ---- Grand Ceremonial Crimson-Gold Torii Sanctum Archway behind the Boss ----
    const toriiGroup = new THREE.Group();
    toriiGroup.position.set(0, -0.4, -13.6);
    const tColGeo = new THREE.CylinderGeometry(0.42, 0.56, 11.4, 24);
    const tBaseGeo = new THREE.CylinderGeometry(0.76, 0.86, 1.1, 24);
    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(tColGeo, lacquerRedMat);
      col.position.set(side * 5.2, 5.7, 0);
      const base = new THREE.Mesh(tBaseGeo, platformMat);
      base.position.set(side * 5.2, 0.55, 0);
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.08, 12, 32), goldMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(side * 5.2, 1.15, 0);
      toriiGroup.add(col, base, collar);
    }
    // Upper Kasagi lintel & lower Nuki tie-beam with brushed-gold trim
    const topBeam = new THREE.Mesh(new THREE.BoxGeometry(14.8, 0.72, 0.92), lacquerRedMat);
    topBeam.position.set(0, 11.25, 0);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(15.4, 0.24, 1.05), goldMat);
    topCap.position.set(0, 11.72, 0);
    const midBeam = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.46, 0.62), lacquerRedMat);
    midBeam.position.set(0, 9.25, 0);
    const centerPlaque = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.8, 0.24), goldMat);
    centerPlaque.position.set(0, 10.25, 0.12);
    toriiGroup.add(topBeam, topCap, midBeam, centerPlaque);

    // Slowly rotating Celestial Halo Ring framed inside the Torii archway
    const archHalo = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.055, 14, 72),
      new THREE.MeshBasicMaterial({
        color: 0xf5c86b,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
      })
    );
    archHalo.position.set(0, 5.4, -0.4);
    toriiGroup.add(archHalo);
    scene.add(toriiGroup);

    // High-altitude counter-rotating Celestial Sky Halo Rings
    const skyHaloOuter = new THREE.Mesh(
      new THREE.TorusGeometry(19.5, 0.07, 12, 96),
      new THREE.MeshBasicMaterial({
        color: 0xf5c86b,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
      })
    );
    skyHaloOuter.rotation.x = Math.PI / 2 + 0.14;
    skyHaloOuter.position.set(0, 14.5, -5.0);
    const skyHaloInner = new THREE.Mesh(
      new THREE.TorusGeometry(14.2, 0.05, 12, 80),
      new THREE.MeshBasicMaterial({
        color: 0xe86a4a,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
      })
    );
    skyHaloInner.rotation.x = Math.PI / 2 - 0.12;
    skyHaloInner.position.set(0, 13.8, -5.0);
    scene.add(skyHaloOuter, skyHaloInner);

    // Floating Obsidian-Lacquer & Gold Sanctum Columns with Warm Glowing Lantern Orbs
    const pillars: THREE.Group[] = [];
    const pillarGeo = new THREE.CylinderGeometry(0.38, 0.52, 6.8, 24);
    const pillarCapGeo = new THREE.CylinderGeometry(0.66, 0.46, 0.36, 24);
    const bandGeo = new THREE.TorusGeometry(0.46, 0.05, 14, 36);
    const lanternMat = new THREE.MeshPhysicalMaterial({
      color: 0xffe6a3,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.8,
      roughness: 0.18,
      metalness: 0.1,
    });
    const tipGeo = new THREE.SphereGeometry(0.34, 24, 20);

    for (let i = 0; i < 8; i++) {
      const ang = (Math.PI * 2 * i) / 8 + Math.PI / 8;
      // Keep front camera view and rear Torii archway unobstructed
      if (Math.sin(ang) > 0.68 || Math.sin(ang) < -0.82) continue;
      const pg = new THREE.Group();
      const body = new THREE.Mesh(pillarGeo, i % 2 === 0 ? platformMat : lacquerRedMat);
      const capTop = new THREE.Mesh(pillarCapGeo, goldMat);
      capTop.position.y = 3.45;
      const band1 = new THREE.Mesh(bandGeo, goldMat);
      band1.rotation.x = Math.PI / 2;
      band1.position.y = 1.85;
      const band2 = new THREE.Mesh(bandGeo, goldMat);
      band2.rotation.x = Math.PI / 2;
      band2.position.y = -1.2;
      const tip = new THREE.Mesh(tipGeo, lanternMat);
      tip.position.y = 4.2;
      const tipGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: 0xffb84d,
          transparent: true,
          opacity: 0.82,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      tipGlow.scale.set(2.1, 2.1, 1);
      tipGlow.position.y = 4.2;

      pg.add(body, capTop, band1, band2, tip, tipGlow);
      pg.position.set(Math.cos(ang) * 12.6, 3.0, Math.sin(ang) * 12.6 - 1.2);
      pg.userData = { baseY: 3.0, phase: i * 0.9, tip };
      scene.add(pg);
      pillars.push(pg);
    }

    // 環境飄浮光點：GPU 動畫的金色餘燼與冷色螢光
    const motes = createAmbientMotes(280, 14);
    scene.add(motes);

    // ---- Local Player 3D Mage Character (visible in 3rd-Person POV!) ----
    const localMagePos = new THREE.Vector3(LOCAL_SPOT[0], 0, LOCAL_SPOT[1]);
    const localMage: MageRig3D = buildMageRig(localPlayerColor || '#5b9bff');
    localMage.root.position.copy(localMagePos);

    // ---- 法師站位：依底部戰鬥框的實際位置，反推到 3D 地面上的空位，永遠不被 HUD 擋住 ----
    const localMageTarget = localMagePos.clone();
    const avatarCam = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 120);
    avatarCam.position.set(0, 4.35, 11.4); // 第三人稱基準鏡位（不含滑鼠視差與震動）
    avatarCam.lookAt(0, 2.35, -4.5);
    const avatarRay = new THREE.Raycaster();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const avatarHit = new THREE.Vector3();
    const avatarNdc = new THREE.Vector2();
    let nextAvatarSpotAt = 0;
    /** 首領台詞泡泡的上緣界線：不要鑽到頂部的首領血條底下 */
    let hudTopSafe = 150;
    const computeAvatarSpot = () => {
      const host = container.getBoundingClientRect();
      const bar = document.querySelector('.boss-bar')?.getBoundingClientRect();
      hudTopSafe = bar && bar.height > 0 ? Math.round(bar.bottom - host.top + 12) : 150;
      const w = host.width;
      const h = host.height;
      if (w < 10 || h < 10) return;
      const dock = document.querySelector('.hud-bottom-center')?.getBoundingClientRect();
      // 目標：法師「腳底」在畫面上的位置（相對於 3D 容器的 CSS 像素）
      let footX = w * 0.14;
      let footY = h - 18;
      if (dock && dock.width > 0) {
        const leftFree = dock.left - host.left - 16;
        if (leftFree >= 170) {
          // 左側空間夠：站在戰鬥框左邊空位的正中間（腳底留邊距，頭轉時腿也不出框）
          footX = Math.max(70, leftFree * 0.5);
          footY = h - 40;
        } else {
          // 窄螢幕：站在戰鬥框正上方偏左，腳踩框的上緣
          footX = Math.max(70, dock.left - host.left + dock.width * 0.16);
          footY = dock.top - host.top - 14;
        }
      }
      avatarCam.aspect = w / h;
      avatarCam.updateProjectionMatrix();
      // 首領飛高時實際鏡頭會往上仰（lookAt y 隨首領高度上移），一併算進來
      avatarCam.lookAt(0, 2.35 + bossPos.y * 0.42, -4.5);
      avatarCam.updateMatrixWorld();
      avatarNdc.set((footX / w) * 2 - 1, -(footY / h) * 2 + 1);
      avatarRay.setFromCamera(avatarNdc, avatarCam);
      if (!avatarRay.ray.intersectPlane(groundPlane, avatarHit)) return;
      // 限制在聖殿平台上，也不要擠到首領旁邊
      const r = Math.hypot(avatarHit.x, avatarHit.z);
      if (r > 9.4) avatarHit.multiplyScalar(9.4 / r);
      avatarHit.z = Math.max(-0.5, avatarHit.z);
      localMageTarget.set(avatarHit.x, 0, avatarHit.z);
    };
    scene.add(localMage.root);

    // ---- Local Player Live 3D Articulated Spirit Hands (Visible in BOTH 1st & 3rd Person!) ----
    const handsAnchor = new THREE.Group();
    handsAnchor.position.set(0, 1.72, 4.45);
    scene.add(handsAnchor);

    const handRigA: HandRig3D = create3DHandRig(glowTex);
    const handRigB: HandRig3D = create3DHandRig(glowTex);
    handsAnchor.add(handRigA.root, handRigB.root);

    // Whisper-subtle Foreground Arcane Casting Ring (never obscures 3D hands!)
    const castRingMat = new THREE.MeshBasicMaterial({
      color: 0x5b9bff,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
    });
    const castRingOuter = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.014, 14, 72), castRingMat);
    const castRingInner = new THREE.Mesh(
      new THREE.TorusGeometry(0.8, 0.008, 10, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
      })
    );
    handsAnchor.add(castRingOuter, castRingInner);

    // 3 Smooth Glossy Foreground Orbiting Seal Orbs
    const sealSlotMeshes: THREE.Mesh[] = [];
    const sealSlotMats: THREE.MeshPhysicalMaterial[] = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE.MeshPhysicalMaterial({
        color: 0x5b9bff,
        emissive: 0x5b9bff,
        emissiveIntensity: 1.25,
        roughness: 0.1,
        metalness: 0.25,
        clearcoat: 1.0,
      });
      const crystal = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 20), m);
      crystal.visible = false;
      handsAnchor.add(crystal);
      sealSlotMeshes.push(crystal);
      sealSlotMats.push(m);
    }

    // Sleek front-only 1st-Person Guard Ring (no wireframe polygon around body!)
    const fpShieldMat = new THREE.MeshBasicMaterial({
      color: 0x3fc07a,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const fpShieldMesh = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.08, 36), fpShieldMat);
    fpShieldMesh.position.set(0, 0.05, -0.85);
    fpShieldMesh.visible = false;
    handsAnchor.add(fpShieldMesh);

    // ---- Multiplayer Teammate 3D Mage Pool (up to 3 co-op allies!) ----
    const teammateRigs = new Map<string, { rig: MageRig3D; spotIdx: number; worldPos: THREE.Vector3 }>();

    // ---- 奧義光束：流動能量 shader，每幀對準首領核心 ----
    const ultBeamGroup = new THREE.Group();
    const beamCoreMat = createBeamMaterial('#ffffff', '#9cc4ff', false);
    const beamOuterMat = createBeamMaterial('#b8d4ff', '#9a5cff', true);
    const beamCore = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1, 24, 1, true), beamCoreMat);
    const beamOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.6, 1, 32, 1, true), beamOuterMat);
    beamCore.position.y = 0.5;
    beamOuter.position.y = 0.5;
    ultBeamGroup.add(beamCore, beamOuter);
    ultBeamGroup.visible = false;
    scene.add(ultBeamGroup);
    const beamUp = new THREE.Vector3(0, 1, 0);
    const beamDir = new THREE.Vector3();

    // ---- Unified Real-Photo 26-Joint Boss Rig (王育文 — 再拔一獎 v2 ./models/boss.glb) ----
    let currentBossStage = -1;
    let bossRig: BossRig3D | null = null;
    let customBossRig: CustomBossRig3D | null = null;
    let customBossLoading = false;
    let customBossFailed = false;
    let disposed = false;
    // 獲勝轉場：首領單膝跪地、右手按胸口（全黑那一刻切換，避免看到瞬移）
    let bossKneeling = false;
    let snapCineCamera = false;
    let cineSince = 0;

    // ---- 玩家角色（頭轉 / 青海搖 / 科目三）：選了哪位才下載哪位，切換時即時換上 ----
    const loadedTemplates = new Map<CharacterId, GLTF>();
    const pendingTemplates = new Set<CharacterId>();
    const failedTemplates = new Set<CharacterId>();
    let prewarmQueued = false;
    const requestTemplate = (id: CharacterId) => {
      if (loadedTemplates.has(id) || pendingTemplates.has(id) || failedTemplates.has(id)) return;
      pendingTemplates.add(id);
      loadCharacterTemplate(id)
        .then((gltf) => {
          pendingTemplates.delete(id);
          if (disposed) return;
          loadedTemplates.set(id, gltf);
        })
        .catch((err) => {
          pendingTemplates.delete(id);
          failedTemplates.add(id);
          console.warn(`[Arena3D] 角色模型 ${id} 載入失敗，保留法師模型：`, err);
        });
    };
    /** 回傳應顯示的角色：新模型還沒下載好就先保留舊的，下載好再換 */
    const syncAvatar = (rig: MageRig3D, current: DanceAvatar | null, want: CharacterId): DanceAvatar | null => {
      if (current && current.character.id === want) return current;
      const tpl = loadedTemplates.get(want);
      if (!tpl) {
        requestTemplate(want);
        return current;
      }
      const next = new DanceAvatar(tpl, want);
      if (!next.loaded) return current;
      current?.dispose();
      rig.body.visible = false; // 保留 root 上的護盾罩、法印珠、腳下色環
      rig.root.add(next.object);
      prewarmQueued = true;
      return next;
    };
    let localAvatar: DanceAvatar | null = null;
    let prevAvatarCastAt = engine.getVisualState().lastCastAt;
    const teammateAvatars = new Map<string, DanceAvatar>();
    /** 房間座位 → 隊友 id（隊友的法術要從他本人站的位置射出、並讓他做出攻擊動作） */
    const slotOwner = new Map<number, string>();
    const mateTarget = new THREE.Vector3();
    const mateCastAt = new Map<string, number>();
    requestTemplate(characterRef.current);
    const bossPos = new THREE.Vector3(0, 0, -5.0);
    const bossVel = new THREE.Vector3(0, 0, 0);
    const bossTarget = new THREE.Vector3(0, 0, -5.0);
    let bossNextMoveAt = 1.2;
    let bossWalkPhase = 0;
    let bossRunBlend = 0;
    let bossFlightBlend = 0;
    let bossNextBlinkAt = 5.4;
    let bossBlinkPhase = 0;
    let bossBlinkJumped = false;
    const bossBlinkDest = new THREE.Vector3(0, 0, -5.0);
    let bossBlinkBannerSec = 0;
    let flightTrailAccum = 0;
    let prevIntroTriggerId = -1;
    let introTearVfxFired = false;
    let introCheerVfxFired = false;
    let prevAttackTriggerId = -1;
    // ---- 首領閃避：0.26 秒側閃 + 傾身 + 像素殘影 ----
    const BOSS_DODGE_DUR = 0.26;
    let prevDodgeTriggerId = engine.getVisualState().bossDodgeTriggerId;
    let bossDodgeT = 0;
    let bossDodgeLean = 0;
    const bossDodgeFrom = new THREE.Vector3();
    const bossDodgeTo = new THREE.Vector3();
    let prevAwardVisible = false;

    const mountCustomBoss = (stageIdx: number) => {
      if (customBossLoading || customBossRig || customBossFailed) return;
      customBossLoading = true;
      buildCustomGlbBossRig(stageIdx)
        .then((rig) => {
          customBossLoading = false;
          if (disposed) return;
          if (bossRig) {
            scene.remove(bossRig.root);
            bossRig = null;
          }
          customBossRig = rig;
          customBossRig.root.position.copy(bossPos);
          scene.add(customBossRig.root);
          prewarmShaders();
        })
        .catch((err) => {
          customBossLoading = false;
          customBossFailed = true;
          console.warn('[Arena3D] Failed to load custom boss.glb, falling back to procedural boss:', err);
          if (!disposed && !bossRig) {
            bossRig = buildBossRig3D(Math.max(0, currentBossStage), glowTex);
            bossRig.root.position.copy(bossPos);
            scene.add(bossRig.root);
          }
        });
    };

    const ensureBossRig = (stageIdx: number) => {
      if (stageIdx === currentBossStage && (customBossRig || bossRig || customBossLoading)) return;
      bossPos.set(0, 0, -5.0);
      bossVel.set(0, 0, 0);
      bossTarget.set(0, 0, -5.0);
      bossRunBlend = 0;
      currentBossStage = stageIdx;
      const b = BOSSES[stageIdx] || BOSSES[0];
      bossLight.color.set(b.color);

      if (customBossRig) {
        customBossRig.root.position.copy(bossPos);
        customBossRig.telegraphMat.color.set(b.color);
        return;
      }
      if (!customBossFailed) {
        mountCustomBoss(stageIdx);
        return;
      }
      if (bossRig) scene.remove(bossRig.root);
      bossRig = buildBossRig3D(stageIdx, glowTex);
      bossRig.root.position.copy(bossPos);
      scene.add(bossRig.root);
    };

    // ---- Smooth Glossy 3D Seal-Break Orbs above Boss ----
    const orbGroup = new THREE.Group();
    scene.add(orbGroup);
    const orbMeshes: THREE.Mesh[] = [];
    const orbMats: THREE.MeshPhysicalMaterial[] = [];
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 1.0,
        roughness: 0.12,
        clearcoat: 1.0,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 20), mat);
      mesh.visible = false;
      orbGroup.add(mesh);
      orbMeshes.push(mesh);
      orbMats.push(mat);
    }

    // ---- 投射物 + 特效包裝（舊呼叫點沿用，實作改走 GPU 粒子系統） ----
    const activeProjectiles = new Map<number, ProjectileEntry>();
    const projGeos: ProjectileGeoCache = {
      sphere: new THREE.SphereGeometry(1, 24, 18),
      torus: new THREE.TorusGeometry(1, 0.05, 10, 56),
      octa: new THREE.OctahedronGeometry(1, 0),
      spikeRing: new THREE.TorusGeometry(1, 0.11, 4, 9),
    };
    const projLights = [new THREE.PointLight(0xffffff, 0, 9, 1.6), new THREE.PointLight(0xffffff, 0, 9, 1.6)];
    projLights.forEach((l) => scene.add(l));
    const tmpColor = new THREE.Color();
    const tmpVec = new THREE.Vector3();
    const tmpVec2 = new THREE.Vector3();

    const spawnBurst3D = (origin: THREE.Vector3, colorHex: string, count = 24, speed = 5.8) => {
      tmpColor.set(colorHex);
      vfx.burst(origin, tmpColor.clone(), {
        count,
        speed: [speed * 0.45, speed * 1.25],
        life: [0.35, 0.75],
        size: [0.04, 0.08],
        drag: 2.6,
        gravity: 2.5,
        stretch: 0.045,
        colorEnd: new THREE.Color(colorHex).multiplyScalar(0.4),
        intensity: 2.4,
      });
    };

    const spawnShockwave3D = (origin: THREE.Vector3, colorHex: string, maxScale = 4.6) => {
      vfx.ring(origin.x, origin.y, origin.z, {
        mode: 'billboard',
        color: new THREE.Color(colorHex),
        r0: 0.3,
        r1: maxScale * 0.75,
        life: 0.52,
        thickness: 0.14,
        intensity: 2,
      });
    };

    let prevQueueLen = 0;
    let prevPhase = engine.getSnapshot().phase;
    let prevUltBeamActive = false;

    let prevBossFlash = 0;
    // 自動畫質：每 2 秒看一次實際 FPS，掉幀就降低內部解析度，順了再調回來
    let perfWindowAt = performance.now();
    let perfFrames = 0;
    let slowStreak = 0;
    let fastStreak = 0;

    // ---- Resize Observer ----
    const resize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width));
      const h = Math.max(240, Math.floor(rect.height));
      const ps = Math.max(1, pixelSizeFor(h) + psBoostRef.current);
      renderer.setPixelRatio(1 / ps);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      composer.setPixelRatio(1 / ps);
      composer.setSize(w, h);
      const bufW = Math.floor(w / ps);
      const bufH = Math.floor(h / ps);
      retroPass.uniforms.uResolution.value.set(bufW, bufH);
      vfx.setPixelHeight(bufH);
      motes.material.uniforms.uPixelRatio.value = 1 / ps;
      hudCanvas.width = Math.floor(w * dpr);
      hudCanvas.height = Math.floor(h * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const onPointerMove = (e: PointerEvent) => {
      // Subtle 3D camera parallax only — combat aiming is strictly driven by Webcam Hands!
      const rect = container.getBoundingClientRect();
      const nx = Math.max(0.03, Math.min(0.97, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0.05, Math.min(0.92, (e.clientY - rect.top) / Math.max(1, rect.height)));
      mouseRef.current.x = (nx - 0.5) * 2;
      mouseRef.current.y = (ny - 0.5) * 2;
    };
    container.addEventListener('pointermove', onPointerMove);

    const aimSmooth = { x: 0.5, y: 0.44 };

    const projVec = new THREE.Vector3();
    const projectToHud = (worldPt: THREE.Vector3, w: number, h: number) => {
      projVec.copy(worldPt).project(camera);
      return {
        x: (projVec.x * 0.5 + 0.5) * w,
        y: (-projVec.y * 0.5 + 0.5) * h,
        visible: projVec.z < 1,
      };
    };

    // ---- Main 60fps Render Loop ----
    let rafId = 0;
    let lastNow = performance.now();
    const hudCtx = hudCanvas.getContext('2d')!;

    const animate = (now: number) => {
      if (!activeRef.current) {
        // 不在畫面上：不渲染、不推進戰鬥，只等待重新啟用
        lastNow = now;
        rafId = requestAnimationFrame(animate);
        return;
      }
      const dt = Math.min(0.06, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      engine.tick(dt);

      const snap = engine.peekSnapshot();
      const vis = engine.getVisualState();
      const boss = BOSSES[snap.bossIndex] || BOSSES[0];
      const handData = handRef.current;
      const mates = teammatesRef.current;
      const cp = Math.max(0, Math.min(1, castProgressRef.current));
      const isThird = cameraModeRef.current === 'third';
      const calm = reduceMotionRef.current;
      vfx.quality = calm ? 0.45 : 1;
      bloomPass.strength = calm ? 0.2 : 0.3;

      ensureBossRig(snap.bossIndex);

      const isIntroActive = snap.phase === 'fighting' && vis.bossIntroSec > 0;
      const introElapsed = isIntroActive ? Math.max(0, vis.bossIntroDuration - vis.bossIntroSec) : 0;
      const introCamZoom = isIntroActive
        ? Math.sin(Math.min(1, introElapsed / Math.max(0.1, vis.bossIntroDuration)) * Math.PI) * 1.45
        : 0;

      // 1. Smooth 1st-Person <-> 3rd-Person Camera Interpolation + Shake + Charge Focus + Boss Intro Zoom
      // 獲勝轉場：全黑時把首領移到中央擺跪姿，鏡頭直接切特寫
      const postWin = snap.phase === 'stage_clear' || snap.phase === 'victory';
      const wantCloseup = cineShotHolder.current?.current === 'closeup';
      if (!postWin) bossKneeling = false;
      if (postWin && wantCloseup && !bossKneeling) {
        bossKneeling = true;
        snapCineCamera = true;
        cineSince = vis.time;
        bossPos.set(0, 0, -5);
        bossVel.set(0, 0, 0);
        bossTarget.set(0, 0, -5);
        bossBlinkPhase = 0;
        bossDodgeT = 0;
      }
      const cineActive = bossKneeling && wantCloseup;
      const cineHeadY = customBossRig ? customBossRig.headY : bossRig ? bossRig.headLocalY : 4.75;

      // 1. Smooth 1st-Person <-> 3rd-Person Camera Interpolation + Shake + Charge Focus + Boss Intro Zoom
      const targetFov = cineActive
        ? 36
        : vis.ultBeam > 0.05
          ? 66
          : (isThird ? 52 : 58) - cp * 4.5 - introCamZoom * 2.2;
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * (cineActive ? 3 : 7));

      const idleOrbit = snap.phase === 'ready' || snap.phase === 'victory' ? Math.sin(vis.time * 0.45) * 1.45 : 0;
      const shakeMag = vis.shake * (calm ? 0.08 : 0.36);
      const sx = shakeMag > 0.005 ? (Math.random() - 0.5) * shakeMag : 0;
      const sy = shakeMag > 0.005 ? (Math.random() - 0.5) * shakeMag : 0;

      let desiredCamX = (isThird ? 0 : 0) + mouseRef.current.x * (isThird ? 1.1 : 0.45) + idleOrbit + sx;
      let desiredCamY = (isThird ? 4.35 : 2.38) - mouseRef.current.y * 0.35 + Math.sin(vis.time * 1.2) * 0.06 - introCamZoom * 0.25 + sy;
      let desiredCamZ = (isThird ? 11.4 : 6.75) + (vis.ultBeam > 0.05 ? 0.55 * vis.ultBeam : 0) - introCamZoom;
      let lookX = 0;
      let lookY = (isThird ? 2.35 : 2.45) + bossPos.y * 0.42;
      let lookZ = -4.5;
      if (snap.playerDown && snap.phase === 'fighting') {
        // 觀戰：鏡頭拉遠拉高，緩緩左右巡視還在奮戰的隊友
        desiredCamX += Math.sin(vis.time * 0.32) * 3.4;
        desiredCamY += 1.1;
        desiredCamZ += 2.2;
      }
      if (cineActive) {
        // 稍微從左前方、略高的角度拍跪著的首領，緩慢推近
        const push = Math.min(1.4, (vis.time - cineSince) * 0.1);
        desiredCamX = bossPos.x - 1.9 + Math.sin(vis.time * 0.25) * 0.15;
        desiredCamY = cineHeadY * 0.52;
        desiredCamZ = bossPos.z + 6.4 - push;
        lookX = bossPos.x;
        lookY = cineHeadY * 0.4;
        lookZ = bossPos.z;
      }

      const camLerp = Math.min(1, dt * (cineActive ? 2.2 : 7));
      if (snapCineCamera) {
        snapCineCamera = false;
        camera.position.set(desiredCamX, desiredCamY, desiredCamZ);
        camLookTarget.set(lookX, lookY, lookZ);
        camera.fov = targetFov;
      } else {
        camera.position.x += (desiredCamX - camera.position.x) * camLerp;
        camera.position.y += (desiredCamY - camera.position.y) * camLerp;
        camera.position.z += (desiredCamZ - camera.position.z) * camLerp;
        camLookTarget.x += (lookX - camLookTarget.x) * camLerp;
        camLookTarget.y += (lookY - camLookTarget.y) * camLerp;
        camLookTarget.z += (lookZ - camLookTarget.z) * camLerp;
      }
      camera.updateProjectionMatrix();
      camera.lookAt(camLookTarget);

      // 2. Environment Animation
      runeFloor.rotation.z = vis.time * 0.075;
      skyDome.rotation.y = vis.time * 0.008;
      archHalo.rotation.z = -vis.time * 0.22;
      skyHaloOuter.rotation.z = vis.time * 0.05;
      skyHaloInner.rotation.z = -vis.time * 0.08;
      for (const p of pillars) {
        p.position.y = p.userData.baseY + Math.sin(vis.time * 0.8 + p.userData.phase) * 0.28;
        if (p.userData.tip) p.userData.tip.rotation.y = vis.time * 1.5;
      }
      motes.material.uniforms.uTime.value = vis.time;

      // 法師站位：每 0.5 秒依 HUD 版面重算一次，平滑移動過去
      if (now >= nextAvatarSpotAt) {
        nextAvatarSpotAt = now + 500;
        computeAvatarSpot();
      }
      localMagePos.lerp(localMageTarget, Math.min(1, dt * 5));
      localMage.root.position.copy(localMagePos);

      // 3. Local Player 4-Limbed Humanoid 3D Mage (3rd-Person) — clean unobstructed silhouette
      const castKick = Math.max(cp * 0.75, Math.max(0, 1 - (vis.time - vis.lastCastAt) * 3.5));
      localMage.root.visible = isThird;
      if (isThird) {
        const breathe = Math.sin(vis.time * 2.3);
        localMage.body.position.y = breathe * 0.035;
        localMage.halo.rotation.z = vis.time * 0.9;
        localMage.leftArm.upper.rotation.x = -0.45 - castKick * 0.75;
        localMage.rightArm.upper.rotation.x = -0.45 - castKick * 0.75;
        localMage.leftArm.lower.rotation.x = -0.65 + castKick * 0.45;
        localMage.rightArm.lower.rotation.x = -0.65 + castKick * 0.45;
        // Subtle heroic stance shift on legs
        localMage.leftLeg.upper.rotation.x = -0.08 + breathe * 0.025;
        localMage.rightLeg.upper.rotation.x = 0.08 - breathe * 0.025;
        const showGuardRing = snap.guarding || snap.playerReflect || vis.parryFlash > 0.05;
        localMage.shieldDome.visible = showGuardRing;
        if (showGuardRing) {
          localMage.shieldDome.rotation.z = vis.time * 2.2;
          localMage.shieldMat.color.set(
            vis.parryFlash > 0.05 || snap.playerReflect ? 0x3fc07a : 0xf5c451
          );
          localMage.shieldMat.opacity = 0.72;
        }
      }

      // 玩家角色：施法時頭轉、奧義完整頭轉、非戰鬥時循環頭轉
      localAvatar = syncAvatar(localMage, localAvatar, characterRef.current);
      if (prewarmQueued) {
        prewarmQueued = false;
        prewarmShaders();
      }
      const avatarMode: AvatarMode = snap.phase === 'fighting' ? 'battle' : snap.phase === 'defeat' ? 'defeat' : 'showcase';
      if (vis.lastCastAt !== prevAvatarCastAt) {
        prevAvatarCastAt = vis.lastCastAt;
        if (snap.phase === 'fighting') localAvatar?.burstDance(vis.ultBeam > 0.5 ? 'ult' : 'cast');
      }
      // 半側身：一半面向首領、一半朝向鏡頭，看得到照片側臉（root 正面是 -Z）
      tmpVec.set(bossPos.x - localMagePos.x, 0, bossPos.z - localMagePos.z).normalize().multiplyScalar(0.55);
      tmpVec2.set(camera.position.x - localMagePos.x, 0, camera.position.z - localMagePos.z).normalize().multiplyScalar(0.45);
      tmpVec.add(tmpVec2);
      const faceYaw = Math.atan2(-tmpVec.x, -tmpVec.z);
      let faceDiff = faceYaw - localMage.root.rotation.y;
      while (faceDiff > Math.PI) faceDiff -= Math.PI * 2;
      while (faceDiff < -Math.PI) faceDiff += Math.PI * 2;
      localMage.root.rotation.y += faceDiff * Math.min(1, dt * 6);
      if (localAvatar && isThird) {
        localAvatar.update(dt, {
          time: vis.time,
          mode: snap.playerDown ? 'defeat' : avatarMode,
          castKick: cp,
          guarding: snap.guarding || snap.playerReflect || vis.parryFlash > 0.05,
          hit: vis.playerFlash,
        });
      }

      // Position live 3D Hands cleanly for both 1st and 3rd person!
      const targetHandY = isThird ? 1.85 : 1.72;
      const targetHandZ = isThird ? 3.85 : 4.55;
      handsAnchor.position.y += (targetHandY - handsAnchor.position.y) * Math.min(1, dt * 8);
      handsAnchor.position.z += (targetHandZ - handsAnchor.position.z) * Math.min(1, dt * 8);

      const activeHandSeal = handData.detectedSeal || snap.sealQueue[snap.sealQueue.length - 1] || vis.lastCastSeal;
      if (handData.active && handData.landmarks.length > 0) {
        // Real-time 21-point MediaPipe 3D hands directly in game space!
        update3DHandFromLandmarks(handRigA, handData.landmarks[0], activeHandSeal, vis.time, isThird ? 2.4 : 2.9, isThird ? 1.7 : 1.95);
        if (handData.landmarks.length >= 2) {
          update3DHandFromLandmarks(handRigB, handData.landmarks[1], activeHandSeal, vis.time, isThird ? 2.4 : 2.9, isThird ? 1.7 : 1.95);
        } else {
          handRigB.root.visible = false;
        }
      } else {
        // Stylized 3D spirit hands showing the active seal gesture even in keyboard mode!
        update3DHandPresetPose(handRigA, activeHandSeal, -1, vis.time, castKick);
        update3DHandPresetPose(handRigB, activeHandSeal, 1, vis.time, castKick);
      }

      // Casting Ring & Orbiting Seal Crystals (accelerate & converge during 1s Release Charge!)
      castRingOuter.rotation.z += dt * (snap.sealQueue.length > 0 ? 1.8 + cp * 8.5 : 0.55);
      castRingInner.rotation.z -= dt * (1.2 + cp * 6.5);
      const ringColor = snap.ultGauge >= 100 && cp > 0.05 && snap.sealQueue.length === 0 ? ELEMENT_HEX.arcane : activeHandSeal ? ELEMENT_HEX[activeHandSeal] : ELEMENT_HEX.arcane;
      castRingMat.color.set(ringColor);
      castLight.color.set(ringColor);
      castLight.intensity = 2.2 + snap.sealQueue.length * 1.6 + cp * 7.5 + vis.ultBeam * 8;

      for (let i = 0; i < 3; i++) {
        const sId = snap.sealQueue[i];
        const mesh = sealSlotMeshes[i];
        if (sId) {
          const def = SEALS[sId];
          mesh.visible = true;
          const ang = vis.time * (2.2 + cp * 5.0) + (i * Math.PI * 2) / Math.max(1, snap.sealQueue.length);
          const orbitShrink = 1 - cp * 0.62;
          mesh.position.set(
            Math.cos(ang) * 1.12 * orbitShrink,
            Math.sin(ang) * 0.82 * orbitShrink,
            0.12 - cp * 0.32
          );
          mesh.scale.setScalar(1 + cp * 0.45);
          mesh.rotation.x = vis.time * (2.4 + cp * 5);
          mesh.rotation.y = vis.time * (1.9 + cp * 5);
          sealSlotMats[i].color.set(def.color);
          sealSlotMats[i].emissive.set(ELEMENT_HEX[sId]);
          sealSlotMats[i].emissiveIntensity = 2.2 + cp * 2;
        } else {
          mesh.visible = false;
        }
      }

      // 結印寫入瞬間：在新法印珠位置爆出元素火花
      if (snap.sealQueue.length > prevQueueLen && snap.phase === 'fighting') {
        const newIdx = snap.sealQueue.length - 1;
        const sId = snap.sealQueue[newIdx];
        const orb = sealSlotMeshes[newIdx];
        if (sId && orb) {
          tmpVec.copy(handsAnchor.position).add(orb.position);
          vfx.sealLock(tmpVec, sId);
        }
      }
      prevQueueLen = snap.sealQueue.length;

      // 雙手划開蓄力：粒子螺旋匯聚到雙手中心
      if (cp > 0.03 && snap.phase === 'fighting') {
        const chargeEl: VfxElement =
          snap.ultGauge >= 100 ? 'arcane' : ((snap.sealQueue[snap.sealQueue.length - 1] as SealId | undefined) ?? 'arcane');
        vfx.chargeSwirl(handsAnchor.position, chargeEl, cp, dt, isThird ? 1.5 : 1.05);
      }

      // 1st-Person Guard Ring (ONLY while actively guarding or parrying!)
      const showFpShield = !isThird && (snap.guarding || snap.playerReflect || vis.parryFlash > 0.05);
      fpShieldMesh.visible = showFpShield;
      if (showFpShield) {
        fpShieldMesh.rotation.z = vis.time * 2.4;
        fpShieldMesh.scale.setScalar(1 + vis.parryFlash * 0.25);
        fpShieldMat.color.set(vis.parryFlash > 0.05 || snap.playerReflect ? 0x3fc07a : 0xf5c451);
        fpShieldMat.opacity = 0.7;
      }

      // 4. Sync Multiplayer Co-Op Teammate 3D Mages
      const presentIds = new Set<string>();
      const teammateScreenLabels: Array<{ x: number; y: number; mate: RoomPlayer }> = [];
      const wCss = container.clientWidth || 640;
      const hCss = container.clientHeight || 360;

      slotOwner.clear();
      mates.forEach((mate, idx) => {
        presentIds.add(mate.id);
        slotOwner.set(mate.slot, mate.id);
        let entry = teammateRigs.get(mate.id);
        if (!entry) {
          const rig = buildMageRig(mate.color);
          const spot = TEAMMATE_SPOTS[idx % TEAMMATE_SPOTS.length];
          const wp = new THREE.Vector3(spot[0], 0, spot[1]);
          rig.root.position.copy(wp);
          rig.root.lookAt(bossPos.x, 0, bossPos.z);
          // buildMageRig faces -Z, so rotate Y by PI after lookAt (which aims +Z)
          rig.root.rotateY(Math.PI);
          scene.add(rig.root);
          entry = { rig, spotIdx: idx, worldPos: wp };
          teammateRigs.set(mate.id, entry);
        }

        const r = entry.rig;
        // 隊友站位跟著本機法師的版面位置走：第一位在右側對稱、稍微後退（避開右下角鏡頭畫面），其餘再往後排
        const off = MATE_OFFSETS[idx];
        if (off) {
          mateTarget.set(localMageTarget.x * off[0], 0, localMageTarget.z + off[1]);
          entry.worldPos.lerp(mateTarget, Math.min(1, dt * 4));
          r.root.position.copy(entry.worldPos);
          r.root.lookAt(bossPos.x, 0, bossPos.z);
          r.root.rotateY(Math.PI);
        }
        const mateAvatar = syncAvatar(r, teammateAvatars.get(mate.id) ?? null, isCharacterId(mate.avatar) ? mate.avatar : 'headspin');
        if (mateAvatar) teammateAvatars.set(mate.id, mateAvatar);
        const kickAge = vis.time - (mateCastAt.get(mate.id) ?? -9);
        mateAvatar?.update(dt, {
          time: vis.time + idx * 0.7,
          mode: mate.down ? 'defeat' : avatarMode,
          castKick: kickAge < 0.55 ? 1 - kickAge / 0.55 : 0,
          guarding: mate.guarding,
          hit: 0,
        });
        r.body.position.y = Math.sin(vis.time * 2.2 + idx * 1.3) * 0.06;
        r.halo.rotation.z = vis.time * 0.9;
        r.shieldDome.visible = mate.guarding;
        if (r.shieldDome.visible) {
          r.shieldDome.rotation.z = vis.time * 2.0;
          r.shieldMat.color.set(0xf5c451);
        }

        for (let s = 0; s < 3; s++) {
          const sId = mate.sealQueue[s];
          const orb = r.sealOrbs[s];
          if (sId) {
            orb.visible = true;
            const ang = vis.time * 2.5 + (s * Math.PI * 2) / mate.sealQueue.length;
            orb.position.set(Math.cos(ang) * 0.72, 1.55 + Math.sin(ang) * 0.22, Math.sin(ang) * 0.72);
            r.sealOrbMats[s].color.set(SEALS[sId].color);
            r.sealOrbMats[s].emissive.set(SEALS[sId].color);
          } else {
            orb.visible = false;
          }
        }

        const labelPt = projectToHud(
          new THREE.Vector3(entry.worldPos.x, 2.55, entry.worldPos.z),
          wCss,
          hCss
        );
        if (labelPt.visible) {
          teammateScreenLabels.push({ x: labelPt.x, y: labelPt.y, mate });
        }
      });

      for (const [id, entry] of teammateRigs.entries()) {
        if (!presentIds.has(id)) {
          scene.remove(entry.rig.root);
          teammateAvatars.get(id)?.dispose();
          teammateAvatars.delete(id);
          teammateRigs.delete(id);
        }
      }

      // 5. Dynamic Boss X/Z Arena Locomotion + Award Celebration Intro/Attack Animation!
      const activeBossRoot = customBossRig ? customBossRig.root : bossRig ? bossRig.root : null;
      const bossCoreY = customBossRig ? customBossRig.coreY : bossRig ? bossRig.eyeLocalY : 2.6;
      const bossHeadY = customBossRig ? customBossRig.headY : bossRig ? bossRig.headLocalY : 4.75;

      const isStaggered = snap.bossStaggerSec > 0;
      const isAttackBurst = snap.phase === 'fighting' && !isStaggered && !isIntroActive && vis.bossAttackAnimSec > 0;
      const isDashing =
        snap.phase === 'fighting' && !isStaggered && !isIntroActive && snap.intent.kind === 'dash' && snap.intent.remainingSec < 1.1;
      const attackElapsed = isAttackBurst ? Math.max(0, vis.bossAttackAnimDuration - vis.bossAttackAnimSec) : 0;
      const isAttackWindup =
        snap.phase === 'fighting' &&
        !isStaggered &&
        !isIntroActive &&
        !isAttackBurst &&
        snap.intent.kind !== 'seal_break' &&
        snap.intent.kind !== 'dash' &&
        snap.intent.remainingSec <= 1.75;
      const isAwardMotion = isIntroActive || isAttackWindup || isAttackBurst;

      if (activeBossRoot) {
        const intentRatio = 1 - Math.max(0, Math.min(1, snap.intent.remainingSec / Math.max(0.1, snap.intent.durationSec)));

        // Reset Boss center stage cleanly on new Boss Entrance
        if (isIntroActive && vis.bossIntroTriggerId !== prevIntroTriggerId) {
          prevIntroTriggerId = vis.bossIntroTriggerId;
          introTearVfxFired = false;
          introCheerVfxFired = false;
          bossPos.set(0, 0, -4.6);
          bossVel.set(0, 0, 0);
          bossTarget.set(0, 0, -4.6);
          bossRunBlend = 0;
          bossFlightBlend = 0;
          bossBlinkPhase = 0;
          bossBlinkBannerSec = 0;
          bossNextBlinkAt = vis.time + 5.6;
          activeBossRoot.scale.set(1, 1, 1);
          vfx.ring(0, 0.07, -4.6, { mode: 'ground', color: new THREE.Color('#ffd27a'), r0: 0.5, r1: 6.2, life: 1.0, thickness: 0.1, intensity: 2.2 });
          vfx.ring(0, 0.07, -4.6, { mode: 'ground', color: new THREE.Color(boss.accent), r0: 0.3, r1: 4.2, life: 0.9, thickness: 0.16, delay: 0.12, intensity: 2 });
          spawnBurst3D(new THREE.Vector3(0, bossCoreY, -4.6), boss.accent, 24, 5.0);
        }

        bossBlinkBannerSec = Math.max(0, bossBlinkBannerSec - dt);

        // Cancel blink cleanly if staggered or leaving fight
        if ((isStaggered || snap.phase !== 'fighting') && bossBlinkPhase > 0) {
          bossBlinkPhase = 0;
          activeBossRoot.scale.set(1, 1, 1);
        }

        // Trigger Boss Spatial Teleport / Blink (faster when Enraged!)
        if (
          snap.phase === 'fighting' &&
          !isStaggered &&
          !isAwardMotion &&
          bossBlinkPhase <= 0 &&
          bossDodgeT <= 0 &&
          vis.time >= bossNextBlinkAt
        ) {
          bossNextBlinkAt = vis.time + (snap.bossEnraged ? 2.8 + Math.random() * 1.7 : 4.4 + Math.random() * 2.5);
          bossBlinkPhase = 0.001;
          bossBlinkJumped = false;
          const oppSign = bossPos.x >= 0 ? -1 : 1;
          const destX = oppSign * (2.2 + Math.random() * 2.5);
          const destZ = -6.5 + Math.random() * 3.8;
          const destY = Math.random() < 0.62 ? 1.7 + Math.random() * 1.55 : 0;
          bossBlinkDest.set(destX, destY, destZ);
          const departPt = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY, bossPos.z);
          vfx.blinkOut(departPt, bossHeadY);
          spellSynth.playBossBlink();
        }

        // Execute 0.38s Teleport Warp (0..0.16s vanish stretch -> instant jump -> 0.16..0.38s materialize!)
        let blinkEmissive = 0;
        if (bossBlinkPhase > 0) {
          bossBlinkPhase += dt;
          if (bossBlinkPhase < 0.16) {
            const f = bossBlinkPhase / 0.16;
            activeBossRoot.scale.set(Math.max(0.08, 1 - f * 0.9), 1 + f * 0.72, Math.max(0.08, 1 - f * 0.9));
            blinkEmissive = 0.55 + f * 0.65;
          } else {
            if (!bossBlinkJumped) {
              bossBlinkJumped = true;
              bossPos.copy(bossBlinkDest);
              bossTarget.copy(bossBlinkDest);
              bossVel.set(0, 0, 0);
              bossNextMoveAt = vis.time + 1.5 + Math.random() * 1.0;
              bossBlinkBannerSec = 0.95;
              const arriveYaw = Math.atan2(0 - bossPos.x, 5.4 - bossPos.z) + (customBossRig ? customBossRig.facingOffsetY : 0);
              activeBossRoot.rotation.y = arriveYaw;
              const arrivePt = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY, bossPos.z);
              vfx.blinkIn(arrivePt, bossPos.y);
            }
            const f = Math.min(1, (bossBlinkPhase - 0.16) / 0.22);
            const ease = 1 - Math.pow(1 - f, 3);
            activeBossRoot.scale.set(0.1 + ease * 0.9, 1.65 - ease * 0.65, 0.1 + ease * 0.9);
            blinkEmissive = (1 - ease) * 0.9;
            if (bossBlinkPhase >= 0.38) {
              bossBlinkPhase = 0;
              activeBossRoot.scale.set(1, 1, 1);
            }
          }
        } else {
          activeBossRoot.scale.set(1, 1, 1);
        }

        // Pick a fresh 3D arena waypoint (Ground Run OR Mid-Air Flight!) every 2.0-3.3s
        if (isIntroActive) {
          bossTarget.set(0, 0, -4.6);
        } else if (isStaggered) {
          bossTarget.set(bossPos.x, 0, bossPos.z);
        } else if (isDashing) {
          // 衝刺：最後 1.1 秒直直衝向玩家
          bossTarget.set(localMagePos.x * 0.45, 0, Math.min(1.2, localMagePos.z - 2.6));
          if (Math.floor(vis.time * 20) % 2 === 0) vfx.afterimage(bossPos, bossHeadY, tmpColor.set(boss.accent));
        } else if (isAttackWindup || isAttackBurst) {
          bossTarget.copy(bossPos);
        } else if (snap.phase === 'fighting' && bossBlinkPhase <= 0) {
          if (vis.time >= bossNextMoveAt) {
            bossNextMoveAt = vis.time + 2.0 + Math.random() * 1.3;
            const sideSign = bossPos.x >= 0 ? -1 : 1;
            const nextX = sideSign * (1.8 + Math.random() * 2.8);
            const nextZ = -6.5 + Math.random() * 3.8;
            // ~58% chance to soar into aerial flight (Y = 1.65..3.25), otherwise land/sprint on deck
            const wantFly = Math.random() < 0.58;
            const nextY = wantFly ? 1.65 + Math.random() * 1.6 : 0;
            bossTarget.set(nextX, nextY, nextZ);
          }
        } else if (snap.phase !== 'fighting') {
          bossTarget.set(0, 0, -5.0);
        }

        // Smooth 3D acceleration & deceleration (X/Z run/swoop + Y lift/dive!)
        const dx = bossTarget.x - bossPos.x;
        const dy = bossTarget.y - bossPos.y;
        const dz = bossTarget.z - bossPos.z;
        const distXZ = Math.hypot(dx, dz);
        const maxSpeed =
          (snap.bossIndex === 1 ? 5.2 : snap.bossIndex === 2 ? 4.8 : 4.3) * (snap.bossEnraged ? 1.2 : 1.0) * (isDashing ? 2.4 : 1);

        let desiredVx = 0;
        let desiredVy = 0;
        let desiredVz = 0;
        if (bossBlinkPhase <= 0) {
          if (!isStaggered && !isAwardMotion && distXZ > 0.16) {
            const decel = Math.min(1, distXZ / 1.4);
            const spd = (bossPos.y > 0.35 ? maxSpeed * 1.18 : maxSpeed) * decel;
            desiredVx = (dx / distXZ) * spd;
            desiredVz = (dz / distXZ) * spd;
          }
          if (Math.abs(dy) > 0.04) {
            desiredVy = Math.max(-5.2, Math.min(4.6, dy * (isStaggered ? 4.5 : 2.8)));
          }
        }

        const accelLerp = Math.min(1, dt * (isAwardMotion ? 12 : 6.5));
        bossVel.x += (desiredVx - bossVel.x) * accelLerp;
        bossVel.y += (desiredVy - bossVel.y) * Math.min(1, dt * 6.0);
        bossVel.z += (desiredVz - bossVel.z) * accelLerp;

        bossPos.x += bossVel.x * dt;
        bossPos.y = Math.max(0, bossPos.y + bossVel.y * dt);
        bossPos.z += bossVel.z * dt;

        // 閃避觸發：沿 X 側向衝刺（會避開場地邊界）
        if (vis.bossDodgeTriggerId !== prevDodgeTriggerId) {
          prevDodgeTriggerId = vis.bossDodgeTriggerId;
          if (snap.phase === 'fighting' && bossBlinkPhase <= 0) {
            let dir = vis.bossDodgeDir >= 0 ? 1 : -1;
            if (Math.abs(bossPos.x + dir * 2.4) > 5.2) dir = -dir;
            bossDodgeFrom.copy(bossPos);
            bossDodgeTo.set(
              Math.max(-5.2, Math.min(5.2, bossPos.x + dir * 2.4)),
              bossPos.y,
              Math.max(-7, Math.min(-2.6, bossPos.z + (Math.random() - 0.5) * 0.8))
            );
            bossDodgeT = BOSS_DODGE_DUR;
            bossDodgeLean = dir;
            vfx.ring(bossPos.x, 0.07, bossPos.z, {
              mode: 'ground',
              color: new THREE.Color('#ffffff'),
              r0: 0.4,
              r1: 1.8,
              life: 0.35,
              thickness: 0.2,
              intensity: 1.2,
            });
          }
        }
        if (bossDodgeT > 0) {
          bossDodgeT = Math.max(0, bossDodgeT - dt);
          const f = 1 - bossDodgeT / BOSS_DODGE_DUR;
          const e = 1 - Math.pow(1 - f, 3);
          bossPos.lerpVectors(bossDodgeFrom, bossDodgeTo, e);
          bossVel.set(0, 0, 0);
          bossTarget.copy(bossDodgeTo);
          vfx.afterimage(bossPos, bossHeadY, tmpColor.set(boss.accent));
          if (bossDodgeT === 0) bossNextMoveAt = vis.time + 0.9;
        }
        const moveSpeed = Math.hypot(bossVel.x, bossVel.z);

        const targetFlightBlend = !isStaggered && !isIntroActive && bossPos.y > 0.2 ? Math.min(1, bossPos.y / 1.1) : 0;
        bossFlightBlend += (targetFlightBlend - bossFlightBlend) * Math.min(1, dt * 6.5);
        const fb = bossFlightBlend;

        // Subtle aerodynamic levitation spark trail under Boss feet while flying!
        if (fb > 0.25 && bossBlinkPhase <= 0 && snap.phase === 'fighting') {
          flightTrailAccum += dt;
          if (flightTrailAccum >= 0.14) {
            flightTrailAccum = 0;
            spawnBurst3D(
              new THREE.Vector3(bossPos.x + (Math.random() - 0.5) * 0.6, bossPos.y + 0.15, bossPos.z),
              fb > 0.7 ? '#7ec8ff' : boss.color,
              2,
              2.2
            );
          }
        }

        activeBossRoot.position.set(bossPos.x, bossPos.y, bossPos.z);
        // 側閃時整個身體往移動方向傾斜
        const dodgeLeanTarget = bossDodgeT > 0 ? -bossDodgeLean * 0.38 * Math.sin((1 - bossDodgeT / BOSS_DODGE_DUR) * Math.PI) : 0;
        activeBossRoot.rotation.z += (dodgeLeanTarget - activeBossRoot.rotation.z) * Math.min(1, dt * 30);

        // Smooth shortest-angle yaw: face Player directly during Intro/Attack/Hover, or velocity while sprinting
        const playerYaw = Math.atan2(0 - bossPos.x, 5.4 - bossPos.z);
        const moveYaw = moveSpeed > 0.65 && !isAwardMotion && fb < 0.45 ? Math.atan2(bossVel.x, bossVel.z) : playerYaw;
        const desiredYaw =
          (moveSpeed > 0.65 && !isAwardMotion && fb < 0.45 ? moveYaw : playerYaw) +
          (customBossRig ? customBossRig.facingOffsetY : 0);
        let yawDiff = desiredYaw - activeBossRoot.rotation.y;
        while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
        while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
        activeBossRoot.rotation.y += yawDiff * Math.min(1, dt * (isAwardMotion ? 14 : 7.5));
        bossLight.position.set(bossPos.x, bossPos.y + 3.6, bossPos.z + 2.2);
        // 跪地時打一盞溫暖的金色聚光
        bossLight.color.set(bossKneeling ? '#ffd9a0' : boss.color);
        bossLight.intensity = bossKneeling
          ? 14
          : isIntroActive
          ? 10.5 + (introElapsed >= 1.54 ? 4.5 : 0)
          : isAttackBurst
            ? 12.5
            : fb > 0.3
              ? 10.2
              : 8;

        // Compute synced 「再拔一獎」 timeline & trigger 3D VFX right on tear and cheer beats!
        let awardClipT = 0;
        if (isAwardMotion) {
          if (!prevAwardVisible && !isIntroActive) {
            spawnShockwave3D(new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY, bossPos.z + 0.35), '#ffd166', 3.4);
          }
          if (isIntroActive) {
            awardClipT = introElapsed;
            if (introElapsed >= 1.54 && !introTearVfxFired) {
              introTearVfxFired = true;
              const tearPt = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY + 0.25, bossPos.z + 0.65);
              vfx.confetti(tearPt, 80);
              spawnShockwave3D(tearPt, '#ff5d6c', 4.8);
              vfx.flash(tearPt.x, tearPt.y, tearPt.z + 1, new THREE.Color('#ffd27a'), 30, 0.5, 18);
            }
            if (introElapsed >= 1.88 && !introCheerVfxFired) {
              introCheerVfxFired = true;
              const cheerPt = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY + 0.85, bossPos.z + 0.35);
              vfx.confetti(cheerPt, 60);
              spawnBurst3D(cheerPt, '#ffd27a', 26, 6.2);
              spawnShockwave3D(cheerPt, '#ffd166', 5.6);
            }
          } else if (isAttackWindup) {
            const windupFrac = Math.max(0, Math.min(1, 1 - snap.intent.remainingSec / 1.75));
            awardClipT = 0.55 + windupFrac * 0.98;
          } else if (isAttackBurst) {
            awardClipT = Math.min(3.81, 1.54 + attackElapsed * 1.15);
            if (vis.bossAttackTriggerId !== prevAttackTriggerId) {
              prevAttackTriggerId = vis.bossAttackTriggerId;
              const tearPt = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY + 0.25, bossPos.z + 0.65);
              vfx.confetti(tearPt, vis.bossAttackHeavy ? 46 : 28);
              spawnBurst3D(tearPt, vis.bossAttackHeavy ? '#ff5d6c' : '#ffd166', vis.bossAttackHeavy ? 30 : 20, 6.5);
              spawnShockwave3D(tearPt, vis.bossAttackHeavy ? '#ff5d6c' : boss.accent, vis.bossAttackHeavy ? 5.2 : 3.8);
              if (vis.bossAttackHeavy) {
                vfx.ring(bossPos.x, 0.07, bossPos.z, { mode: 'ground', color: new THREE.Color('#ff4d5e'), r0: 0.6, r1: 7.5, life: 0.8, thickness: 0.12, intensity: 2.4 });
              }
            }
          }
        }
        prevAwardVisible = isAwardMotion;

        // Smooth runBlend (0 = athletic combat idle / flying, 1 = full ground sprint)
        const targetRunBlend = isStaggered || isAwardMotion || fb > 0.4 ? 0 : Math.min(1, moveSpeed / (maxSpeed * 0.72));
        bossRunBlend += (targetRunBlend - bossRunBlend) * Math.min(1, dt * 8);

        // Advance phase proportionally to actual speed (no foot skating!)
        bossWalkPhase += (1.2 + moveSpeed * 2.15) * dt;
        const rb = bossRunBlend;
        const windup = !isStaggered && (snap.intent.kind === 'heavy' || snap.intent.kind === 'attack') ? intentRatio : 0;

        if (customBossRig) {
          customBossRig.body.visible = true;
          if (isAwardMotion && customBossRig.awardAction) {
            // Play the v2 GLB's native 30-channel 「再拔一獎」 animation (with built-in intact->torn certificate!)
            customBossRig.body.position.y = 0;
            customBossRig.body.rotation.set(0, 0, 0);
            customBossRig.setAwardClipTime(awardClipT);
          } else if (customBossRig.hasHumanoidBones) {
            // Restore clean locomotion skeleton & hide certificate props during sprint / aerial flight / stagger
            customBossRig.resetToLocomotionPose();
            const b = customBossRig.bones;
            const rq = customBossRig.restQuats;
            const tmpEul = new THREE.Euler(0, 0, 0, 'XYZ');
            const tmpQ = new THREE.Quaternion();
            const setBoneDelta = (bone: THREE.Bone | null, rx: number, ry: number, rz: number) => {
              if (!bone) return;
              const base = rq.get(bone);
              if (!base) return;
              tmpEul.set(rx, ry, rz);
              tmpQ.setFromEuler(tmpEul);
              bone.quaternion.copy(base).multiply(tmpQ);
            };

            const ph = bossWalkPhase;
            const idleBreath = Math.sin(vis.time * 2.5);
            const flinch = vis.bossFlash > 0.06 ? vis.bossFlash : 0;

            if (bossKneeling) {
              // 單膝跪地（右膝著地、左腳踩地）＋右手按在胸口、低頭
              const kneelDrop = Math.max(0.3, (customBossRig.headY - 0.35) * 0.27);
              const sob = Math.sin(vis.time * 1.6);
              customBossRig.body.position.y = -kneelDrop + sob * 0.012;
              customBossRig.body.rotation.set(0, 0, 0);
              setBoneDelta(b.root, 0.06, 0, 0);
              setBoneDelta(b.spine, 0.2 + sob * 0.015, 0, 0);
              setBoneDelta(b.chest, 0.12, 0, 0);
              setBoneDelta(b.head, 0.42, 0.05, 0);
              setBoneDelta(b.thighL, -1.4, 0, 0.06);
              setBoneDelta(b.shinL, 1.45, 0, 0);
              setBoneDelta(b.thighR, 0.12, 0, -0.04);
              setBoneDelta(b.shinR, 1.55, 0, 0);
              setBoneDelta(b.upperArmR, -0.4, 0.15, 1.42);
              setBoneDelta(b.forearmR, 0, 1.95, 0);
              setBoneDelta(b.upperArmL, -0.75, 0, -1.15);
              setBoneDelta(b.forearmL, 0, -0.55, 0);
            } else if (isStaggered) {
              // Hunched guard-break stagger pose on clean T-pose skeleton
              customBossRig.body.position.y = -0.26;
              customBossRig.body.rotation.set(0, 0, 0);
              setBoneDelta(b.root, 0.1, 0, 0);
              setBoneDelta(b.spine, 0.16, 0, 0);
              setBoneDelta(b.chest, 0.16, 0, 0);
              setBoneDelta(b.head, 0.28, Math.sin(vis.time * 3.0) * 0.08, 0);
              setBoneDelta(b.thighL, -0.32, 0, 0);
              setBoneDelta(b.shinL, 0.52, 0, 0);
              setBoneDelta(b.thighR, 0.18, 0, 0);
              setBoneDelta(b.shinR, 0.38, 0, 0);
              setBoneDelta(b.upperArmL, -0.22, 0, -1.24);
              setBoneDelta(b.forearmL, 0, -0.45, 0);
              setBoneDelta(b.upperArmR, -0.22, 0, 1.24);
              setBoneDelta(b.forearmR, 0, 0.45, 0);
            } else {
              // 1. Athletic ground sprint bounce OR smooth anime aerial levitation bob & banking!
              const runBounce = (Math.abs(Math.cos(ph)) * 0.18 - 0.05) * rb * (1 - fb);
              const hoverBob = Math.sin(vis.time * 3.2) * 0.16 * fb;
              const flightBank = Math.max(-0.24, Math.min(0.24, -bossVel.x * 0.048 * fb));
              const flightTilt = Math.max(-0.12, Math.min(0.26, (moveSpeed * 0.048 + 0.08) * fb));
              const turnBank = Math.max(-0.14, Math.min(0.14, -yawDiff * 0.18 * rb)) * (1 - fb) + flightBank;
              customBossRig.body.position.y = runBounce + hoverBob + idleBreath * 0.025 * (1 - rb) * (1 - fb);
              customBossRig.body.rotation.set(flightTilt, 0, turnBank);

              // 2. Spine & Chest sprint lean, aerial hover arch, counter-twist & hit flinch
              const forwardLean = 0.18 * rb * (1 - fb) - 0.08 * fb - windup * 0.12 - flinch * 0.2;
              const torsoTwist = Math.sin(ph) * 0.18 * rb * (1 - fb) + Math.sin(vis.time * 1.4) * 0.04 * (1 - rb);
              setBoneDelta(b.root, 0.04 * rb * (1 - fb) + 0.06 * fb, -torsoTwist * 0.35, 0);
              setBoneDelta(b.spine, forwardLean * 0.55 + idleBreath * 0.02 * (1 - rb), torsoTwist * 0.55, 0);
              setBoneDelta(b.chest, forwardLean * 0.45, torsoTwist * 0.45, 0);

              // 3. Head smoothly tracks the Player
              let headTargetYaw = playerYaw - activeBossRoot.rotation.y - torsoTwist;
              while (headTargetYaw > Math.PI) headTargetYaw -= Math.PI * 2;
              while (headTargetYaw < -Math.PI) headTargetYaw += Math.PI * 2;
              headTargetYaw = Math.max(-0.62, Math.min(0.62, headTargetYaw));
              setBoneDelta(
                b.head,
                -forwardLean * 0.55 - flightTilt * 0.55 - flinch * 0.18 + idleBreath * 0.025,
                headTargetYaw,
                -turnBank * 0.4
              );

              // 4. Full athletic bipedal sprint stride blended into superhero aerial levitation leg pose!
              const groundLThigh = (-Math.sin(ph) * 0.62 - 0.08) * rb - 0.04 * (1 - rb);
              const groundRThigh = (Math.sin(ph) * 0.62 - 0.08) * rb + 0.04 * (1 - rb);
              const groundLKnee = Math.max(0.04, (0.38 + 0.44 * Math.cos(ph - 0.65)) * rb + 0.08 * (1 - rb));
              const groundRKnee = Math.max(0.04, (0.38 - 0.44 * Math.cos(ph - 0.65)) * rb + 0.08 * (1 - rb));

              const flyLThigh = -0.34 + Math.sin(vis.time * 3.0) * 0.06;
              const flyRThigh = 0.18 - Math.sin(vis.time * 3.0) * 0.05;
              const flyLKnee = 0.58 + Math.sin(vis.time * 3.0) * 0.06;
              const flyRKnee = 0.22;

              setBoneDelta(b.thighL, groundLThigh * (1 - fb) + flyLThigh * fb, 0, 0.04);
              setBoneDelta(b.shinL, groundLKnee * (1 - fb) + flyLKnee * fb, 0, 0);
              setBoneDelta(b.thighR, groundRThigh * (1 - fb) + flyRThigh * fb, 0, -0.04);
              setBoneDelta(b.shinR, groundRKnee * (1 - fb) + flyRKnee * fb, 0, 0);

              // 5. Full-range T-pose separated arms (rz = -/+1.32 lowers arms down, -rx swings forward, ry bends elbows!)
              const idleSwingL = -0.10 + Math.sin(vis.time * 2.4) * 0.06;
              const idleSwingR = -0.10 - Math.sin(vis.time * 2.4) * 0.06;
              const runSwingL = Math.sin(ph) * 0.58 - 0.06;
              const runSwingR = -Math.sin(ph) * 0.58 - 0.06;

              const armPitchL = (runSwingL * rb + idleSwingL * (1 - rb)) * (1 - fb) + (-0.24 + Math.sin(vis.time * 2.6) * 0.08) * fb;
              const armPitchR = (runSwingR * rb + idleSwingR * (1 - rb)) * (1 - fb) + (-0.24 - Math.sin(vis.time * 2.6) * 0.08) * fb;
              // Lower from T-pose to natural side (-1.32 / +1.32), spreading slightly wider when flying (-0.98 / +0.98)
              const armDrop = 1.32 * (1 - fb) + 0.96 * fb - windup * 0.15;
              const elbowFlex = (0.95 * rb + 0.28 * (1 - rb)) * (1 - fb) + 0.52 * fb;

              setBoneDelta(b.upperArmL, armPitchL + flinch * 0.22, 0, -armDrop);
              setBoneDelta(b.forearmL, 0, -elbowFlex, 0);

              setBoneDelta(b.upperArmR, armPitchR + flinch * 0.22, 0, armDrop);
              setBoneDelta(b.forearmR, 0, elbowFlex, 0);
            }
          } else {
            if (customBossRig.mixer) {
              const animSpeed = isStaggered ? 0.08 : 0.28 + rb * 2.1;
              customBossRig.mixer.update(dt * animSpeed);
            }
            if (isStaggered) {
              customBossRig.body.position.y = -0.34;
              customBossRig.body.rotation.set(0.24, 0, 0);
            } else {
              const idleBreath = Math.sin(vis.time * 2.2);
              const runBounce = Math.abs(Math.cos(bossWalkPhase)) * 0.14 * rb;
              const forwardLean = 0.14 * rb - windup * 0.1;
              const turnBank = Math.max(-0.16, Math.min(0.16, -yawDiff * 0.2 * rb));
              customBossRig.body.position.y = runBounce + idleBreath * 0.025 * (1 - rb);
              customBossRig.body.rotation.set(forwardLean, 0, turnBank);
            }
          }

          // Smooth PBR hit-flash, spatial blink glow & stagger tinting without overriding original Blender textures/colors
          for (let mi = 0; mi < customBossRig.materials.length; mi++) {
            const mat = customBossRig.materials[mi];
            const baseEm = customBossRig.baseEmissives[mi];
            if (blinkEmissive > 0.05) {
              mat.emissive.setHex(0x7ec8ff);
              mat.emissiveIntensity = blinkEmissive;
            } else if (vis.bossFlash > 0.08) {
              mat.emissive.setHex(0xffffff);
              mat.emissiveIntensity = 0.75 * vis.bossFlash;
            } else if (isStaggered) {
              mat.emissive.setHex(0x5b9bff);
              mat.emissiveIntensity = 0.35;
            } else {
              mat.emissive.copy(baseEm);
              mat.emissiveIntensity = baseEm.getHex() === 0 ? 0 : 1.0;
            }
          }

          customBossRig.shieldMesh.visible = snap.bossShield > 0 && !bossKneeling;
          if (snap.bossShield > 0) customBossRig.shieldMesh.rotation.y = -vis.time * 0.65;

          // Keep ground telegraph ring projected cleanly on the obsidian deck right under the flying Boss!
          customBossRig.telegraphRing.position.y = 0.06 - bossPos.y;
          customBossRig.telegraphRing.scale.setScalar(0.8 + intentRatio * 0.45 + fb * 0.18);
          customBossRig.telegraphMat.color.set(
            isStaggered
              ? 0x5b9bff
              : snap.intent.kind === 'heavy'
                ? 0xec5f74
                : snap.intent.kind === 'seal_break'
                  ? 0xf5c451
                  : boss.color
          );
          customBossRig.telegraphMat.opacity = bossKneeling ? 0 : 0.28 + intentRatio * 0.55;
        } else if (bossRig) {
          bossRig.body.visible = true;
          if (isStaggered) {
            bossRig.body.position.y = -0.36;
            bossRig.body.rotation.set(0.24, 0, 0);
            bossRig.head.rotation.set(0.35, 0, 0);
            bossRig.leftLeg.upper.rotation.x = -0.42;
            bossRig.leftLeg.lower.rotation.x = 0.72;
            bossRig.rightLeg.upper.rotation.x = 0.32;
            bossRig.rightLeg.lower.rotation.x = 0.58;
            bossRig.leftArm.upper.rotation.set(0.35, 0, -0.18);
            bossRig.leftArm.lower.rotation.x = -0.35;
            bossRig.rightArm.upper.rotation.set(0.35, 0, 0.18);
            bossRig.rightArm.lower.rotation.x = -0.35;
          } else {
            const ph = bossWalkPhase;
            const idleBreath = Math.sin(vis.time * 2.4);

            const runBounce = (Math.abs(Math.cos(ph)) * 0.24 - 0.08) * rb;
            bossRig.body.position.y = runBounce + idleBreath * 0.035 * (1 - rb);

            const forwardLean = 0.26 * rb + windup * -0.14;
            const torsoTwist = Math.sin(ph) * 0.16 * rb;
            const turnBank = Math.max(-0.18, Math.min(0.18, -yawDiff * 0.22 * rb));
            bossRig.body.rotation.set(forwardLean, torsoTwist, turnBank);

            let headTargetYaw = playerYaw - bossRig.root.rotation.y - torsoTwist;
            while (headTargetYaw > Math.PI) headTargetYaw -= Math.PI * 2;
            while (headTargetYaw < -Math.PI) headTargetYaw += Math.PI * 2;
            headTargetYaw = Math.max(-0.65, Math.min(0.65, headTargetYaw));
            bossRig.head.rotation.set(-forwardLean * 0.6 + idleBreath * 0.03, headTargetYaw, -turnBank * 0.5);

            const lThigh = (-Math.sin(ph) * 0.82 - 0.12) * rb - 0.06 * (1 - rb);
            const rThigh = (Math.sin(ph) * 0.82 - 0.12) * rb + 0.06 * (1 - rb);
            const lKnee = (0.48 + 0.56 * Math.cos(ph - 0.65)) * 1.05 * rb + 0.1 * (1 - rb);
            const rKnee = (0.48 - 0.56 * Math.cos(ph - 0.65)) * 1.05 * rb + 0.1 * (1 - rb);

            bossRig.leftLeg.upper.rotation.x = lThigh;
            bossRig.leftLeg.lower.rotation.x = Math.max(0.06, lKnee);
            bossRig.rightLeg.upper.rotation.x = rThigh;
            bossRig.rightLeg.lower.rotation.x = Math.max(0.06, rKnee);

            const armSwingL = (Math.sin(ph) * 0.78 - 0.1) * rb;
            const armSwingR = (-Math.sin(ph) * 0.78 - 0.1) * rb;
            const runElbow = -1.25 * rb - 0.35 * (1 - rb);

            bossRig.leftArm.upper.rotation.set(armSwingL - windup * 1.05, 0, -0.16 - 0.08 * rb);
            bossRig.leftArm.lower.rotation.x = Math.min(-0.25, runElbow - windup * 0.35);
            bossRig.rightArm.upper.rotation.set(armSwingR * (1 - windup * 0.7) - windup * 1.75, 0, 0.16 + 0.08 * rb);
            bossRig.rightArm.lower.rotation.x = Math.min(-0.25, runElbow * (1 - windup * 0.5) - windup * 0.45);
          }

          bossRig.rings.forEach((r, idx) => {
            const dir = idx % 2 === 0 ? 1 : -1;
            const spd = isStaggered ? 0.2 : 0.88 + idx * 0.32;
            r.rotation.z += dt * spd * dir;
          });

          bossRig.wings.forEach((w, idx) => {
            const flap = Math.sin(vis.time * 2.8 + idx * 0.6) * 0.14;
            if (w.userData.baseRotZ !== undefined) {
              w.rotation.z = w.userData.baseRotZ + flap * w.userData.side;
            } else {
              w.rotation.y = flap * (idx === 0 ? 1 : -1);
            }
          });

          for (const line of bossRig.lightningLines) {
            const from = line.userData.from as THREE.Vector3;
            const to = line.userData.to as THREE.Vector3;
            const arr = line.geometry.attributes.position.array as Float32Array;
            const segs = 8;
            for (let s = 0; s <= segs; s++) {
              const t = s / segs;
              const jitter = s === 0 || s === segs ? 0 : 0.22;
              arr[s * 3] = from.x + (to.x - from.x) * t + (Math.random() - 0.5) * jitter;
              arr[s * 3 + 1] = from.y + (to.y - from.y) * t + (Math.random() - 0.5) * jitter;
              arr[s * 3 + 2] = from.z + (to.z - from.z) * t + (Math.random() - 0.5) * jitter;
            }
            line.geometry.attributes.position.needsUpdate = true;
          }

          if (vis.bossFlash > 0.08) {
            bossRig.coreMat.emissive.setHex(0xffffff);
            bossRig.coreMat.emissiveIntensity = 2.0;
          } else if (isStaggered) {
            bossRig.coreMat.emissive.setHex(0x5b9bff);
            bossRig.coreMat.emissiveIntensity = 0.95;
          } else {
            bossRig.coreMat.emissive.set(boss.color);
            bossRig.coreMat.emissiveIntensity = 1.0;
          }

          bossRig.shieldMesh.visible = snap.bossShield > 0;
          if (snap.bossShield > 0) bossRig.shieldMesh.rotation.y = -vis.time * 0.65;

          bossRig.telegraphRing.position.y = 0.06 - bossPos.y;
          bossRig.telegraphRing.scale.setScalar(0.8 + intentRatio * 0.45 + fb * 0.18);
          bossRig.telegraphMat.color.set(
            isStaggered
              ? 0x5b9bff
              : snap.intent.kind === 'heavy'
                ? 0xec5f74
                : snap.intent.kind === 'seal_break'
                  ? 0xf5c451
                  : boss.color
          );
          bossRig.telegraphMat.opacity = 0.28 + intentRatio * 0.55;
        }
      }

      // 6. 首領氣場 + 戰鬥狀態轉換特效（命中特效改由投射物抵達時觸發，時間點與傷害同步）
      const bossCenterWorld = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY, bossPos.z);
      if (snap.phase === 'fighting' && bossBlinkPhase <= 0 && !isIntroActive) {
        tmpColor.set(boss.accent);
        vfx.bossAura(
          tmpVec.set(bossPos.x, bossPos.y, bossPos.z),
          bossHeadY,
          tmpColor,
          isStaggered ? 'stagger' : snap.bossEnraged ? 'enraged' : 'normal',
          dt
        );
      }
      // 跪地的首領周圍，緩緩升起金色光點
      if (bossKneeling && Math.random() < dt * (calm ? 5 : 12)) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.8 + Math.random() * 1.4;
        vfx.spawn({
          x: bossPos.x + Math.cos(a) * r,
          y: Math.random() * bossHeadY * 0.6,
          z: bossPos.z + Math.sin(a) * r * 0.6,
          vy: 0.35 + Math.random() * 0.5,
          life: 1.6 + Math.random() * 1.2,
          size: 0.05 + Math.random() * 0.05,
          sizeEnd: 0.02,
          color: tmpColor.set('#ffd27a'),
          intensity: 1.8,
          shape: 2,
          rotation: 0,
          flicker: 0.3,
        });
      }

      // 隊友 / 反彈造成的傷害沒有本地投射物：用小型閃光補上受擊回饋
      if (vis.bossFlash > 0.6 && prevBossFlash <= 0.6 && vis.projectiles.length === 0) {
        vfx.impact('arcane', bossCenterWorld, { scale: 0.55 });
      }
      if (snap.phase !== prevPhase) {
        if (prevPhase === 'fighting' && (snap.phase === 'stage_clear' || snap.phase === 'victory')) {
          vfx.impact('arcane', bossCenterWorld, { scale: 1.2, ult: true });
          vfx.confetti(tmpVec.set(bossPos.x, bossPos.y + bossHeadY, bossPos.z + 0.6), 120);
        }
        if (snap.phase === 'fighting' && prevPhase !== 'fighting') {
          vfx.clear();
        }
        prevPhase = snap.phase;
      }
      prevBossFlash = vis.bossFlash;

      // 7. 3D Seal-Break Orbs above Boss (raised above Boss Overhead HP Bar)
      const orbScreenCoords: Array<{ x: number; y: number; kanji: string; broken: boolean; next: boolean; color: string }> = [];
      if (snap.intent.kind === 'seal_break' && snap.intent.requiredSeals && snap.phase === 'fighting') {
        const reqs = snap.intent.requiredSeals;
        const broken = snap.intent.brokenIndices || [];
        const spread = 1.7;
        for (let i = 0; i < orbMeshes.length; i++) {
          const om = orbMeshes[i];
          if (i < reqs.length) {
            const sId = reqs[i];
            const def = SEALS[sId];
            const isBroken = broken.includes(i);
            const isNext = i === broken.length;
            const ox = bossPos.x + (i - (reqs.length - 1) / 2) * spread;
            const oy = bossPos.y + bossHeadY + 1.35 + Math.sin(vis.time * 3 + i) * 0.12;
            const oz = bossPos.z + 0.5;

            om.visible = !isBroken;
            om.position.set(ox, oy, oz);
            om.rotation.y = vis.time * 2.2;
            om.scale.setScalar(isNext ? 1.25 : 0.9);
            orbMats[i].color.set(def.color);
            orbMats[i].emissive.set(def.color);

            const pt = projectToHud(new THREE.Vector3(ox, oy, oz), wCss, hCss);
            if (pt.visible) {
              // 首領飛高時，破印珠標記不得跑進頂部首領窗下方以外的區域
              const minY = wCss <= 760 ? 250 : wCss <= 1360 ? 230 : 180;
              orbScreenCoords.push({
                x: Math.max(30, Math.min(wCss - 30, pt.x)),
                y: Math.max(minY, pt.y),
                kanji: def.kanji,
                broken: isBroken,
                next: isNext,
                color: ELEMENT_HEX[sId],
              });
            }
          } else {
            om.visible = false;
          }
        }
      } else {
        for (const om of orbMeshes) om.visible = false;
      }

      // 8. 投射物：元素造型 + 每幀拖尾 + 抵達時觸發元素命中特效
      const aliveIds = new Set<number>();
      let lightIdx = 0;
      for (const proj of vis.projectiles) {
        aliveIds.add(proj.id);
        let entry = activeProjectiles.get(proj.id);
        const fromBoss = Boolean(proj.fromBoss);
        const isUlt = proj.kind === 'ultimate';
        if (!entry) {
          const built = createProjectileVisual(proj.element, proj.color, isUlt, fromBoss, neutralGlowTex, projGeos);
          scene.add(built.group);
          entry = {
            group: built.group,
            element: proj.element,
            kind: proj.kind,
            fromBoss,
            fromSlot: proj.fromSlot,
            isCrit: proj.isCrit,
            powerScale: proj.powerScale,
            parried: fromBoss && vis.parryFlash > 0.85,
            missed: Boolean(proj.missed),
            color: fromBoss ? new THREE.Color(boss.accent) : getPalette(proj.element).glow.clone(),
            lastPos: new THREE.Vector3(),
            dir: new THREE.Vector3(0, 0, -1),
            spinners: built.spinners,
            materials: built.materials,
          };
          activeProjectiles.set(proj.id, entry);
          // 發射瞬間的手部噴發
          if (!fromBoss) {
            if (proj.fromSlot !== undefined) {
              const ownerId = slotOwner.get(proj.fromSlot);
              const owner = ownerId ? teammateRigs.get(ownerId) : undefined;
              const spot = TEAMMATE_SPOTS[proj.fromSlot % TEAMMATE_SPOTS.length];
              if (owner) tmpVec.set(owner.worldPos.x, 1.7, owner.worldPos.z);
              else tmpVec.set(spot[0], 1.7, spot[1]);
              vfx.castRelease(tmpVec, bossCenterWorld, proj.element, isUlt);
              // 隊友出手：跳一段招牌舞步、雙手前推
              if (ownerId) {
                teammateAvatars.get(ownerId)?.burstDance(isUlt ? 'ult' : 'cast');
                mateCastAt.set(ownerId, vis.time);
              }
            } else {
              vfx.castRelease(handsAnchor.position, bossCenterWorld, proj.element, isUlt);
            }
          }
        }
        const t = proj.progress;
        let sxPos = handsAnchor.position.x;
        let syPos = handsAnchor.position.y;
        let szPos = handsAnchor.position.z;

        if (proj.fromSky) {
          // 從天而降：在玩家附近隨機的高空落下
          const spread = ((proj.id * 37) % 100) / 100 - 0.5;
          const spread2 = ((proj.id * 61) % 100) / 100 - 0.5;
          sxPos = handsAnchor.position.x + spread * 3.2;
          syPos = 9.5;
          szPos = handsAnchor.position.z - 1.2 + spread2 * 1.6;
        } else if (fromBoss) {
          sxPos = bossPos.x;
          syPos = bossPos.y + bossCoreY;
          szPos = bossPos.z + 0.8;
        } else if (proj.fromSlot !== undefined) {
          const ownerId = slotOwner.get(proj.fromSlot);
          const owner = ownerId ? teammateRigs.get(ownerId) : undefined;
          const spot = TEAMMATE_SPOTS[proj.fromSlot % TEAMMATE_SPOTS.length];
          sxPos = owner ? owner.worldPos.x : spot[0];
          syPos = 1.7;
          szPos = owner ? owner.worldPos.z : spot[1];
        }

        const txPos = fromBoss ? 0 : proj.targetX !== undefined ? proj.targetX : bossPos.x;
        const tyPos = fromBoss ? 1.9 : proj.targetY !== undefined ? proj.targetY : bossPos.y + bossCoreY;
        const tzPos = fromBoss ? handsAnchor.position.z - 0.4 : proj.targetZ !== undefined ? proj.targetZ : bossPos.z;
        const arcY = proj.fromSky ? 0 : Math.sin(t * Math.PI) * (fromBoss ? 1.4 : 1.05);
        const curveX = fromBoss || proj.fromSlot !== undefined ? 0 : Math.sin(t * Math.PI) * (proj.id % 2 === 0 ? 0.55 : -0.55);

        tmpVec2.copy(entry.group.position);
        entry.group.position.set(
          sxPos + (txPos - sxPos) * t + curveX,
          syPos + (tyPos - syPos) * t + arcY,
          szPos + (tzPos - szPos) * t
        );
        if (t > 0.001) {
          entry.dir.copy(entry.group.position).sub(tmpVec2);
          if (entry.dir.lengthSq() > 1e-8) {
            entry.dir.normalize();
            tmpVec.copy(entry.group.position).add(entry.dir);
            entry.group.lookAt(tmpVec);
          }
        }
        entry.lastPos.copy(entry.group.position);
        const pulse = 1 + Math.sin(vis.time * 40 + proj.id) * 0.06;
        entry.group.scale.setScalar((0.88 + proj.powerScale * 0.22) * pulse);
        entry.spinners.forEach((sp, k) => {
          sp.rotation.z += dt * (k % 2 ? -9 : 7);
          sp.rotation.y += dt * 3;
        });

        vfx.projectileTrail(entry.element, entry.group.position, entry.dir, {
          ult: isUlt,
          fromBoss,
          color: entry.color,
          time: vis.time + proj.id,
        });

        if (lightIdx < projLights.length) {
          const l = projLights[lightIdx++];
          l.position.copy(entry.group.position);
          l.color.copy(entry.color);
          l.intensity = isUlt ? 6 : 3.5;
        }
      }
      for (let li = lightIdx; li < projLights.length; li++) projLights[li].intensity = 0;

      for (const [id, entry] of activeProjectiles.entries()) {
        if (aliveIds.has(id)) continue;
        // 投射物抵達：觸發命中特效
        if (snap.phase === 'fighting' || snap.phase === 'stage_clear' || snap.phase === 'victory') {
          if (entry.fromBoss) {
            tmpVec.set(entry.lastPos.x, entry.lastPos.y, Math.min(entry.lastPos.z, handsAnchor.position.z - 0.3));
            if (entry.parried) vfx.parry(tmpVec);
            else vfx.playerHit(tmpVec, entry.color, entry.kind === 'ultimate');
          } else if (entry.missed) {
            vfx.whiff(entry.element, entry.lastPos);
          } else {
            const isUlt = entry.kind === 'ultimate';
            vfx.impact(entry.element, entry.lastPos, {
              scale: (isUlt ? 1.55 : 1) * (0.82 + Math.min(1.75, entry.powerScale) * 0.18),
              crit: entry.isCrit,
              ult: isUlt,
            });
          }
        }
        scene.remove(entry.group);
        entry.materials.forEach((m) => m.dispose());
        activeProjectiles.delete(id);
      }

      // 9. 奧義光束：從雙手直射首領核心
      if (vis.ultBeam > 0.02) {
        ultBeamGroup.visible = true;
        const from = handsAnchor.position;
        beamDir.copy(bossCenterWorld).sub(from);
        const len = Math.max(0.5, beamDir.length());
        beamDir.divideScalar(len);
        ultBeamGroup.position.copy(from);
        ultBeamGroup.quaternion.setFromUnitVectors(beamUp, beamDir);
        const w = 0.55 + vis.ultBeam * 1.15;
        ultBeamGroup.scale.set(w, len, w);
        beamCoreMat.uniforms.uTime.value = vis.time;
        beamOuterMat.uniforms.uTime.value = vis.time;
        beamCoreMat.uniforms.uAlpha.value = Math.min(1, vis.ultBeam * 1.3);
        beamOuterMat.uniforms.uAlpha.value = vis.ultBeam * 0.5;
        vfx.beamStream(from, bossCenterWorld, vis.ultBeam, dt);
        if (!prevUltBeamActive) {
          vfx.impact('arcane', from, { scale: 0.8 });
        }
        if (Math.random() < dt * 14) {
          vfx.spawn({
            x: bossCenterWorld.x, y: bossCenterWorld.y, z: bossCenterWorld.z + 0.3,
            life: 0.25, size: 0.6 + vis.ultBeam * 0.6, sizeEnd: 1.4, color: getPalette('arcane').core,
            colorEnd: getPalette('arcane').deep, intensity: 2, shape: 2, rotation: Math.random(),
          });
        }
        prevUltBeamActive = true;
      } else {
        ultBeamGroup.visible = false;
        prevUltBeamActive = false;
      }

      // 10. 粒子模擬 + Bloom 後製渲染
      vfx.update(dt, camera);
      composer.render(dt);
      bloomPass.enabled = Math.max(1, pixelSizeFor(container.clientHeight) + psBoostRef.current) <= 3;

      // 自動畫質：FPS 太低就降解析度，穩定偏高再升回來
      if (quality === 'auto' && activeRef.current) {
        perfFrames += 1;
        const nowPerf = performance.now();
        const span = nowPerf - perfWindowAt;
        if (span >= 2000) {
          const fps = (perfFrames * 1000) / span;
          perfFrames = 0;
          perfWindowAt = nowPerf;
          if (fps < 42) {
            slowStreak += 1;
            fastStreak = 0;
          } else if (fps > 56) {
            fastStreak += 1;
            slowStreak = 0;
          } else {
            slowStreak = 0;
            fastStreak = 0;
          }
          if (slowStreak >= 1 && psBoostRef.current < 2) {
            psBoostRef.current += 1;
            slowStreak = 0;
            resize();
          } else if (fastStreak >= 3 && psBoostRef.current > -1) {
            psBoostRef.current -= 1;
            fastStreak = 0;
            resize();
          }
        }
      }

      // ---- 2D 投影 HUD（Undertale 像素風）：頭頂意圖、對話泡泡、隊友名牌、破印珠、準星、傷害數字 ----
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      hudCtx.save();
      hudCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hudCtx.clearRect(0, 0, wCss, hCss);
      hudCtx.imageSmoothingEnabled = false;
      const blink = Math.floor(vis.time * 4) % 2 === 0;

      /** 黑底白粗框（Undertale 視窗） */
      const utBox = (x: number, y: number, w: number, h: number, border = '#ffffff', fill = '#000000', bw = 3) => {
        x = Math.round(x);
        y = Math.round(y);
        w = Math.round(w);
        h = Math.round(h);
        hudCtx.fillStyle = border;
        hudCtx.fillRect(x, y, w, h);
        hudCtx.fillStyle = fill;
        hudCtx.fillRect(x + bw, y + bw, w - bw * 2, h - bw * 2);
      };

      /** 點陣字 + 像素外框（8 方向位移，不用 strokeText 才不會糊） */
      const pixelText = (text: string, x: number, y: number, size: number, color: string, outline = '#000000', o = 2) => {
        hudCtx.font = `${size}px ${PIXEL_FONT}`;
        x = Math.round(x);
        y = Math.round(y);
        if (outline) {
          hudCtx.fillStyle = outline;
          for (let dx = -o; dx <= o; dx += o) {
            for (let dy = -o; dy <= o; dy += o) {
              if (dx || dy) hudCtx.fillText(text, x + dx, y + dy);
            }
          }
        }
        hudCtx.fillStyle = color;
        hudCtx.fillText(text, x, y);
      };

      /** 白底黑字對話泡泡＋指向說話者的像素尾巴（Undertale 敵人台詞） */
      const speechBubble = (text: string, anchorX: number, anchorY: number, size = 24, side: 'left' | 'right' = 'right') => {
        hudCtx.font = `${size}px ${PIXEL_FONT}`;
        const pad = Math.round(size * 0.6);
        const measure = (t: string) => hudCtx.measureText(t).width;
        // 長句換行：每行長度盡量平均；先照逗號分段，太長才逐字斷；標點不放行首
        const maxTw = Math.max(size * 5, Math.min(wCss - 24 - pad * 2 - size, size * 11));
        const total = measure(text);
        const target = total <= maxTw ? maxTw : Math.min(maxTw, total / Math.ceil(total / maxTw) + size * 0.6);
        const lines: string[] = [];
        let cur = '';
        for (const ph of text.split(/(?<=[，、])/)) {
          if (measure(cur + ph) <= target) {
            cur += ph;
            continue;
          }
          if (cur) lines.push(cur);
          cur = '';
          for (const ch of ph) {
            if (cur && measure(cur + ch) > target && !/[，、。！？…）」]/.test(ch)) {
              lines.push(cur);
              cur = ch;
            } else {
              cur += ch;
            }
          }
        }
        if (cur) lines.push(cur);
        const lineH = Math.round(size * 1.2);
        const tw = Math.ceil(Math.max(...lines.map(measure)));
        const bw = tw + pad * 2;
        const bh = size + pad * 2 - 4 + lineH * (lines.length - 1);
        let bx = side === 'right' ? anchorX + 26 : anchorX - 26 - bw;
        bx = Math.max(12, Math.min(wCss - bw - 12, bx));
        const by = Math.max(hudTopSafe, Math.min(hCss - 320, anchorY - bh / 2));
        hudCtx.fillStyle = '#ffffff';
        hudCtx.fillRect(Math.round(bx), Math.round(by), Math.round(bw), Math.round(bh));
        // 尾巴：階梯狀像素三角
        const tailY = Math.round(by + Math.min(bh / 2, size) - 6);
        for (let i = 0; i < 4; i++) {
          if (side === 'right') hudCtx.fillRect(Math.round(bx) - (i + 1) * 4, tailY + i * 3, 4, 12 - i * 3);
          else hudCtx.fillRect(Math.round(bx + bw) + i * 4, tailY + i * 3, 4, 12 - i * 3);
        }
        hudCtx.textAlign = 'left';
        hudCtx.textBaseline = 'middle';
        hudCtx.fillStyle = '#000000';
        lines.forEach((l, i) => hudCtx.fillText(l, Math.round(bx + pad), Math.round(by + pad + size / 2 - 1 + i * lineH)));
        return { x: bx, y: by, w: bw, h: bh };
      };

      hudCtx.textAlign = 'center';
      hudCtx.textBaseline = 'middle';

      // 首領頭頂：意圖方塊 + 8 格倒數
      if (snap.phase === 'fighting' && !isIntroActive) {
        const headPt = projectToHud(new THREE.Vector3(bossPos.x, bossPos.y + bossHeadY + 0.6, bossPos.z), wCss, hCss);
        if (headPt.visible) {
          const kind = snap.intent.kind;
          const remaining = Math.max(0, snap.intent.remainingSec);
          const ratio = isStaggered
            ? Math.max(0, Math.min(1, snap.bossStaggerSec / 4.8))
            : 1 - Math.max(0, Math.min(1, remaining / Math.max(0.1, snap.intent.durationSec)));
          const urgent = !isStaggered && remaining <= 1.6 && kind !== 'seal_break' && kind !== 'barrier';
          const col = isStaggered
            ? '#3fb2ff'
            : kind === 'heavy'
              ? '#ff2a2a'
              : kind === 'seal_break'
                ? '#ffe11a'
                : kind === 'barrier' || kind === 'lock'
                  ? '#3fb2ff'
                  : kind === 'dash' || kind === 'combo'
                    ? '#ff7f27'
                    : '#ffffff';
          const glyph = isStaggered ? '破' : (KIND_GLYPH[kind] ?? '擊');
          // 唯一的出招預警（招式名＋倒數）：名牌在方塊上方，避開嘴邊的台詞泡泡；不會被首領血條蓋住
          const label = isStaggered
            ? `破防 ${snap.bossStaggerSec.toFixed(1)}s`
            : `${snap.intent.nameZh || KIND_LABEL[kind] || '攻擊'} ${remaining.toFixed(1)}s`;
          hudCtx.font = `12px ${PIXEL_FONT}`;
          const lw = Math.ceil(hudCtx.measureText(label).width) + 16;
          const cx = Math.round(Math.max(lw / 2 + 8, Math.min(wCss - lw / 2 - 8, headPt.x)));
          const cy = Math.round(Math.max(hudTopSafe + 52, headPt.y));
          const showGlyph = !urgent || blink;
          utBox(cx - lw / 2, cy - 46, lw, 22, col, '#000000', 2);
          pixelText(label, cx, cy - 35, 12, urgent && !blink ? '#ffffff' : col, '');
          utBox(cx - 18, cy - 18, 36, 36, col);
          if (showGlyph) pixelText(glyph, cx, cy + 1, 24, col, '');
          // 8 格倒數
          const segs = 8;
          const filled = Math.round(ratio * segs);
          for (let i = 0; i < segs; i++) {
            hudCtx.fillStyle = i < filled ? col : '#333333';
            hudCtx.fillRect(cx - 24 + i * 6, cy + 24, 4, 6);
          }
        }
      }

      // 首領台詞泡泡：「校方欺我太甚……」/「再拔一獎！」
      const showIntroShout = isIntroActive && introElapsed >= 1.52 && introElapsed <= 3.68;
      const showAttackShout = !isIntroActive && vis.time < vis.bossLineUntil && Boolean(vis.bossLineText);
      const mouthPt = projectToHud(new THREE.Vector3(bossPos.x, bossPos.y + bossHeadY - 0.35, bossPos.z), wCss, hCss);
      if (mouthPt.visible) {
        const side: 'left' | 'right' = mouthPt.x > wCss * 0.62 ? 'left' : 'right';
        if (showIntroShout || showAttackShout) {
          const big = showIntroShout ? '再拔一獎！！' : vis.bossLineText;
          // 震動感：每 2 幀位移 1px
          const jx = Math.floor(vis.time * 30) % 2;
          speechBubble(big, mouthPt.x + jx, mouthPt.y, big.length > 7 ? 24 : 36, side);
        } else if (isIntroActive && introElapsed < 1.52) {
          const full = '校方欺我太甚……';
          const n = Math.min(full.length, Math.floor(introElapsed * 14));
          if (n > 0) speechBubble(full.slice(0, n), mouthPt.x, mouthPt.y, 24, side);
        }
      }

      // 隊友名牌
      for (const item of teammateScreenLabels) {
        const { x, y, mate } = item;
        const label = `${mate.isHost ? '★' : ''}${mate.name}`;
        hudCtx.font = `12px ${PIXEL_FONT}`;
        const w = Math.max(84, Math.ceil(hudCtx.measureText(label).width) + 20);
        utBox(x - w / 2, y - 26, w, 32, mate.color, '#000000', 2);
        pixelText(label, x, y - 15, 12, '#ffffff', '');
        const hpRatio = Math.max(0, Math.min(1, mate.hp / Math.max(1, mate.maxHp)));
        const bw = w - 16;
        hudCtx.fillStyle = '#ff0000';
        hudCtx.fillRect(Math.round(x - bw / 2), y - 4, Math.round(bw), 4);
        hudCtx.fillStyle = '#ffff00';
        hudCtx.fillRect(Math.round(x - bw / 2), y - 4, Math.round(bw * hpRatio), 4);
      }

      // 首領瞬移提示
      if (bossBlinkBannerSec > 0 && snap.phase === 'fighting' && blink) {
        const blPt = projectToHud(new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY + 0.9, bossPos.z + 0.4), wCss, hCss);
        if (blPt.visible) pixelText(bossPos.y > 0.6 ? '* 空中瞬移！' : '* 瞬移！', blPt.x, blPt.y, 24, '#3fb2ff');
      }

      // 破印珠
      // （要比哪一印由旁白提示，這裡只畫珠子本身）
      if (orbScreenCoords.length > 0) {
        for (const o of orbScreenCoords) {
          const R = o.next ? 20 : 16;
          const border = o.broken ? '#2ee06a' : o.next ? (blink ? '#ffffff' : '#ffe11a') : o.color;
          utBox(o.x - R, o.y - R, R * 2, R * 2, border, o.broken ? '#0c3a1a' : '#000000', o.next ? 3 : 2);
          pixelText(o.broken ? '✓' : o.kanji, o.x, o.y + 1, 24, o.broken ? '#2ee06a' : '#ffffff', '');
          if (o.next && blink) {
            // 愛心游標指向下一顆
            hudCtx.fillStyle = '#ff0000';
            const hx = Math.round(o.x - 4);
            const hy = Math.round(o.y + R + 6);
            hudCtx.fillRect(hx, hy, 3, 3);
            hudCtx.fillRect(hx + 5, hy, 3, 3);
            hudCtx.fillRect(hx - 1, hy + 2, 10, 3);
            hudCtx.fillRect(hx + 1, hy + 5, 6, 2);
            hudCtx.fillRect(hx + 3, hy + 7, 2, 2);
          }
        }
      }

      // ---- 自動瞄準：平滑追蹤移動 / 飛行 / 瞬移中的首領核心 ----
      const bossCoreWorld = new THREE.Vector3(bossPos.x, bossPos.y + bossCoreY, bossPos.z + 0.65);
      const bossCorePt = projectToHud(bossCoreWorld, wCss, hCss);

      const rawAimX = bossCorePt.visible ? Math.max(0.06, Math.min(0.94, bossCorePt.x / wCss)) : 0.5;
      const rawAimY = bossCorePt.visible ? Math.max(0.08, Math.min(0.88, bossCorePt.y / hCss)) : 0.44;

      aimSmooth.x += (rawAimX - aimSmooth.x) * Math.min(1, dt * 14);
      aimSmooth.y += (rawAimY - aimSmooth.y) * Math.min(1, dt * 14);

      const retX = Math.round(aimSmooth.x * wCss);
      const retY = Math.round(aimSmooth.y * hCss);

      const distToCore = bossCorePt.visible ? Math.hypot(retX - bossCorePt.x, retY - bossCorePt.y) : 0;
      const aimQuality: AimState['quality'] = distToCore <= 64 ? 'core' : 'body';

      aimStateRef.current = {
        quality: aimQuality,
        worldX: bossCoreWorld.x,
        worldY: bossCoreWorld.y,
        worldZ: bossPos.z,
      };

      const showReticle = bossCorePt.visible && snap.phase === 'fighting' && !isIntroActive;
      const retColor = aimQuality === 'core' ? '#ffe11a' : '#ffffff';

      // 蓄力：從雙手到準星的像素點線
      if (cp > 0.04 && showReticle) {
        const handPt = projectToHud(handsAnchor.position, wCss, hCss);
        if (handPt.visible) {
          const dx = retX - handPt.x;
          const dy = retY - handPt.y;
          const len = Math.hypot(dx, dy);
          const steps = Math.floor(len / 12);
          const offset = Math.floor(vis.time * 20) % 3;
          hudCtx.fillStyle = retColor;
          for (let i = 0; i < steps; i++) {
            if ((i + offset) % 3 === 0) continue;
            const t = i / steps;
            hudCtx.fillRect(Math.round(handPt.x + dx * t) - 2, Math.round(handPt.y + dy * t) - 2, 4, 4);
          }
        }
      }

      if (showReticle) {
        const isCore = aimQuality === 'core';
        const r = Math.round(Math.max(14, (isCore ? 20 : 26) - cp * 8));
        const k = Math.round(r * 0.45);
        const t = 3;
        hudCtx.fillStyle = '#000000';
        // 黑色描邊
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          const ox = retX + sx * r;
          const oy = retY + sy * r;
          hudCtx.fillRect(sx < 0 ? ox - 1 : ox - k - 1, oy - 1 - (sy > 0 ? t - 1 : 0), k + 2, t + 2);
          hudCtx.fillRect(ox - 1 - (sx > 0 ? t - 1 : 0), sy < 0 ? oy - 1 : oy - k - 1, t + 2, k + 2);
        }
        hudCtx.fillStyle = retColor;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          const ox = retX + sx * r;
          const oy = retY + sy * r;
          hudCtx.fillRect(sx < 0 ? ox : ox - k, oy - (sy > 0 ? t - 1 : 0), k, t);
          hudCtx.fillRect(ox - (sx > 0 ? t - 1 : 0), sy < 0 ? oy : oy - k, t, k);
        }
        if (!isCore || blink) {
          hudCtx.fillStyle = '#000000';
          hudCtx.fillRect(retX - 4, retY - 4, 8, 8);
          hudCtx.fillStyle = isCore ? '#ff0000' : retColor;
          hudCtx.fillRect(retX - 2, retY - 2, 4, 4);
        }
        if (cp > 0.04) {
          // 蓄力：準星下方 10 格
          const segs = 10;
          const filled = Math.round(cp * segs);
          for (let i = 0; i < segs; i++) {
            hudCtx.fillStyle = i < filled ? retColor : '#333333';
            hudCtx.fillRect(retX - 25 + i * 5, retY + r + 8, 4, 5);
          }
        }
        pixelText(isCore ? 'LOCK' : 'AIM', retX, retY + r + (cp > 0.04 ? 26 : 16), 12, retColor);
      }

      // 浮動戰鬥數字（首領側延遲 0.26s 出現，與投射物命中同步；附 Undertale 式迷你血條）
      for (const f of vis.floats) {
        const isBossSide = f.x > 0.5;
        const reveal = isBossSide ? 0.26 : 0;
        const age = f.age - reveal;
        if (age < 0) continue;
        const life = Math.max(0.2, f.maxAge - reveal);
        const t = Math.min(1, age / life);
        if (t > 0.72 && Math.floor(vis.time * 16) % 2 === 0) continue; // 消失前閃爍
        // Undertale 式小彈跳
        const bounce = age < 0.3 ? -Math.sin((age / 0.3) * Math.PI) * 14 : 0;
        // f.y：引擎給的螢幕縱向位置（越小越高），換算成世界高度避免多個數字疊在一起
        const yOff = (0.38 - f.y) * 6;
        const anchor = isBossSide
          ? new THREE.Vector3(bossPos.x + (f.x - 0.74) * 5, bossPos.y + bossCoreY + 0.8 + yOff + age * 0.9, bossPos.z + 1.0)
          : new THREE.Vector3((f.x - 0.24) * 5, 2.25 + yOff * 0.6 + age * 0.8, 4.2);
        const pt = projectToHud(anchor, wCss, hCss);
        if (!pt.visible) continue;

        const isNumber = /^[-+]\d/.test(f.text);
        const big = f.scale >= 1.3;
        const size = isNumber ? (big ? 48 : 36) : big ? 24 : 24;
        const color = isNumber && isBossSide && f.text.startsWith('-') ? (big ? '#ffe11a' : '#ff2a2a') : f.color;
        pixelText(f.text, pt.x, pt.y + bounce, size, color, '#000000', size >= 36 ? 3 : 2);
        if (f.subtext) pixelText(f.subtext, pt.x, pt.y + bounce + size * 0.5 + 12, 12, '#ffffff', '#000000', 2);
        if (isNumber && isBossSide && f.text.startsWith('-')) {
          const hpRatio = Math.max(0, Math.min(1, snap.bossHp / Math.max(1, snap.bossMaxHp)));
          const bw = 96;
          const by = Math.round(pt.y + bounce + size * 0.5 + (f.subtext ? 26 : 10));
          hudCtx.fillStyle = '#000000';
          hudCtx.fillRect(Math.round(pt.x - bw / 2) - 2, by - 2, bw + 4, 12);
          hudCtx.fillStyle = '#404040';
          hudCtx.fillRect(Math.round(pt.x - bw / 2), by, bw, 8);
          hudCtx.fillStyle = '#00ff00';
          hudCtx.fillRect(Math.round(pt.x - bw / 2), by, Math.round(bw * hpRatio), 8);
        }
      }

      hudCtx.restore();
      rafId = requestAnimationFrame(animate);
    };

    // 預先編譯所有著色器（包含平常隱藏的光束、預警圈、護盾等），避免第一次出招時卡頓
    prewarmShaders();

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      localAvatar?.dispose();
      teammateAvatars.forEach((av) => av.dispose());
      teammateAvatars.clear();
      customBossRig?.mixer?.stopAllAction();
      spellSynth.stopAwardCelebration();
      cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      envRT.dispose();
      pmrem.dispose();
      glowTex.dispose();
      neutralGlowTex.dispose();
      runeTex.dispose();
      motes.geometry.dispose();
      motes.material.dispose();
      for (const entry of activeProjectiles.values()) entry.materials.forEach((m) => m.dispose());
      Object.values(projGeos).forEach((g) => g.dispose());
      beamCore.geometry.dispose();
      beamOuter.geometry.dispose();
      beamCoreMat.dispose();
      beamOuterMat.dispose();
      vfx.dispose();
      composer.dispose();
      renderer.dispose();
      // 立刻釋放 WebGL context：否則重建場景（加入房間、HMR）時 context 越積越多，
      // 瀏覽器會強制收回最舊的 context —— 可能正是 MediaPipe 的，手部追蹤就會停擺
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [engine, theme, handRef, teammatesRef, castProgressRef, aimStateRef, localPlayerColor]);

  if (webglError) {
    return (
      <div className="cam-empty" style={{ position: 'static', minHeight: 320 }}>
        <div className="small">{webglError}</div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="arena-3d-host" aria-label="HandSeal Arena 3D 戰鬥競技場">
      <canvas ref={hudCanvasRef} className="arena-hud-overlay" />
    </div>
  );
}
