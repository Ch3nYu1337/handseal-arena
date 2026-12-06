import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { buildCustomGlbBossRig, loadPrivateBossGltf, type CustomBossRig3D } from '../three/bossLoader';
import { RetroShader } from '../three/vfx';

/**
 * 主頁面 3D 背景：使用真實 3D 模型（boss.glb — 王育文）站在畢典講台上，
 * 在動畫 0.55s–1.56s（獎狀即將撕開前夕）之間來回拉扯猶豫、蠢蠢欲動。
 */
export function TitleStageBackdrop() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
    } catch {
      return;
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.className = 'title-stage-canvas';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090710);
    scene.fog = new THREE.FogExp2(0x090710, 0.048);

    const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 60);
    // 稍微偏左構圖，讓王同學與講台穩穩落在畫面正中央偏微右（避開左側選單與右側法師）
    camera.position.set(-0.35, 3.15, 11.2);
    camera.lookAt(0.15, 2.35, 0);

    // 禮堂燈光配置
    scene.add(new THREE.HemisphereLight(0xd8c8ff, 0x201318, 0.9));

    const spot = new THREE.SpotLight(0xffe8b5, 75, 28, Math.PI / 5.2, 0.55, 1.3);
    spot.position.set(0.4, 9.2, 4.2);
    spot.target.position.set(0, 2.4, 0);
    scene.add(spot);
    scene.add(spot.target);

    const key = new THREE.DirectionalLight(0xfff1d6, 1.5);
    key.position.set(2.8, 5.2, 5.0);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x7aa2ff, 1.25);
    rim.position.set(-4.2, 4.0, -3.5);
    scene.add(rim);

    // === 禮堂舞台 ===
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    // 舞台木地板
    const stageFloor = new THREE.Mesh(
      new THREE.BoxGeometry(24, 0.6, 10),
      new THREE.MeshStandardMaterial({ color: 0x261816, roughness: 0.78, metalness: 0.08 })
    );
    stageFloor.position.set(0, -0.3, -0.5);
    stageGroup.add(stageFloor);

    // 舞台前緣金邊
    const stageTrim = new THREE.Mesh(
      new THREE.BoxGeometry(24, 0.12, 0.18),
      new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.35, metalness: 0.6 })
    );
    stageTrim.position.set(0, 0.02, 4.45);
    stageGroup.add(stageTrim);

    // 後方暗紅色折疊布幕
    const curtainMat = new THREE.MeshStandardMaterial({ color: 0x45111e, roughness: 0.9 });
    for (let i = -9; i <= 9; i++) {
      const fold = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.52, 11, 10), curtainMat);
      fold.position.set(i * 0.92, 5.2, -3.2 + (i % 2 === 0 ? 0.16 : -0.1));
      stageGroup.add(fold);
    }

    // 上方「畢業典禮」橫幅底板
    const bannerMat = new THREE.MeshStandardMaterial({ color: 0x6e1726, roughness: 0.75 });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.9, 0.12), bannerMat);
    banner.position.set(0, 5.75, -2.55);
    stageGroup.add(banner);
    const bannerBorder = new THREE.Mesh(
      new THREE.BoxGeometry(7.35, 1.02, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xc99a3b, roughness: 0.4, metalness: 0.5 })
    );
    bannerBorder.position.set(0, 5.75, -2.58);
    stageGroup.add(bannerBorder);

    // === 講台（Podium）===
    const podiumGroup = new THREE.Group();
    podiumGroup.position.set(0, 0, 0.95);
    stageGroup.add(podiumGroup);

    const woodDark = new THREE.MeshStandardMaterial({ color: 0x472817, roughness: 0.65, metalness: 0.05 });
    const woodTop = new THREE.MeshStandardMaterial({ color: 0x633a22, roughness: 0.55, metalness: 0.08 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe2b34c, roughness: 0.35, metalness: 0.65 });

    // 講台主體（高度 1.95，剛好遮住下半身，完整露出上身、雙手與獎狀）
    const podiumBody = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.85, 0.88), woodDark);
    podiumBody.position.set(0, 0.925, 0);
    podiumGroup.add(podiumBody);

    // 講台斜面桌面
    const podiumDeck = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.16, 1.08), woodTop);
    podiumDeck.position.set(0, 1.9, 0.02);
    podiumDeck.rotation.x = 0.08;
    podiumGroup.add(podiumDeck);

    // 講台正面校徽金框裝飾
    const emblem = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 24), goldMat);
    emblem.position.set(0, 1.25, 0.45);
    podiumGroup.add(emblem);

    // 鵝頸麥克風
    const micMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.4, metalness: 0.7 });
    const micStem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.62, 8), micMat);
    micStem.position.set(0.62, 2.22, -0.08);
    micStem.rotation.z = 0.28;
    micStem.rotation.x = -0.18;
    podiumGroup.add(micStem);
    const micHead = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 10), micMat);
    micHead.position.set(0.53, 2.52, -0.14);
    podiumGroup.add(micHead);

    // 聚光燈光柱（半透明柔和光錐）
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffe9b0,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const lightCone = new THREE.Mesh(new THREE.ConeGeometry(2.8, 10, 28, 1, true), coneMat);
    lightCone.position.set(0, 4.9, 0.1);
    stageGroup.add(lightCone);

    // 後處理：像素復古著色器（與遊戲整體視覺一致）
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new OutputPass());
    const retro = new ShaderPass(RetroShader);
    composer.addPass(retro);

    let rig: CustomBossRig3D | null = null;
    let disposed = false;

    loadPrivateBossGltf()
      .then((gltf) => {
        if (disposed) return null;
        return buildCustomGlbBossRig(0, gltf);
      })
      .then((built) => {
        if (!built || disposed) return;
        built.telegraphRing.visible = false;
        built.shieldMesh.visible = false;
        built.root.position.set(0, 0, -0.08);
        built.setAwardClipTime(0.75);
        scene.add(built.root);
        rig = built;
      })
      .catch((err) => console.warn('[TitleStageBackdrop] 載入王同學模型失敗', err));

    const pixelScale = 2;
    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setPixelRatio(1 / pixelScale);
      renderer.setSize(w, h, false);
      composer.setPixelRatio(1 / pixelScale);
      composer.setSize(w, h);
      retro.uniforms.uResolution.value.set(Math.round(w / pixelScale), Math.round(h / pixelScale));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const start = performance.now();
    let raf = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const t = (now - start) / 1000;

      if (rig) {
        // 5.2 秒猶豫循環：在 0.55s–1.56s（快要撕開獎狀但還沒撕斷）之間反覆拉扯、蠢蠢欲動
        const cycle = t % 5.2;
        let clipSec = 0.7;
        let yaw = 0;
        let leanZ = 0;
        let jitterX = 0;

        if (cycle < 1.55) {
          // 慢慢蓄力拉緊獎狀，準備要撕
          const p = cycle / 1.55;
          const ease = p * p * (3 - 2 * p);
          clipSec = 0.62 + ease * 0.915; // 0.62 -> 1.535
          leanZ = ease * 0.1;
          yaw = Math.sin(t * 2.5) * 0.05;
        } else if (cycle < 2.85) {
          // 臨界點！雙手往外拉、獎狀快要裂開但一直抖動猶豫不決（絕不超過 1.565）
          const pulse = (Math.sin((cycle - 1.55) * 9.5) + 1) * 0.5;
          clipSec = 1.525 + pulse * 0.036;
          jitterX = Math.sin(t * 52) * 0.022;
          leanZ = 0.1 + Math.sin(t * 36) * 0.012;
          yaw = Math.sin(t * 14) * 0.04;
        } else if (cycle < 3.65) {
          // 猶豫縮手，把獎狀收回來
          const p = (cycle - 2.85) / 0.8;
          const ease = 1 - Math.pow(1 - p, 2);
          clipSec = 1.54 - ease * 0.96; // 1.54 -> 0.58
          leanZ = (1 - ease) * 0.1;
          yaw = Math.sin(p * Math.PI) * -0.14;
        } else {
          // 在講台上左右張望、蠢蠢欲動
          const p = (cycle - 3.65) / 1.55;
          clipSec = 0.58 + Math.sin(p * Math.PI) * 0.34;
          yaw = Math.sin(p * Math.PI * 2) * 0.22;
          leanZ = Math.sin(p * Math.PI * 2) * 0.03;
        }

        rig.setAwardClipTime(clipSec);
        rig.root.position.set(jitterX, 0, -0.08 + leanZ);
        rig.root.rotation.y = yaw;
      }

      // 聚光燈微弱呼吸感
      coneMat.opacity = 0.048 + Math.sin(t * 1.8) * 0.012;

      composer.render();
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      rig?.mixer?.stopAllAction();
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  return <div ref={hostRef} className="title-stage-backdrop" aria-hidden="true" />;
}
