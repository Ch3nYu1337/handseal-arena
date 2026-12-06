import type { FingerStates, LandmarkPoint, SealId } from '../types/game';

export type SimPoseId = 'relaxed' | 'custom' | SealId;

export interface SimComboPreset {
  id: string;
  label: string;
  seals: SealId[];
  color: string;
}

export const SIM_COMBO_PRESETS: SimComboPreset[] = [
  { id: 'ult', label: '禁術・天元破', seals: ['fire', 'water', 'thunder'], color: '#5b9bff' },
  { id: 'vaporize', label: '蒼炎蒸發彈', seals: ['fire', 'fire', 'water'], color: '#1d5fbf' },
  { id: 'overload', label: '超載雷火轟', seals: ['fire', 'fire', 'thunder'], color: '#d94826' },
  { id: 'electro', label: '感電連鎖雷', seals: ['water', 'water', 'thunder'], color: '#c98a00' },
  { id: 'aegis', label: '聖泉鏡盾', seals: ['water', 'water', 'earth'], color: '#2e7d5b' },
  { id: 'inferno', label: '極意・真炎', seals: ['fire', 'fire', 'fire'], color: '#d94826' },
  { id: 'tsunami', label: '極意・真水', seals: ['water', 'water', 'water'], color: '#1d5fbf' },
  { id: 'tempest', label: '極意・真雷', seals: ['thunder', 'thunder', 'thunder'], color: '#c98a00' },
];

interface FingerShape {
  curl: number;
  spread: number;
  lenScale: number;
}

interface PoseParams {
  thumbOut: number;
  index: FingerShape;
  middle: FingerShape;
  ring: FingerShape;
  pinky: FingerShape;
  tiltZ: number;
}

