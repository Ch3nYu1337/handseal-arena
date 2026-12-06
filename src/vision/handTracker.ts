import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { LandmarkPoint, SealId } from '../types/game';
import { SEALS } from '../data/grimoire';
import {
  DualHandPartingTracker,
  GestureTemporalFilter,
  classifyHandLandmarks,
  type ClassificationResult,
} from './handClassifier';

export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

let landmarkerPromise: Promise<HandLandmarker> | null = null;
const temporalFilter = new GestureTemporalFilter();
const partingTracker = new DualHandPartingTracker();

/** 手掌移動超過此速度（每秒手掌長）時不累積結印進度 —— 畫圈、揮手都不能結印 */
export const SEAL_MOVE_LIMIT = 2.4;
/** 同一手印要再結一次，必須先放開（該手印消失）至少這麼久 */
const SAME_SEAL_RELEASE_MS = 220;

interface PalmSample {
  x: number;
  y: number;
  t: number;
  speed: number;
}
let palmSamples: PalmSample[] = [];

/** 每隻手掌心（landmark 9）的 EMA 平滑速度，以手掌長正規化，與鏡頭距離無關 */
function updatePalmSpeeds(hands: LandmarkPoint[][], nowMs: number): number[] {
  if (hands.length !== palmSamples.length) {
    // 手的數量變了（索引可能錯位）：重新取樣，避免一幀的假速度
    palmSamples = hands.map((h) => ({ x: h[9].x, y: h[9].y, t: nowMs, speed: 0 }));
    return palmSamples.map(() => 0);
  }
  return hands.map((h, i) => {
    const prev = palmSamples[i];
    const scale = Math.max(0.04, Math.hypot(h[0].x - h[9].x, h[0].y - h[9].y));
    const dtSec = Math.max(0.008, (nowMs - prev.t) / 1000);
    const inst = dtSec > 0.25 ? 0 : Math.hypot(h[9].x - prev.x, h[9].y - prev.y) / scale / dtSec;
    const speed = prev.speed * 0.6 + inst * 0.4;
    palmSamples[i] = { x: h[9].x, y: h[9].y, t: nowMs, speed };
    return speed;
  });
}

export async function getHandLandmarker(): Promise<HandLandmarker> {
  if (landmarkerPromise) return landmarkerPromise;

  landmarkerPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('./mediapipe/wasm');
    const commonOpts = {
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.62,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    };
    try {
      return await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: './mediapipe/hand_landmarker.task',
          delegate: 'GPU',
        },
        ...commonOpts,
      });
    } catch {
      return await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: './mediapipe/hand_landmarker.task',
          delegate: 'CPU',
        },
        ...commonOpts,
      });
    }
  })().catch((err) => {
    landmarkerPromise = null;
    throw err;
  });

  return landmarkerPromise;
}

/** 辨識器壞掉（例如 GPU context 遺失、連續丟錯）時關閉舊實例，下次 getHandLandmarker() 會重建 */
export function resetHandLandmarker() {
  const prev = landmarkerPromise;
  landmarkerPromise = null;
  prev
    ?.then((lm) => {
      try {
        lm.close();
      } catch {
        // already broken
      }
    })
    .catch(() => undefined);
}

export interface SealStabilityState {
  candidate: SealId | null;
  candidateSinceMs: number;
  lastSeenCandidateMs: number;
  lastLockedSeal: SealId | null;
  lastLockedAtMs: number;
  releasedSinceLock: boolean;
  /** 上一個鎖定的手印從何時開始「不在」；持續 SAME_SEAL_RELEASE_MS 才算真正放開 */
  lockedAbsentSinceMs: number;
}

export function createStabilityState(): SealStabilityState {
  temporalFilter.reset();
  partingTracker.reset();
  palmSamples = [];
  return {
    candidate: null,
    candidateSinceMs: 0,
    lastSeenCandidateMs: 0,
    lastLockedSeal: null,
    lastLockedAtMs: 0,
    releasedSinceLock: true,
    lockedAbsentSinceMs: 0,
  };
}

/** Clears any stale arming state when a new seal locks in so finishing seal #3 never misfires */
export function resetPartingGesture() {
  partingTracker.reset();
}

export interface StabilityTickResult {
  lockedSeal: SealId | null;
  holdProgress: number;
}

/**
 * Prevents accidental transition misfires with a 95ms dropout grace window
 * so a single blurry frame never resets your lock progress!
 */
