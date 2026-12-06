import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getCharacter, type CharacterId } from '../data/characters';
import { BOSSES } from '../data/grimoire';
import { buildCustomGlbBossRig, loadPrivateBossGltf, type CustomBossRig3D } from '../three/bossLoader';
import { loadCharacterTemplate } from '../three/danceAvatar';

type VsPortrait3DProps =
  | {
      kind: 'mage';
      characterId: CharacterId;
      reduceMotion?: boolean;
      className?: string;
    }
  | {
      kind: 'boss';
      bossIndex: number;
      reduceMotion?: boolean;
      className?: string;
    };

let sharedRenderer: THREE.WebGLRenderer | null = null;
function getSharedRenderer(): THREE.WebGLRenderer | null {
  if (sharedRenderer && !sharedRenderer.getContext().isContextLost()) {
    return sharedRenderer;
  }
  sharedRenderer = null;
  try {
    const r = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    r.setPixelRatio(1);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.25;
    sharedRenderer = r;
    return r;
  } catch {
    return null;
  }
}

let cachedBossGltf: Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> | null = null;
function getSharedBossGltf() {
  if (!cachedBossGltf) {
    cachedBossGltf = loadPrivateBossGltf().catch((err) => {
      cachedBossGltf = null;
      throw err;
    });
  }
  return cachedBossGltf;
}

/** 預載 VS 進場需要的法師與首領模型，開戰瞬間立刻播動畫 */
export function preloadVsPortraits(characterId: CharacterId) {
  void loadCharacterTemplate(characterId).catch(() => {});
  void getSharedBossGltf().catch(() => {});
}

/**
 * 8-bit 像素化 3D VS 進場角色舞台：
 * 共用單一離屏 WebGLRenderer（與 Arena3D 同為 high-performance、preserveDrawingBuffer: true）
 * 並逐幀繪製到畫面上的 2D <canvas>，避免多 WebGL context 切換或合成黑屏。
 */
