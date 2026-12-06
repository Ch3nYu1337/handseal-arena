import { useEffect } from 'react';
import { CAMPUS_CLUES, hasAllClues, type GameProgression } from '../data/progression';

interface ClueNotebookProps {
  progression: GameProgression;
  onClose: () => void;
}

/**
 * 校園調查筆記：檢視已收集的 4 份內湖高工關鍵線索、剩餘線索提示與真結局／隱藏奧義解鎖狀態。
 */
export function ClueNotebook({ progression, onClose }: ClueNotebookProps) {
  const unlocked = hasAllClues(progression);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'x' || e.key === 'X' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div className="ow-minigame-backdrop" role="dialog" aria-modal="true" aria-label="校園真相調查筆記">
      <div className="ut-box ow-notebook">
        <div className="ow-minigame-head">
          <div>
            <h2>
              * 校園真相調查筆記（{progression.clues.length}/{CAMPUS_CLUES.length}）
            </h2>
            <p className="ow-minigame-sub">
              {unlocked
                ? '★ 四份關鍵證據已齊全！解鎖隱藏終極奧義【真・內湖神威・全獎復權】與第三幕真結局！'
                : '在教室、中庭、實習工廠與選手室收集齊 4 份關鍵證據，即可覺醒隱藏終極奧義與真結局。'}
            </p>
          </div>
          <button type="button" className="hud-btn sm" onClick={onClose}>
            ✕ 關閉
          </button>
        </div>

        <div className="clue-grid">
          {CAMPUS_CLUES.map((clue, idx) => {
            const found = progression.clues.includes(clue.id);
            return (
              <div key={clue.id} className={`clue-card${found ? ' is-found' : ''}`}>
                <div className="clue-card-head">
                  <span className="clue-num">#{idx + 1}</span>
                  <strong>{found ? clue.titleZh : '？？？未尋獲線索'}</strong>
                  <span className="clue-area">{clue.areaZh}</span>
                </div>
                <p className="clue-body">{found ? `* ${clue.summaryZh}` : `* 提示：${clue.hintZh}`}</p>
              </div>
            );
          })}
        </div>

        <div className={`clue-reward-bar${unlocked ? ' is-unlocked' : ''}`}>
          <strong>{unlocked ? '★ 已覺醒：真・內湖神威・全獎復權' : '🔒 全收集獎勵：隱藏終極奧義 ＋ 第三幕真結局'}</strong>
          <span>
            {unlocked
              ? '戰鬥中奧義條滿 100% 或結出三元禁術時，自動施放強化黃金奧義（580 威力・破盾 230・全額護盾＋反彈）！'
              : `還差 ${CAMPUS_CLUES.length - progression.clues.length} 份線索，探索地圖上的閃亮金色文件吧！`}
          </span>
        </div>
      </div>
    </div>
  );
}
