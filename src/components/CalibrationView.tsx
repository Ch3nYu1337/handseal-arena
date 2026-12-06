import { Camera, Mic, Sparkles, Type, Volume2, Zap } from 'lucide-react';
import { SEALS } from '../data/grimoire';
import type { HandTelemetry, SealId, VoiceTelemetry } from '../types/game';
import type { UiScaleOption } from '../App';
import { GestureDemoOverlay } from './GestureDemoOverlay';

interface CalibrationViewProps {
  hand: HandTelemetry;
  voice: VoiceTelemetry;
  holdMs: number;
  onChangeHoldMs: (ms: number) => void;
  shoutThreshold: number;
  onChangeShoutThreshold: (val: number) => void;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  uiScale: UiScaleOption;
  onChangeUiScale: (scale: UiScaleOption) => void;
  reduceMotion: boolean;
  onToggleReduceMotion: () => void;
  onToggleCam: () => void;
  simCamActive: boolean;
  onToggleSimCam: () => void;
  onToggleMic: () => void;
  onSimulateVoice: (intensity: number, pitchHz: number) => void;
  onDemoSeal?: (seal: SealId | 'parting') => void;
  onDemoFullCombo?: () => void;
}

export function CalibrationView({
  hand,
  voice,
  holdMs,
  onChangeHoldMs,
  shoutThreshold,
  onChangeShoutThreshold,
  ttsEnabled,
  onToggleTts,
  uiScale,
  onChangeUiScale,
  reduceMotion,
  onToggleReduceMotion,
  onToggleCam,
  simCamActive,
  onToggleSimCam,
  onToggleMic,
  onSimulateVoice,
  onDemoSeal,
  onDemoFullCombo,
}: CalibrationViewProps) {
  return (
    <div className="grid">
      <div className="span-12 title-row" style={{ marginBottom: 4 }}>
        <div>
          <h1>感測校準實驗室 · Calibration Lab</h1>
          <p className="sub">
            即時檢視 MediaPipe 21 點手勢幾何參數與 Web Audio 聲學特徵，針對現場燈光與麥克風環境微調門檻。
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            className={`btn ${hand.active && !simCamActive ? 'active-toggle' : 'ghost'}`}
            onClick={onToggleCam}
          >
            <Camera size={15} />
            {hand.active && !simCamActive ? '關閉鏡頭' : '啟用鏡頭'}
          </button>
          <button
            type="button"
            className={`btn ${simCamActive ? 'active-toggle' : 'ghost'}`}
            onClick={onToggleSimCam}
          >
            <Camera size={15} />
            {simCamActive ? '關閉模擬鏡頭' : '模擬鏡頭'}
          </button>
          <button
            type="button"
            className={`btn ${voice.active ? 'active-toggle' : 'ghost'}`}
            onClick={onToggleMic}
          >
            <Mic size={15} />
            {voice.active ? '關閉麥克風' : '啟用麥克風'}
          </button>
        </div>
      </div>

      {/* Vision Calibration Card */}
      <section className="panel span-6">
        <header>
          <h2>Track 2 · 視覺手勢辨識遙測</h2>
          <span className={`pill ${hand.active ? 'positive' : ''}`}>
            {hand.active ? `LIVE · ${hand.fps} FPS` : '待命'}
          </span>
        </header>

        <div className="voice-metrics" style={{ marginTop: 0, marginBottom: 12 }}>
          <div className="metric-mini">
            <div className="k">偵測手印</div>
            <div className="v">
              {hand.detectedSeal ? `${SEALS[hand.detectedSeal].kanji} ${SEALS[hand.detectedSeal].nameZh}` : '—'}
            </div>
          </div>
          <div className="metric-mini">
            <div className="k">信心度 / 雙手</div>
            <div className="v mono">
              {Math.round(hand.confidence * 100)}% · {hand.handsCount}H
            </div>
          </div>
          <div className="metric-mini">
            <div className="k">拇食捏合比</div>
            <div className="v mono">{hand.pinchRatio.toFixed(2)}</div>
          </div>
        </div>

        <div className="finger-strip" style={{ marginBottom: 14 }}>
          {([
            ['thumb', '拇指'],
            ['index', '食指'],
            ['middle', '中指'],
            ['ring', '無名指'],
            ['pinky', '小指'],
          ] as const).map(([key, label]) => (
            <div key={key} className={`finger-led ${hand.fingerStates[key] ? 'up' : ''}`}>
              {label} · {hand.fingerStates[key] ? '伸' : '收'}
            </div>
          ))}
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500 }}>手印鎖定防抖時間（Hold Lock）</div>
            <div className="small muted">維持手勢達此時間即寫入結印槽，避免切換手勢誤觸</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={140}
              max={480}
              step={20}
              value={holdMs}
              onChange={(e) => onChangeHoldMs(Number(e.target.value))}
            />
            <span className="mono small" style={{ width: 52, textAlign: 'right' }}>
              {holdMs} ms
            </span>
          </div>
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500 }}>離線模型資產</div>
            <div className="small muted">MediaPipe HandLandmarker WASM + float16 模型完全封裝於本機靜態目錄</div>
          </div>
          <span className="pill positive">100% 瀏覽器端推論</span>
        </div>
      </section>

      {/* Live Gesture Demo Card inside Calibration */}
      <section className="panel span-12">
        <GestureDemoOverlay
          variant="embedded"
          detectedSeal={hand.detectedSeal}
          onDemoSeal={onDemoSeal}
          onDemoFullCombo={onDemoFullCombo}
        />
      </section>

      {/* Voice Calibration Card */}
      <section className="panel span-6">
        <header>
          <h2>Track 3 · 語音詠唱與聲學調校</h2>
          <span className={`pill ${voice.active ? 'positive' : ''}`}>
            {voice.active ? (voice.speechActive ? 'MIC + 語音辨識中' : 'MIC 聲浪偵測中') : '待命'}
          </span>
        </header>

        <div className="voice-metrics" style={{ marginTop: 0, marginBottom: 12 }}>
          <div className="metric-mini">
            <div className="k">即時音量 RMS</div>
            <div className="v mono">{(voice.rms * 100).toFixed(1)}%</div>
          </div>
          <div className="metric-mini">
            <div className="k">基頻 Pitch</div>
            <div className="v mono">
              {voice.pitchHz > 0 ? `${voice.pitchHz} Hz` : '—'}
            </div>
          </div>
          <div className="metric-mini">
            <div className="k">法術倍率</div>
            <div className="v mono hue-text">{voice.powerMultiplier.toFixed(2)}x</div>
          </div>
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500 }}>聲浪加成門檻</div>
            <div className="small muted">放招時聲音要超過這個音量才開始有傷害加成（聲音不會自己放招）；環境吵雜時調高，避免背景噪音也被算進去</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={0.05}
              max={0.35}
              step={0.01}
              value={shoutThreshold}
              onChange={(e) => onChangeShoutThreshold(Number(e.target.value))}
            />
            <span className="mono small" style={{ width: 52, textAlign: 'right' }}>
              {Math.round(shoutThreshold * 100)}%
            </span>
          </div>
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500 }}>系統語音播報（Web Speech TTS）</div>
            <div className="small muted">施放奧義與破防時語音播報（使用麥克風時建議關閉以避免回授）</div>
          </div>
          <button
            type="button"
            className={`btn sm ${ttsEnabled ? 'active-toggle' : 'ghost'}`}
            onClick={onToggleTts}
          >
            <Volume2 size={14} />
            {ttsEnabled ? '已開啟' : '已關閉'}
          </button>
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500 }}>無麥克風模擬測試</div>
            <div className="small muted">測試不同音高與音量對應的聲學增益</div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn sm ghost" onClick={() => onSimulateVoice(0.55, 145)}>
              <Zap size={13} /> 低音破盾
            </button>
            <button type="button" className="btn sm ghost" onClick={() => onSimulateVoice(0.88, 385)}>
              <Zap size={13} /> 高音過載
            </button>
          </div>
        </div>
      </section>

      {/* Game UI/UX Accessibility & Scaling Panel */}
      <section className="panel span-12">
        <header>
          <h2>介面縮放與無障礙設定 · Game UI/UX (XAG 101 / 102)</h2>
          <span className="pill hue">Safe Area + Screen Stack + Focus Trap</span>
        </header>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Type size={14} aria-hidden="true" /> HUD 文字與控制縮放倍率
            </div>
            <div className="small muted">支援大螢幕、電視與高 DPI 裝置放大閱讀，不裁切不重疊</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {([1, 1.15, 1.3] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                className={`btn sm ${uiScale === sc ? 'hue' : 'ghost'}`}
                aria-pressed={uiScale === sc}
                onClick={() => onChangeUiScale(sc)}
              >
                {Math.round(sc * 100)}%
              </button>
            ))}
          </div>
        </div>

        <div className="range-row">
          <div>
            <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sparkles size={14} aria-hidden="true" /> 減少動態與轉場閃爍（Reduce Motion）
            </div>
            <div className="small muted">開啟後 VS 進場改為溫和淡入淡出，降低高速滑動視覺刺激</div>
          </div>
          <button
            type="button"
            className={`btn sm ${reduceMotion ? 'active-toggle' : 'ghost'}`}
            aria-pressed={reduceMotion}
            onClick={onToggleReduceMotion}
          >
            {reduceMotion ? '已開啟' : '已關閉'}
          </button>
        </div>
      </section>

      {/* Hackathon Track Alignment & Demo Cheat Sheet */}
      <section className="panel span-12">
        <header>
          <h2>黑客松賽道對應與 5 分鐘 Demo 備忘</h2>
          <span className="pill hue">Track 0（網頁遊戲）+ Track 2（視覺）+ Track 3（音訊）</span>
        </header>
        <div className="seal-guide-grid">
          <div className="seal-guide-card" style={{ background: 'var(--well)' }}>
            <div style={{ fontWeight: 600 }}>Track 0 · For Starter 網頁遊戲</div>
            <p className="small muted">
              三幕《畢典風暴》3D 實拍頭目連戰，結合三印元素組合、雙手划開發射、1.35 秒完美格擋、破印試煉、空中飛行瞬移與多人連線共鬥。
            </p>
          </div>
          <div className="seal-guide-card" style={{ background: 'var(--well)' }}>
            <div style={{ fontWeight: 600 }}>Track 2 · Picture This, Imagine That</div>
            <p className="small muted">
              瀏覽器內建 60fps MediaPipe HandLandmarker 21 點手部骨架追蹤，精準辨識 4 大手印與雙手胸前向外划開發射，100% 離線推論。
            </p>
          </div>
          <div className="seal-guide-card" style={{ background: 'var(--well)' }}>
            <div style={{ fontWeight: 600 }}>Track 3 · Make Some Noise</div>
            <p className="small muted">
              Web Audio 即時分析麥克風聲浪能量（1.0x–1.75x 過載倍率）與基頻音高（高音暴擊／低音破盾），結合中文詠唱加成與程式化魔法音效。
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
