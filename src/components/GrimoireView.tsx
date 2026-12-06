import { BOSSES, SEALS, SEAL_ORDER, SPELL_RECIPES, TRUE_ULTIMATE_RECIPE } from '../data/grimoire';
import { ElementIcon, HandGestureIcon, ReleaseGestureIcon } from './GestureGuide';
import { ELEMENT_HEX } from '../three/vfx';
import type { SealId } from '../types/game';

function SealBadge({ sealId }: { sealId: SealId }) {
  const s = SEALS[sealId];
  return (
    <span
      className="seal-kanji"
      style={{ background: ELEMENT_HEX[sealId], width: 22, height: 22, fontSize: 12 }}
      title={`${s.nameZh} (${s.gestureZh})`}
    >
      {s.kanji}
    </span>
  );
}

export function GrimoireView({ trueUltUnlocked = false }: { trueUltUnlocked?: boolean }) {
  return (
    <div className="grid">
      <section className="span-12">
        <div className="title-row" style={{ marginBottom: 12 }}>
          <div>
            <h1>結印魔導書 · 4 大基本手勢</h1>
            <p className="sub">
              只需記住 <strong>4 個直覺手勢</strong>（張開五指、比 V、食指比 1、握拳），組合 1–3 印並喊出聲浪即可發動強大法術。
            </p>
          </div>
        </div>
        <div className="seal-guide-grid-4">
          {SEAL_ORDER.map((id) => {
            const s = SEALS[id];
            return (
              <article key={id} className="seal-guide-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span className="pill" style={{ color: ELEMENT_HEX[id] }}>
                    {s.kanji} {s.nameZh}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 0' }}>
                  <HandGestureIcon seal={id} size={74} color={ELEMENT_HEX[id]} />
                </div>
                <div style={{ fontWeight: 600, textAlign: 'center', fontSize: 15 }}>{s.gestureZh}</div>
                <div className="small muted" style={{ textAlign: 'center' }}>{s.role}</div>
              </article>
            );
          })}
        </div>
        <div className="panel tight" style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div className="seal-btn-art" style={{ width: 58, height: 58, background: 'var(--hue-soft)', border: '1px solid var(--hue)' }}>
              <ReleaseGestureIcon size={46} color="var(--hue)" />
            </div>
            <div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>攻擊前提 · 先結滿 3 印，再雙手從中間划開</div>
              <div className="small muted">
                必須先依序結滿<strong> 3 個手印（3/3 結印完成）</strong>才可發動攻擊；結印完成後，將<strong>雙手靠攏於胸前中間再向左右兩側划開</strong>（或大喊詠唱）即可發射強力三印法術（奧義滿 100% 時自動昇華為禁術・天元破）！
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {(['fire', 'water', 'thunder', 'earth', 'arcane'] as const).map((el) => (
              <div key={el} className="seal-btn-art" style={{ width: 38, height: 38, background: 'var(--well)', border: '1px solid var(--border)' }}>
                <ElementIcon element={el} size={26} />
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="panel span-12">
        <header>
          <h2>連印法術配方表（共 9 招 · 雙印順序不拘）</h2>
          <span className="pill hue">聲浪越大威力最高 1.75x</span>
        </header>
        <div style={{ overflowX: 'auto' }}>
          <table className="ledger-table">
            <thead>
              <tr>
                <th>手印組合</th>
                <th>法術名稱</th>
                <th>效果</th>
                <th>耗魔</th>
                <th>說明</th>
              </tr>
            </thead>
            <tbody>
              {SPELL_RECIPES.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                      {r.seals.map((sid, i) => (
                        <SealBadge key={`${r.id}_${i}`} sealId={sid} />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.nameZh}</div>
                    <div className="small muted">{r.nameEn}</div>
                  </td>
                  <td className="mono">
                    {r.basePower > 0 ? `ATK ${r.basePower}` : ''}
                    {r.shieldGain > 0 ? `${r.basePower > 0 ? ' · ' : ''}SHD +${r.shieldGain}` : ''}
                    {r.healAmount > 0 ? ` · HP +${r.healAmount}` : ''}
                  </td>
                  <td className="mono">{r.manaCost} MP</td>
                  <td className="small muted">{r.description}</td>
                </tr>
              ))}
              <tr style={{ background: trueUltUnlocked ? 'rgba(255, 216, 74, 0.12)' : 'rgba(255, 255, 255, 0.03)' }}>
                <td>
                  <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                    {TRUE_ULTIMATE_RECIPE.seals.map((sid, i) => (
                      <SealBadge key={`true_ult_${i}`} sealId={sid} />
                    ))}
                  </div>
                </td>
                <td>
                  <div style={{ fontWeight: 600, color: '#ffd84a' }}>
                    {trueUltUnlocked ? `★ ${TRUE_ULTIMATE_RECIPE.nameZh}` : '🔒 隱藏終極奧義'}
                  </div>
                  <div className="small muted">{trueUltUnlocked ? TRUE_ULTIMATE_RECIPE.nameEn : '需集齊 4 份校園真相線索'}</div>
                </td>
                <td className="mono" style={{ color: '#ffd84a' }}>
                  {trueUltUnlocked
                    ? `ATK ${TRUE_ULTIMATE_RECIPE.basePower} · SHD +${TRUE_ULTIMATE_RECIPE.shieldGain} · HP +${TRUE_ULTIMATE_RECIPE.healAmount}`
                    : '???'}
                </td>
                <td className="mono">{trueUltUnlocked ? `${TRUE_ULTIMATE_RECIPE.manaCost} MP` : '—'}</td>
                <td className="small muted">
                  {trueUltUnlocked
                    ? TRUE_ULTIMATE_RECIPE.description
                    : '在冒險模式探索教室、中庭、實習工廠與選手室，找齊 4 份真相線索即可解鎖！'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel span-12">
        <header>
          <h2>3 大首領弱點對照</h2>
        </header>
        <div className="seal-guide-grid">
          {BOSSES.map((b) => (
            <article key={b.id} className="seal-guide-card" style={{ background: 'var(--well)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="small mono muted">{b.titleZh}</span>
                <span className="pill" style={{ color: ELEMENT_HEX[b.weakness] }}>
                  弱點：{SEALS[b.weakness].gestureShort}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <HandGestureIcon seal={b.weakness} size={46} color={ELEMENT_HEX[b.weakness]} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{b.nameZh}</div>
                  <div className="small mono muted">HP {b.maxHp.toLocaleString()}</div>
                </div>
              </div>
              <p className="small muted">{b.description}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
