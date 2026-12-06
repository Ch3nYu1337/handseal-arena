import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getCharacter, type CharacterId } from '../data/characters';
import { loadCharacterTemplate } from '../three/danceAvatar';
import { RetroShader } from '../three/vfx';

interface CharacterPreviewProps {
  characterId: CharacterId;
  className?: string;
  /** 一個像素放大幾倍（越大越像素化） */
  pixelScale?: number;
}

interface Shown {
  id: CharacterId;
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
}

/**
 * 角色預覽：在主畫面 / 選角畫面循環播放法師的招牌舞步。
 * 跟戰鬥畫面一樣經過像素化 + 限色抖色，切換角色時下載好才換上。
 */
export function CharacterPreview({ characterId, className, pixelScale = 3 }: CharacterPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const wantRef = useRef(characterId);
  wantRef.current = characterId;
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'low-power' });
    } catch {
      return;
    }
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.debug.checkShaderErrors = import.meta.env.DEV;
    renderer.domElement.className = 'char-preview-canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
    camera.position.set(0, 1.25, 6.2);
    camera.lookAt(0, 0.95, 0);

    scene.add(new THREE.HemisphereLight(0xc9d8ff, 0x2a1a10, 1.4));
    const key = new THREE.DirectionalLight(0xfff1d8, 2.4);
    key.position.set(2.5, 4, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x8fb4ff, 1.6);
    rim.position.set(-3, 2.5, -2.5);
    scene.add(rim);

    // 腳下的聚光圈
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(1.15, 40),
      new THREE.MeshBasicMaterial({ color: 0x241a33 })
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(getCharacter(wantRef.current).color) });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.08, 1.16, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.005;
    scene.add(ring);

    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    renderPass.clearAlpha = 0;
    composer.addPass(renderPass);
    composer.addPass(new OutputPass());
    const retro = new ShaderPass(RetroShader);
    retro.clear = true;
    composer.addPass(retro);

    let shown: Shown | null = null;
    let loadingId: CharacterId | null = null;
    let disposed = false;

    const swapTo = (id: CharacterId) => {
      loadingId = id;
      setLoading(true);
      loadCharacterTemplate(id)
        .then((gltf) => {
          if (disposed || wantRef.current !== id) return;
          const model = cloneSkinned(gltf.scene);
          model.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
          });
          model.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(model);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          const s = 1.9 / (size.y > 0.2 ? size.y : 1.74);
          model.scale.setScalar(s);
          model.position.set(-center.x * s, -box.min.y * s, -center.z * s);
          const root = new THREE.Group();
          root.add(model);
          const mixer = new THREE.AnimationMixer(model);
          const c = getCharacter(id);
          const clip = gltf.animations.find((a) => a.name === c.clip) ?? gltf.animations[0];
          if (clip) mixer.clipAction(clip).play();
          if (shown) {
            shown.mixer.stopAllAction();
            scene.remove(shown.root);
          }
          shown = { id, root, mixer };
          scene.add(root);
          ringMat.color.set(c.color);
          setLoading(false);
        })
        .catch((err) => console.warn('[CharacterPreview] 載入失敗', err))
        .finally(() => {
          if (loadingId === id) loadingId = null;
        });
    };

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      const ps = Math.max(2, Math.round(pixelScale));
      renderer.setPixelRatio(1 / ps);
      renderer.setSize(w, h, false);
      composer.setPixelRatio(1 / ps);
      composer.setSize(w, h);
      retro.uniforms.uResolution.value.set(Math.round(w / ps), Math.round(h / ps));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const want = wantRef.current;
      if ((!shown || shown.id !== want) && loadingId !== want) swapTo(want);
      if (shown) {
        shown.mixer.update(dt);
        shown.root.rotation.y = Math.sin(now * 0.0004) * 0.35;
      }
      composer.render(dt);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      shown?.mixer.stopAllAction();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [pixelScale]);

  return (
    <div ref={hostRef} className={`char-preview ${className ?? ''}`}>
      {loading && <span className="char-preview-loading">載入中……</span>}
    </div>
  );
}
