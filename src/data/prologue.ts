import type { UtSfxName } from '../audio/utSfx';
import type { SceneId } from '../ui/prologueScenes';

/**
 * 開場序章：Undertale 式的「很久以前……」——褐色像素插畫 + 逐字旁白。
 * 交代三幕首領的來由：一位學生的委屈，怎麼變成三道風暴。
 */

export interface PrologueLine {
  text: string;
  /** 這句開始時播放的音效 */
  sfx?: UtSfxName;
}

export interface ProloguePanel {
  scene: SceneId;
  lines: PrologueLine[];
}

export const PROLOGUE: ProloguePanel[] = [
  {
    scene: 'school',
    lines: [
      { text: '每年六月，臺北市的內湖高工，都會舉行畢業典禮。' },
      { text: '禮堂裡，一張張獎狀，記錄著三年來的努力。' },
    ],
  },
  {
    scene: 'student',
    lines: [
      { text: '有一名學生，三年來從不懈怠。' },
      { text: '技能類初選第一，全校唯一的績優保送。' },
    ],
  },
  {
    scene: 'ballot',
    lines: [
      { text: '然而在市長獎的「無記名審查」裡，那個名字消失了。' },
      { text: '沒有人知道是誰投下的票，也沒有人說得出理由。' },
    ],
  },
  {
    scene: 'appeal',
    lines: [
      { text: '申訴書一封接著一封，整整等了三個月。' },
      { text: '換回來的，只有一句——「合乎規定」。', sfx: 'impact' },
    ],
  },
  {
    scene: 'storm',
    lines: [
      { text: '不甘、委屈、憤怒……在胸口越積越深。' },
      { text: '畢業典禮那天，那份情緒，終於有了形體。', sfx: 'battlefall' },
      { text: '怒火化作三道風暴，吞沒了評審會場與大禮堂。', sfx: 'break1' },
    ],
  },
  {
    scene: 'seals',
    lines: [
      { text: '傳說，能平息風暴的，只有古老的「結印術」。' },
      { text: '雙手結出三印，再向兩側划開——魔法便會回應你。', sfx: 'laz' },
    ],
  },
  {
    scene: 'arrival',
    lines: [
      { text: '於是，你來了。' },
      { text: '你的任務，不是打倒誰——' },
      { text: '而是讓被埋沒的真相，重新被看見。' },
    ],
  },
];

/** 時間軸（毫秒） */
export const PROLOGUE_TIMING = {
  fade: 520,
  typeMs: 55,
  holdMs: 1900,
  gapMs: 260,
  titleMs: 3400,
} as const;
