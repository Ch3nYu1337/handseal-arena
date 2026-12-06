import { useEffect } from 'react';
import { BATTLE_SONGS, OVERWORLD_SONG, TITLE_SONG, battleMusic, sceneMusic } from './chiptune';
import type { BattleSnapshot } from '../types/game';

/**
 * 主選單與冒險地圖配樂：在主選單／選角畫面播放主題曲，進入校園探索時切換為冒險配樂，
 * 進入戰鬥或重看序章時淡出停止。
 */
export function useSceneMusic(
  scene: 'title' | 'select' | 'overworld' | 'battle',
  opts: { active: boolean; enabled: boolean }
) {
  const song =
    !opts.active || !opts.enabled
      ? null
      : scene === 'overworld'
        ? OVERWORLD_SONG
        : scene === 'title' || scene === 'select'
          ? TITLE_SONG
          : null;

  useEffect(() => {
    if (!song) {
      if (sceneMusic.playing) sceneMusic.stop(scene === 'battle' ? 0.55 : 0.7);
      return;
    }
    if (!sceneMusic.playing || sceneMusic.songName !== song.name) {
      sceneMusic.play(song, 1.1);
    }
  }, [song, scene]);

  useEffect(() => () => sceneMusic.stop(0.3), []);
}

/**
 * 戰鬥配樂：開戰時依幕播放（首領進場喊話時先壓低），狂暴時加快、觀戰時悶住，
 * 打贏 / 落敗 / 離開戰鬥畫面時淡出，讓勝利與 GAME OVER 音效乾淨地出來。
 */
export function useBattleMusic(b: BattleSnapshot, opts: { active: boolean; enabled: boolean }) {
  const want = opts.active && opts.enabled && b.phase === 'fighting';

  useEffect(() => {
    if (!want) {
      if (battleMusic.playing) battleMusic.stop(b.phase === 'defeat' ? 0.35 : 0.9);
      return;
    }
    const song = BATTLE_SONGS[b.bossIndex] ?? BATTLE_SONGS[0];
    if (!battleMusic.playing || battleMusic.songName !== song.name) {
      battleMusic.play(song, 1.6);
      // 首領進場的「校方欺我太甚……再拔一獎！」要聽得清楚
      battleMusic.duck(3.6, 0.3);
      battleMusic.setTempo(b.bossEnraged ? 1.08 : 1);
    }
    // b.phase / b.bossEnraged 只影響進入時的狀態
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, b.bossIndex]);

  useEffect(() => {
    battleMusic.setTempo(b.bossEnraged ? 1.08 : 1);
  }, [b.bossEnraged]);

  useEffect(() => {
    battleMusic.setMuffled(b.playerDown);
  }, [b.playerDown]);

  useEffect(() => () => battleMusic.stop(0.3), []);
}
