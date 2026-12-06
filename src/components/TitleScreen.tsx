import { useEffect, useState } from 'react';
import { utSfx } from '../audio/utSfx';
import { CHARACTERS, getCharacter, type CharacterId } from '../data/characters';
import { HeartIcon } from '../ui/pixelArt';
import { CharacterPreview } from './CharacterPreview';
import { TitleStageBackdrop } from './TitleStageBackdrop';

export interface UtListItem {
  key: string;
  label: string;
  sub?: string;
  disabled?: boolean;
}

/** Undertale 式選單：↑↓ 移動紅心、Z / Enter 確定、X / Esc 返回；滑鼠也可以點 */
export function UtList({
  items,
  selected,
  onSelect,
  onConfirm,
  onCancel,
  className,
}: {
  items: UtListItem[];
  selected: number;
  onSelect: (i: number) => void;
  onConfirm: (i: number) => void;
  onCancel?: () => void;
  className?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const n = items.length;
      const step = (d: number) => {
        let i = selected;
        for (let k = 0; k < n; k++) {
          i = (i + d + n) % n;
          if (!items[i].disabled) break;
        }
        if (i !== selected) {
          utSfx.play('squeak');
          onSelect(i);
        }
      };
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        step(1);
      } else if ((e.key === 'z' || e.key === 'Z' || e.key === 'Enter' || e.key === ' ') && !e.repeat) {
        e.preventDefault();
        if (items[selected] && !items[selected].disabled) {
          utSfx.play('select');
          onConfirm(selected);
        }
      } else if ((e.key === 'x' || e.key === 'X' || e.key === 'Escape') && onCancel && !e.repeat) {
        e.preventDefault();
        utSfx.play('squeak');
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, selected, onSelect, onConfirm, onCancel]);

  return (
    <div className={`ut-list ${className ?? ''}`} role="menu">
      {items.map((it, i) => (
        <button
          key={it.key}
          type="button"
          role="menuitem"
          className={`ut-list-item ${i === selected ? 'on' : ''}`}
          disabled={it.disabled}
          onPointerEnter={() => {
            if (!it.disabled && i !== selected) onSelect(i);
          }}
          onClick={() => {
            if (it.disabled) return;
            utSfx.play('select');
            onConfirm(i);
          }}
        >
          <span className="ut-list-heart">{i === selected && <HeartIcon size={16} />}</span>
          <span className="ut-list-label">{it.label}</span>
          {it.sub && <span className="ut-list-sub">{it.sub}</span>}
        </button>
      ))}
    </div>
  );
}

interface TitleScreenProps {
  characterId: CharacterId;
  saveSummary: string | null;
  endlessUnlocked: boolean;
  endlessRecord: string | null;
  onAdventure: (fresh: boolean) => void;
  onFreeBattle: () => void;
  onBossRush: () => void;
  onMultiplayer: () => void;
  onSelectCharacter: () => void;
  onPrologue: () => void;
  /** 主畫面的設定 */
  settings: {
    qualityLabel: string;
    onCycleQuality: () => void;
    musicOn: boolean;
    onToggleMusic: () => void;
    muted: boolean;
    onToggleMute: () => void;
    reduceMotion: boolean;
    onToggleReduceMotion: () => void;
    uiScale: number;
    onCycleUiScale: () => void;
    micActive: boolean;
    speechActive: boolean;
    micError: string | null;
    lastTranscript: string;
    onToggleMic: () => void;
  };
}