export function tickSealStability(
  state: SealStabilityState,
  classification: ClassificationResult,
  nowMs: number,
  holdMs: number
): StabilityTickResult {
  const rawSeal =
    classification.releasing || classification.partingTriggered || classification.partingProgress > 0.28
      ? null
      : classification.seal;
  const confident = Boolean(rawSeal) && classification.confidence >= 0.65;
  const seal = confident ? rawSeal : null;

  // 「放開」判定：上一個鎖定的手印必須持續消失 SAME_SEAL_RELEASE_MS 以上，
  // 不再因為一兩幀的動態模糊就算放開（舊版畫圈時會因此一直重複結同一印）
  if (state.lastLockedSeal && !state.releasedSinceLock) {
    if (seal === state.lastLockedSeal) {
      state.lockedAbsentSinceMs = 0;
    } else {
      if (state.lockedAbsentSinceMs === 0) state.lockedAbsentSinceMs = nowMs;
      if (nowMs - state.lockedAbsentSinceMs >= SAME_SEAL_RELEASE_MS) state.releasedSinceLock = true;
    }
  }

  if (!seal) {
    // Grace window: tolerate tiny <=95ms frame dropouts before clearing candidate
    if (state.candidate && nowMs - state.lastSeenCandidateMs < 95) {
      const held = state.lastSeenCandidateMs - state.candidateSinceMs;
      return { lockedSeal: null, holdProgress: Math.min(0.95, held / Math.max(120, holdMs)) };
    }
    state.candidate = null;
    state.candidateSinceMs = 0;
    return { lockedSeal: null, holdProgress: 0 };
  }

  state.lastSeenCandidateMs = nowMs;

  if (seal !== state.candidate) {
    state.candidate = seal;
    state.candidateSinceMs = nowMs;
    return { lockedSeal: null, holdProgress: 0 };
  }

  // 同一手印：一定要先放開才能再結（不再有「按住 620ms 自動連發」）
  if (!state.releasedSinceLock && seal === state.lastLockedSeal) {
    state.candidateSinceMs = nowMs;
    return { lockedSeal: null, holdProgress: 0 };
  }

  // 手在移動（畫圈、揮手）：不累積進度，必須把手停穩
  if (classification.handSpeed > SEAL_MOVE_LIMIT) {
    state.candidateSinceMs = nowMs;
    return { lockedSeal: null, holdProgress: 0 };
  }

  const elapsedSinceLock = nowMs - state.lastLockedAtMs;
  const held = nowMs - state.candidateSinceMs;
  const progress = Math.min(1, held / Math.max(120, holdMs));

  if (held >= holdMs && elapsedSinceLock >= 260) {
    state.lastLockedSeal = seal;
    state.lastLockedAtMs = nowMs;
    state.releasedSinceLock = false;
    state.lockedAbsentSinceMs = 0;
    state.candidateSinceMs = nowMs;
    return { lockedSeal: seal, holdProgress: 1 };
  }

  return { lockedSeal: null, holdProgress: progress };
}

export function classifyTrackedHands(
  landmarks: LandmarkPoint[][],
  worldLandmarks: LandmarkPoint[][],
  nowMs: number
): { landmarks: LandmarkPoint[][]; classification: ClassificationResult } {
  const raw = classifyHandLandmarks(landmarks, worldLandmarks);
  const speeds = updatePalmSpeeds(landmarks, nowMs);
  raw.handSpeed = speeds[raw.primaryIndex] ?? 0;
  const parting = partingTracker.update(landmarks, nowMs);
  raw.partingArmed = parting.armed;
  raw.partingProgress = parting.progress;
  raw.partingTriggered = parting.triggered;
  raw.releasing = parting.triggered || (parting.armed && parting.progress > 0.22);
  const classification = temporalFilter.push(raw);
  return { landmarks, classification };
}

export function detectFrame(
  landmarker: HandLandmarker,
  video: HTMLVideoElement,
  nowMs: number
): { landmarks: LandmarkPoint[][]; classification: ClassificationResult } {
  const res = landmarker.detectForVideo(video, nowMs);

  // Pair image landmarks with 3D worldLandmarks and sort deterministically by wrist X
  // so left & right 3D hands NEVER swap/teleport between frames!
  const paired = (res.landmarks || []).map((hand, idx) => ({
    img: hand.map((p) => ({ x: p.x, y: p.y, z: p.z })),
    world: res.worldLandmarks?.[idx]?.map((p) => ({ x: p.x, y: p.y, z: p.z })),
  }));
  paired.sort((a, b) => (a.img[0]?.x ?? 0) - (b.img[0]?.x ?? 0));

  const landmarks = paired.map((p) => p.img);
  const worldLandmarks = paired.map((p) => p.world || p.img);
  return classifyTrackedHands(landmarks, worldLandmarks, nowMs);
}

export function drawHandSkeletonOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  landmarks: LandmarkPoint[][],
  detectedSeal: SealId | null,
  holdProgress: number,
  dualHandReady: boolean,
  isSimulated = false
): void {
  ctx.clearRect(0, 0, width, height);
  if (!landmarks || landmarks.length === 0) return;

  const accent = dualHandReady
    ? '#5b9bff'
    : detectedSeal
      ? SEALS[detectedSeal].color
      : '#a3a3a3';

  for (const hand of landmarks) {
    if (hand.length < 21) continue;

    const px = (pt: LandmarkPoint) => (1 - pt.x) * width;
    const py = (pt: LandmarkPoint) => pt.y * height;

    if (isSimulated) {
      ctx.save();
      ctx.fillStyle = `${accent}26`;
      ctx.beginPath();
      for (const idx of [0, 1, 2, 5, 9, 13, 17]) {
        const x = px(hand[idx]);
        const y = py(hand[idx]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = `${accent}44`;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(px(hand[a]), py(hand[a]));
        ctx.lineTo(px(hand[b]), py(hand[b]));
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 8;

    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.moveTo(px(hand[a]), py(hand[a]));
      ctx.lineTo(px(hand[b]), py(hand[b]));
    }
    ctx.stroke();

    for (let i = 0; i < hand.length; i++) {
      const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
      const x = px(hand[i]);
      const y = py(hand[i]);
      ctx.beginPath();
      ctx.arc(x, y, isTip ? 4.2 : 2.4, 0, Math.PI * 2);
      ctx.fillStyle = isTip ? '#ffffff' : accent;
      ctx.fill();
      if (isTip) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    const cx = px(hand[9]);
    const cy = py(hand[9]);
    if (detectedSeal && holdProgress > 0.05) {
      const r = 22;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * holdProgress);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.font = '600 13px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(SEALS[detectedSeal].kanji, cx, cy);
    }
    ctx.restore();
  }
}