export function VsPortrait3D(props: VsPortrait3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  const kind = props.kind;
  const characterId = props.kind === 'mage' ? props.characterId : 'headspin';
  const bossIndex = props.kind === 'boss' ? props.bossIndex : 0;
  const reduceMotion = Boolean(props.reduceMotion);

  useEffect(() => {
    const host = hostRef.current;
    const outCanvas = canvasRef.current;
    if (!host || !outCanvas) return;
    setReady(false);

    const renderer = getSharedRenderer();
    if (!renderer) return;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);

    const isBoss = kind === 'boss';
    const accentColor = isBoss
      ? BOSSES[bossIndex]?.accent || '#ff6a3a'
      : getCharacter(characterId).color;

    const camera = new THREE.PerspectiveCamera(isBoss ? 34 : 30, 1, 0.1, 50);
    if (isBoss) {
      camera.position.set(-0.35, 2.6, 10.4);
      camera.lookAt(0, 2.35, 0);
    } else {
      camera.position.set(0.25, 1.15, 4.9);
      camera.lookAt(0, 0.94, 0);
    }

    scene.add(new THREE.AmbientLight(0xffffff, 0.78));
    scene.add(new THREE.HemisphereLight(isBoss ? 0xffe0d6 : 0xd8e8ff, 0x261828, 1.55));
    const key = new THREE.DirectionalLight(0xfff4e0, 2.35);
    key.position.set(isBoss ? -2.5 : 2.5, 4.5, 4.0);
    scene.add(key);
    const rim = new THREE.DirectionalLight(new THREE.Color(accentColor), 2.25);
    rim.position.set(isBoss ? 3.2 : -3.2, 2.8, -2.5);
    scene.add(rim);

    const ringRadius = isBoss ? 1.55 : 1.05;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(ringRadius, 36),
      new THREE.MeshBasicMaterial({ color: isBoss ? 0x2b121a : 0x162238 })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(ringRadius - 0.08, ringRadius, 40),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(accentColor) })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    let disposed = false;
    let modelLoaded = false;
    let shownMarked = false;
    let mageRoot: THREE.Group | null = null;
    let mageMixer: THREE.AnimationMixer | null = null;
    let bossRig: CustomBossRig3D | null = null;

    if (!isBoss) {
      loadCharacterTemplate(characterId)
        .then((gltf) => {
          if (disposed) return;
          const model = cloneSkinned(gltf.scene);
          model.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
          });
          model.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(model);
          const h = box.max.y - box.min.y;
          model.scale.setScalar(1.92 / (h > 0.2 ? h : 1.74));
          const root = new THREE.Group();
          root.rotation.y = 0.28;
          root.add(model);
          const mixer = new THREE.AnimationMixer(model);
          const ch = getCharacter(characterId);
          const clip = gltf.animations.find((a) => a.name === ch.clip) ?? gltf.animations[0];
          if (clip) {
            const act = mixer.clipAction(clip);
            act.timeScale = 1.25;
            act.time = Math.max(0, ch.cast.start - 0.35);
            act.play();
          }
          mageRoot = root;
          mageMixer = mixer;
          scene.add(root);
          modelLoaded = true;
        })
        .catch(() => {});
    } else {
      getSharedBossGltf()
        .then((gltf) => buildCustomGlbBossRig(bossIndex, gltf))
        .then((rig) => {
          if (disposed) return;
          rig.shieldMesh.visible = false;
          rig.telegraphRing.visible = false;
          rig.root.rotation.y = rig.facingOffsetY - 0.22;
          rig.setAwardClipTime(0);
          bossRig = rig;
          scene.add(rig.root);
          modelLoaded = true;
        })
        .catch(() => {});
    }

    let rw = 96;
    let rh = 128;
    const syncSize = () => {
      const rect = host.getBoundingClientRect();
      const w = Math.max(80, Math.round(rect.width || host.clientWidth));
      const h = Math.max(80, Math.round(rect.height || host.clientHeight));
      const pixelScale = 3;
      rw = Math.max(32, Math.floor(w / pixelScale));
      rh = Math.max(32, Math.floor(h / pixelScale));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(host);

    let raf = 0;
    const startMs = performance.now();
    let prevMs = startMs;

    const tick = (now: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(tick);
      const activeRenderer = getSharedRenderer();
      if (!activeRenderer) return;
      const dt = Math.min(0.05, (now - prevMs) / 1000);
      prevMs = now;
      const elapsed = (now - startMs) / 1000;

      if (mageMixer && mageRoot) {
        mageMixer.update(dt);
        if (!reduceMotion) {
          mageRoot.rotation.y = 0.26 + Math.sin(elapsed * 2.2) * 0.22;
        }
      }

      if (bossRig) {
        const clipSec = Math.min(bossRig.awardDuration, elapsed * (bossRig.awardDuration / 3.35));
        bossRig.setAwardClipTime(clipSec);
        if (!reduceMotion) {
          const shoutPunch = elapsed > 1.75 && elapsed < 2.65 ? Math.sin((elapsed - 1.75) * 28) * 0.06 : 0;
          camera.position.set(
            -0.35 + shoutPunch,
            2.6 - Math.min(0.2, elapsed * 0.06),
            10.4 - Math.min(0.9, elapsed * 0.28)
          );
          camera.lookAt(0, 2.35, 0);
        }
      }

      ring.rotation.z = elapsed * 1.4;

      if (outCanvas.width !== rw || outCanvas.height !== rh) {
        outCanvas.width = rw;
        outCanvas.height = rh;
      }
      activeRenderer.setSize(rw, rh, false);
      activeRenderer.render(scene, camera);
      outCtx.imageSmoothingEnabled = false;
      outCtx.clearRect(0, 0, rw, rh);
      outCtx.drawImage(activeRenderer.domElement, 0, 0, rw, rh);

      if (modelLoaded && !shownMarked) {
        shownMarked = true;
        setReady(true);
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      mageMixer?.stopAllAction();
      bossRig?.mixer?.stopAllAction();
    };
  }, [kind, characterId, bossIndex, reduceMotion]);

  return (
    <div
      ref={hostRef}
      className={`vs-3d-stage${ready ? ' is-ready' : ''}${props.className ? ` ${props.className}` : ''}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="vs-3d-canvas" />
    </div>
  );
}