/** 主畫面：冒險 / 自由挑戰 / 無盡挑戰 / 多人 / 選角 / 序章；右邊是目前法師在跳舞 */
export function TitleScreen({
  characterId,
  saveSummary,
  endlessUnlocked,
  endlessRecord,
  onAdventure,
  onFreeBattle,
  onBossRush,
  onMultiplayer,
  onSelectCharacter,
  onPrologue,
  settings,
}: TitleScreenProps) {
  const [sel, setSel] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmSel, setConfirmSel] = useState(1);
  const ch = getCharacter(characterId);

  const items: Array<UtListItem & { run: () => void }> = [
    saveSummary
      ? { key: 'continue', label: '繼續冒險', sub: saveSummary, run: () => onAdventure(false) }
      : { key: 'start', label: '開始冒險', sub: '走進校園', run: () => onAdventure(true) },
    ...(saveSummary ? [{ key: 'reset', label: '重新開始冒險', run: () => setConfirmReset(true) }] : []),
    { key: 'free', label: '自由挑戰', sub: '直接選首領對戰', run: onFreeBattle },
    {
      key: 'endless',
      label: '無盡挑戰',
      sub: endlessUnlocked ? endlessRecord || '血量不重置・強化三連戰' : '🔒 全破三幕解鎖',
      disabled: !endlessUnlocked,
      run: onBossRush,
    },
    { key: 'multi', label: '多人共鬥', sub: '最多 4 人', run: onMultiplayer },
    { key: 'char', label: '選擇法師', sub: ch.nameZh, run: onSelectCharacter },
    { key: 'settings', label: '設定', sub: '畫質・聲音・麥克風', run: () => setSettingsOpen(true) },
    { key: 'prologue', label: '重看序章', run: onPrologue },
  ];

  return (
    <div className="title-screen">
      <TitleStageBackdrop />
      <div className="title-left">
        <div className="title-logo">
          <HeartIcon size={22} />
          <h1 className="title-name">
            我重生了，
            <br />
            這一世我要奪回屬於我的獎狀！
          </h1>
          <p className="title-logo-en">HANDSEAL ARENA</p>
          <p className="title-logo-sub">— 再拔一獎・畢典風暴 —</p>
        </div>

        {confirmReset ? (
          <div className="ut-box title-confirm">
            <p>* 要清除目前的冒險存檔，從頭開始嗎？</p>
            <UtList
              className="horizontal"
              items={[
                { key: 'yes', label: '是' },
                { key: 'no', label: '否' },
              ]}
              selected={confirmSel}
              onSelect={setConfirmSel}
              onConfirm={(i) => {
                setConfirmReset(false);
                if (i === 0) onAdventure(true);
              }}
              onCancel={() => setConfirmReset(false)}
            />
          </div>
        ) : (
          <UtList items={items} selected={Math.min(sel, items.length - 1)} onSelect={setSel} onConfirm={(i) => items[i].run()} />
        )}

        <p className="title-hint">↑↓ 選擇・Z / Enter 確定</p>
      </div>

      {settingsOpen && (
        <div className="title-settings" role="dialog" aria-modal="true" aria-label="設定">
          <div className="ut-box title-settings-panel">
            <h2 className="title-settings-title">* 設定</h2>
            <ul className="title-settings-list">
              <li>
                <span>畫質</span>
                <button type="button" className="hud-btn sm" onClick={settings.onCycleQuality}>
                  {settings.qualityLabel}
                </button>
              </li>
              <li>
                <span>音效</span>
                <button type="button" className="hud-btn sm" onClick={settings.onToggleMute}>
                  {settings.muted ? '關閉' : '開啟'}
                </button>
              </li>
              <li>
                <span>背景音樂</span>
                <button type="button" className="hud-btn sm" onClick={settings.onToggleMusic}>
                  {settings.musicOn ? '開啟' : '關閉'}
                </button>
              </li>
              <li>
                <span>減少動態</span>
                <button type="button" className="hud-btn sm" onClick={settings.onToggleReduceMotion}>
                  {settings.reduceMotion ? '開啟' : '關閉'}
                </button>
              </li>
              <li>
                <span>介面縮放</span>
                <button type="button" className="hud-btn sm" onClick={settings.onCycleUiScale}>
                  {Math.round(settings.uiScale * 100)}%
                </button>
              </li>
              <li>
                <span>麥克風</span>
                <button type="button" className="hud-btn sm" onClick={settings.onToggleMic}>
                  {settings.micActive ? '關閉' : '開啟'}
                </button>
              </li>
            </ul>
            <p className="title-settings-note">
              {settings.micError
                ? `* ${settings.micError}`
                : settings.micActive
                  ? settings.speechActive
                    ? `* 語音辨識中${settings.lastTranscript ? `：${settings.lastTranscript}` : '，說「火、水、雷」試試看'}`
                    : '* 麥克風已開，但語音辨識沒啟動（需要 Chrome／Edge 與網路）'
                  : '* 麥克風關閉。開啟後可以說「火、水、雷」結印、說「發射」放招。'}
            </p>
            <button type="button" className="hud-btn sm" onClick={() => setSettingsOpen(false)}>
              關閉
            </button>
          </div>
        </div>
      )}

      <div className="title-right">
        <CharacterPreview characterId={characterId} className="title-preview" />
        <div className="title-mage" style={{ '--mage': ch.color } as React.CSSProperties}>
          <span className="title-mage-name">{ch.nameZh}</span>
          <span className="title-mage-sub">* {ch.titleZh}</span>
        </div>
      </div>
    </div>
  );
}

interface CharacterSelectProps {
  characterId: CharacterId;
  onConfirm: (id: CharacterId) => void;
  onCancel: () => void;
}

/** 選擇法師：左邊清單、右邊即時預覽招牌舞步 */
export function CharacterSelect({ characterId, onConfirm, onCancel }: CharacterSelectProps) {
  const [sel, setSel] = useState(() => Math.max(0, CHARACTERS.findIndex((c) => c.id === characterId)));
  const ch = CHARACTERS[sel];
  return (
    <div className="char-select">
      <h1 className="char-select-title">* 選擇你的法師</h1>
      <div className="char-select-body">
        <div className="char-select-left">
          <UtList
            items={CHARACTERS.map((c) => ({ key: c.id, label: c.nameZh, sub: c.id === characterId ? '使用中' : c.titleZh }))}
            selected={sel}
            onSelect={setSel}
            onConfirm={(i) => onConfirm(CHARACTERS[i].id)}
            onCancel={onCancel}
          />
          <div className="ut-box char-select-desc" style={{ '--mage': ch.color } as React.CSSProperties}>
            <p className="char-select-name">
              {ch.nameZh}
              <span>{ch.titleZh}</span>
            </p>
            <p className="char-select-text">* {ch.descZh}</p>
            <p className="char-select-note">* 施法時會跳出招牌動作，奧義時跳完整段。</p>
          </div>
        </div>
        <CharacterPreview characterId={ch.id} className="char-select-preview" pixelScale={3} />
      </div>
      <p className="title-hint">↑↓ 選擇・Z 決定・X 返回</p>
    </div>
  );
}