const POSE_PARAMS: Record<SimPoseId, PoseParams> = {
  fire: {
    thumbOut: 1.0,
    index: { curl: 0.0, spread: 0.14, lenScale: 0.96 },
    middle: { curl: 0.0, spread: 0.02, lenScale: 1.05 },
    ring: { curl: 0.0, spread: -0.09, lenScale: 0.97 },
    pinky: { curl: 0.0, spread: -0.2, lenScale: 0.8 },
    tiltZ: 0,
  },
  water: {
    thumbOut: 0.12,
    index: { curl: 0.0, spread: 0.19, lenScale: 0.98 },
    middle: { curl: 0.0, spread: -0.15, lenScale: 1.05 },
    ring: { curl: 1.0, spread: -0.02, lenScale: 0.95 },
    pinky: { curl: 1.0, spread: -0.05, lenScale: 0.78 },
    tiltZ: 0.03,
  },
  thunder: {
    thumbOut: 0.1,
    index: { curl: 0.0, spread: 0.02, lenScale: 1.02 },
    middle: { curl: 1.0, spread: 0.0, lenScale: 1.02 },
    ring: { curl: 1.0, spread: -0.02, lenScale: 0.95 },
    pinky: { curl: 1.0, spread: -0.04, lenScale: 0.78 },
    tiltZ: -0.02,
  },
  earth: {
    thumbOut: 0.05,
    index: { curl: 1.0, spread: 0.02, lenScale: 0.95 },
    middle: { curl: 1.0, spread: 0.0, lenScale: 1.02 },
    ring: { curl: 1.0, spread: -0.02, lenScale: 0.95 },
    pinky: { curl: 1.0, spread: -0.04, lenScale: 0.78 },
    tiltZ: 0.04,
  },
  // Half-curled neutral hand: cleanly below extension thresholds & above fist thresholds -> seal === null
  relaxed: {
    thumbOut: 0.35,
    index: { curl: 0.72, spread: 0.05, lenScale: 0.96 },
    middle: { curl: 0.74, spread: 0.0, lenScale: 1.04 },
    ring: { curl: 0.76, spread: -0.04, lenScale: 0.96 },
    pinky: { curl: 0.78, spread: -0.08, lenScale: 0.8 },
    tiltZ: 0.02,
  },
  custom: {
    thumbOut: 0.35,
    index: { curl: 0.72, spread: 0.05, lenScale: 0.96 },
    middle: { curl: 0.74, spread: 0.0, lenScale: 1.04 },
    ring: { curl: 0.76, spread: -0.04, lenScale: 0.96 },
    pinky: { curl: 0.78, spread: -0.08, lenScale: 0.8 },
    tiltZ: 0.02,
  },
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerpShape(a: FingerShape, b: FingerShape, t: number): FingerShape {
  return {
    curl: lerp(a.curl, b.curl, t),
    spread: lerp(a.spread, b.spread, t),
    lenScale: lerp(a.lenScale, b.lenScale, t),
  };
}

function lerpPose(a: PoseParams, b: PoseParams, t: number): PoseParams {
  return {
    thumbOut: lerp(a.thumbOut, b.thumbOut, t),
    index: lerpShape(a.index, b.index, t),
    middle: lerpShape(a.middle, b.middle, t),
    ring: lerpShape(a.ring, b.ring, t),
    pinky: lerpShape(a.pinky, b.pinky, t),
    tiltZ: lerp(a.tiltZ, b.tiltZ, t),
  };
}

/**
 * Generates 21 MediaPipe-compatible normalized landmarks for one simulated hand.
 * `side = +1` is the screen-right hand (center X < 0.5 in raw unmirrored coordinates);
 * `side = -1` is the screen-left hand (center X > 0.5).
 */
function buildSingleHandLandmarks(
  cx: number,
  cy: number,
  side: 1 | -1,
  pose: PoseParams,
  scale = 1
): LandmarkPoint[] {
  const pts: LandmarkPoint[] = new Array(21);
  const palmH = 0.145 * scale;
  const palmW = 0.095 * scale;

  // 0: Wrist
  const wrist: LandmarkPoint = { x: cx, y: cy + palmH * 1.08, z: 0.02 };
  pts[0] = wrist;

  // Thumb (1..4): extends toward center (`+side` in raw image X) when thumbOut -> 1
  const tOpen = pose.thumbOut;
  const tDir = side;
  pts[1] = { x: cx + tDir * palmW * 0.42, y: cy + palmH * 0.72, z: -0.01 };
  pts[2] = {
    x: cx + tDir * palmW * lerp(0.54, 0.78, tOpen),
    y: cy + palmH * lerp(0.45, 0.36, tOpen),
    z: lerp(-0.04, -0.02, tOpen),
  };
  pts[3] = {
    x: cx + tDir * palmW * lerp(0.32, 1.05, tOpen),
    y: cy + palmH * lerp(0.28, 0.06, tOpen),
    z: lerp(-0.07, -0.025, tOpen),
  };
  pts[4] = {
    x: cx + tDir * palmW * lerp(0.05, 1.28, tOpen),
    y: cy + palmH * lerp(0.22, -0.22, tOpen),
    z: lerp(-0.09, -0.03, tOpen),
  };

  // 4 main fingers (Index=5..8, Middle=9..12, Ring=13..16, Pinky=17..20)
  const fingerDefs: Array<{ baseIdx: number; xFrac: number; yFrac: number; shape: FingerShape }> = [
    { baseIdx: 5, xFrac: 0.36, yFrac: 0.04, shape: pose.index },
    { baseIdx: 9, xFrac: 0.1, yFrac: 0.0, shape: pose.middle },
    { baseIdx: 13, xFrac: -0.17, yFrac: 0.04, shape: pose.ring },
    { baseIdx: 17, xFrac: -0.43, yFrac: 0.12, shape: pose.pinky },
  ];

  for (const f of fingerDefs) {
    const mcpX = cx + side * palmW * f.xFrac;
    const mcpY = cy + palmH * f.yFrac;
    const mcpZ = pose.tiltZ * 0.25;
    pts[f.baseIdx] = { x: mcpX, y: mcpY, z: mcpZ };

    const seg1 = 0.068 * scale * f.shape.lenScale;
    const seg2 = 0.048 * scale * f.shape.lenScale;
    const seg3 = 0.038 * scale * f.shape.lenScale;

    // Bend angle from straight-up (-Y): 0 = straight up, PI*1.05 = tightly curled into palm
    const a1 = f.shape.curl * 1.15;
    const a2 = f.shape.curl * 2.25;
    const a3 = f.shape.curl * 3.1;
    const spreadDx = side * f.shape.spread * (1 - f.shape.curl * 0.85);

    const stepVec = (len: number, ang: number, latRatio: number): LandmarkPoint => ({
      x: spreadDx * len * latRatio,
      y: -Math.cos(ang) * len,
      z: -Math.sin(ang) * len,
    });

    const d1 = stepVec(seg1, a1, 1.0);
    const pip: LandmarkPoint = { x: mcpX + d1.x, y: mcpY + d1.y, z: mcpZ + d1.z };
    const d2 = stepVec(seg2, a2, 0.85);
    const dip: LandmarkPoint = { x: pip.x + d2.x, y: pip.y + d2.y, z: pip.z + d2.z };
    const d3 = stepVec(seg3, a3, 0.7);
    const tip: LandmarkPoint = { x: dip.x + d3.x, y: dip.y + d3.y, z: dip.z + d3.z };

    pts[f.baseIdx + 1] = pip;
    pts[f.baseIdx + 2] = dip;
    pts[f.baseIdx + 3] = tip;
  }

  return pts;
}

export interface SimStepResult {
  landmarks: LandmarkPoint[][];
  pose: SimPoseId;
  handCount: 1 | 2;
  partingActive: boolean;
  comboActive: boolean;
  comboLabel: string | null;
}

type ComboPhase =
  | { kind: 'idle' }
  | { kind: 'parting'; startedAt: number }
  | {
      kind: 'combo';
      label: string;
      steps: Array<{ pose: SimPoseId; durationMs: number }>;
      stepIndex: number;
      stepStartedAt: number;
      finishParting: boolean;
    };

/**
 * Stateful 60fps virtual webcam hand-pose generator.
 * Smoothly morphs between 21-point 3D hand poses and plays scripted dual-hand
 * parting launches or full 3-seal attack combos through the real classifier.
 */
export class HandSimulator {
  private targetPose: SimPoseId = 'relaxed';
  private customParams: PoseParams = { ...POSE_PARAMS.relaxed };
  private fromParams: PoseParams = { ...POSE_PARAMS.relaxed };
  private currentParams: PoseParams = { ...POSE_PARAMS.relaxed };
  private morphStartMs = 0;
  private morphDurationMs = 95;
  private handCount: 1 | 2 = 2;
  private offsetX = 0;
  private offsetY = 0;
  private action: ComboPhase = { kind: 'idle' };

  get pose(): SimPoseId {
    return this.targetPose;
  }

  get hands(): 1 | 2 {
    return this.handCount;
  }

  get isBusy(): boolean {
    return this.action.kind !== 'idle';
  }

  getFingerStates(): FingerStates {
    const p = this.targetPose === 'custom' ? this.customParams : POSE_PARAMS[this.targetPose];
    return {
      thumb: p.thumbOut > 0.55,
      index: p.index.curl < 0.35,
      middle: p.middle.curl < 0.35,
      ring: p.ring.curl < 0.35,
      pinky: p.pinky.curl < 0.35,
    };
  }

  setHandCount(count: 1 | 2) {
    this.handCount = count;
  }

  setPointerOffset(nx: number, ny: number) {
    // Clamp gently so hands stay inside frame and palm speed remains well under SEAL_MOVE_LIMIT
    this.offsetX = clamp(nx, -0.14, 0.14);
    this.offsetY = clamp(ny, -0.14, 0.14);
  }

  setCustomFingers(fingers: FingerStates, nowMs = performance.now()) {
    this.action = { kind: 'idle' };
    this.customParams = {
      thumbOut: fingers.thumb ? 1.0 : 0.08,
      index: { curl: fingers.index ? 0.0 : 1.0, spread: fingers.index && fingers.middle ? 0.16 : 0.08, lenScale: 0.98 },
      middle: { curl: fingers.middle ? 0.0 : 1.0, spread: fingers.index && fingers.middle ? -0.12 : 0.0, lenScale: 1.04 },
      ring: { curl: fingers.ring ? 0.0 : 1.0, spread: -0.06, lenScale: 0.97 },
      pinky: { curl: fingers.pinky ? 0.0 : 1.0, spread: -0.16, lenScale: 0.8 },
      tiltZ: 0.02,
    };
    this.fromParams = { ...this.currentParams };
    this.targetPose = 'custom';
    this.morphStartMs = nowMs;
    this.morphDurationMs = 90;
  }

  setPose(pose: SimPoseId, nowMs = performance.now(), cancelAction = true) {
    if (cancelAction) this.action = { kind: 'idle' };
    if (pose === this.targetPose && pose !== 'custom') return;
    this.fromParams = { ...this.currentParams };
    this.targetPose = pose;
    this.morphStartMs = nowMs;
    this.morphDurationMs = 90;
  }

  triggerParting(nowMs = performance.now()) {
    this.handCount = 2;
    this.action = { kind: 'parting', startedAt: nowMs };
  }

  /**
   * Poses the virtual hands sequentially through a spell recipe's seals
   * (inserting a brief release between identical consecutive seals),
   * then performs the dual-hand center-to-outward parting cast.
   */
  playCombo(preset: SimComboPreset, holdMs: number, nowMs = performance.now()) {
    this.handCount = 2;
    const sealHold = Math.max(holdMs + 110, 340);
    const steps: Array<{ pose: SimPoseId; durationMs: number }> = [];
    preset.seals.forEach((seal, idx) => {
      const prev = idx > 0 ? preset.seals[idx - 1] : null;
      if (prev === seal) {
        // Exceed SAME_SEAL_RELEASE_MS (220ms) + 5-frame temporal smoother flush
        steps.push({ pose: 'relaxed', durationMs: 280 });
      }
      steps.push({ pose: seal, durationMs: sealHold });
    });

    this.action = {
      kind: 'combo',
      label: preset.label,
      steps,
      stepIndex: 0,
      stepStartedAt: nowMs,
      finishParting: true,
    };
    this.setPose(steps[0].pose, nowMs, false);
  }

  reset(nowMs = performance.now()) {
    this.action = { kind: 'idle' };
    this.offsetX = 0;
    this.offsetY = 0;
    this.setPose('relaxed', nowMs, true);
  }

  tick(nowMs: number): SimStepResult {
    // Advance scripted combo / parting sequence
    if (this.action.kind === 'combo') {
      const step = this.action.steps[this.action.stepIndex];
      if (!step) {
        this.action = { kind: 'idle' };
      } else if (nowMs - this.action.stepStartedAt >= step.durationMs) {
        const nextIdx = this.action.stepIndex + 1;
        if (nextIdx < this.action.steps.length) {
          this.action.stepIndex = nextIdx;
          this.action.stepStartedAt = nowMs;
          this.setPose(this.action.steps[nextIdx].pose, nowMs, false);
        } else if (this.action.finishParting) {
          this.setPose('fire', nowMs, false);
          this.action = { kind: 'parting', startedAt: nowMs };
        } else {
          this.action = { kind: 'idle' };
        }
      }
    }

    // Compute hand positions (with gentle breathing or parting sweep)
    const tSec = nowMs / 1000;
    const bobY = Math.sin(tSec * 2.1) * 0.008;
    const baseCy = 0.56 + this.offsetY + bobY;
    let leftX = 0.34 + this.offsetX;
    let rightX = 0.66 + this.offsetX;

    let partingActive = false;
    if (this.action.kind === 'parting') {
      partingActive = true;
      const elapsed = nowMs - this.action.startedAt;
      // 0..110ms: gather to center (0.435 / 0.565)
      // 110..210ms: dwell still at center so DualHandPartingTracker arms cleanly (DWELL_MS=30ms)
      // 210..560ms: sweep outward to 0.16 / 0.84 so DualHandPartingTracker fires
      // 560..760ms: settle smoothly back to resting width
      if (elapsed < 110) {
        const k = elapsed / 110;
        leftX = lerp(0.34, 0.435, k) + this.offsetX * 0.4;
        rightX = lerp(0.66, 0.565, k) + this.offsetX * 0.4;
      } else if (elapsed < 220) {
        leftX = 0.435 + this.offsetX * 0.4;
        rightX = 0.565 + this.offsetX * 0.4;
      } else if (elapsed < 560) {
        const k = clamp((elapsed - 220) / 340, 0, 1);
        const ease = 1 - Math.pow(1 - k, 2);
        leftX = lerp(0.435, 0.15, ease);
        rightX = lerp(0.565, 0.85, ease);
      } else if (elapsed < 760) {
        const k = clamp((elapsed - 560) / 200, 0, 1);
        leftX = lerp(0.15, 0.34 + this.offsetX, k);
        rightX = lerp(0.85, 0.66 + this.offsetX, k);
      } else {
        this.action = { kind: 'idle' };
        this.setPose('relaxed', nowMs, false);
        partingActive = false;
      }
    }

    // Smoothly interpolate finger pose
    const targetParams = this.targetPose === 'custom' ? this.customParams : POSE_PARAMS[this.targetPose];
    const morphT = clamp((nowMs - this.morphStartMs) / Math.max(1, this.morphDurationMs), 0, 1);
    const smoothT = morphT * morphT * (3 - 2 * morphT);
    this.currentParams = lerpPose(this.fromParams, targetParams, smoothT);

    const landmarks: LandmarkPoint[][] =
      this.handCount === 2
        ? [
            buildSingleHandLandmarks(clamp(leftX, 0.08, 0.48), baseCy, 1, this.currentParams),
            buildSingleHandLandmarks(clamp(rightX, 0.52, 0.92), baseCy, -1, this.currentParams),
          ]
        : [buildSingleHandLandmarks(clamp(0.5 + this.offsetX, 0.15, 0.85), baseCy, 1, this.currentParams)];

    return {
      landmarks,
      pose: this.targetPose,
      handCount: this.handCount,
      partingActive,
      comboActive: this.action.kind === 'combo',
      comboLabel: this.action.kind === 'combo' ? this.action.label : null,
    };
  }
}
