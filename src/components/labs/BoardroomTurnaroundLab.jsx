import { useEffect, useMemo, useState } from 'react';
import {
  BOARDROOM_PRESETS,
  BOARDROOM_SEATS,
  buildBoardroomReportLines,
  evaluateBoardroomTurnaround,
} from '../../lib/nextGenLabsEngine.js';

export default function BoardroomTurnaroundLab({
  config,
  draftState,
  onDraftChange,
  onRegisterReportBuilder,
}) {
  const [presetId, setPresetId] = useState(
    () => draftState?.presetId || config?.presetId || BOARDROOM_PRESETS[0].id,
  );
  const preset = useMemo(
    () => BOARDROOM_PRESETS.find((p) => p.id === presetId) || BOARDROOM_PRESETS[0],
    [presetId],
  );
  const [activeSeat, setActiveSeat] = useState('purchasing');
  const [decisions, setDecisions] = useState(() => ({
    ...preset.initialDecisions,
    ...(draftState?.decisions || {}),
  }));
  const [judgement, setJudgement] = useState(() => draftState?.judgement || '');

  const result = useMemo(
    () => evaluateBoardroomTurnaround(decisions, preset),
    [decisions, preset],
  );

  useEffect(() => {
    onDraftChange?.({ presetId, decisions, judgement });
  }, [presetId, decisions, judgement, onDraftChange]);

  useEffect(() => {
    onRegisterReportBuilder?.(() => ({
      title: `Boardroom Turnaround Report — ${preset.name}`,
      hasJudgement: judgement.trim().length >= 30,
      lines: buildBoardroomReportLines(result, preset, judgement),
      metrics: {
        roiPct: result.roiPct,
        servicePct: result.achievedServicePct,
        alignmentScore: result.alignmentScore,
      },
    }));
  }, [onRegisterReportBuilder, preset, result, judgement]);

  function setDec(key, value) {
    setDecisions((prev) => ({ ...prev, [key]: value }));
  }

  function switchPreset(nextId) {
    const next = BOARDROOM_PRESETS.find((p) => p.id === nextId) || BOARDROOM_PRESETS[0];
    setPresetId(next.id);
    setDecisions({ ...next.initialDecisions });
  }

  // SVG 4-quarter ROI trajectory chart coordinates
  const chartW = 460;
  const chartH = 165;
  const padL = 44;
  const padR = 24;
  const padT = 20;
  const padB = 28;
  const minRoi = -12;
  const maxRoi = 24;
  const mapY = (val) => {
    const clamped = Math.max(minRoi, Math.min(maxRoi, val));
    return padT + ((maxRoi - clamped) / (maxRoi - minRoi)) * (chartH - padT - padB);
  };
  const zeroY = mapY(0);
  const pts = [
    { label: 'Base', roi: preset.startingRoiPct },
    ...result.quarters.map((q) => ({ label: q.quarter, roi: q.roiPct })),
  ];
  const stepX = (chartW - padL - padR) / (pts.length - 1);
  const polyPoints = pts.map((pt, i) => `${(padL + i * stepX).toFixed(1)},${mapY(pt.roi).toFixed(1)}`).join(' ');

  const seatObj = BOARDROOM_SEATS.find((s) => s.id === activeSeat) || BOARDROOM_SEATS[0];

  return (
    <div className="stack">
      {/* Scenario Selector & Executive Outcome Strip */}
      <div className="card between" style={{ padding: '14px 18px', flexWrap: 'wrap', gap: 12 }}>
        <div className="stack-xs" style={{ flex: 1, minWidth: 240 }}>
          <div className="lab-meta-line">
            <strong className="mono" style={{ color: 'var(--teal-700)' }}>4-SEAT BOARDROOM SIM</strong>
            <span>· Cross-Functional Alignment Lab</span>
          </div>
          <div className="small muted">{preset.summary}</div>
        </div>
        <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
          <select
            className="select"
            style={{ width: 290, minHeight: 36, fontSize: 13 }}
            value={presetId}
            onChange={(e) => switchPreset(e.target.value)}
            aria-label="Select turnaround scenario"
          >
            {BOARDROOM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setDecisions({ ...preset.initialDecisions })}
          >
            Reset Crisis Baseline
          </button>
        </div>
      </div>

      {/* 4 Key Executive KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Annualized ROI</span>
          <strong className="mono" style={{ fontSize: 24, color: result.roiPct >= 8 ? 'var(--teal-700)' : result.roiPct >= 0 ? '#b45309' : 'var(--red)' }}>
            {result.roiPct >= 0 ? '+' : ''}{result.roiPct}%
          </strong>
          <span className="tiny muted">
            {result.roiDeltaPct >= 0 ? `▲ +${result.roiDeltaPct}%` : `▼ ${result.roiDeltaPct}%`} vs. baseline
          </span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Cross-Functional Alignment</span>
          <strong className="mono" style={{ fontSize: 24, color: result.alignmentScore >= 75 ? 'var(--teal-700)' : '#b45309' }}>
            {result.alignmentScore}/100
          </strong>
          <span className="tiny muted">{result.verdict}</span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Delivered vs. Promised SLA</span>
          <strong className="mono" style={{ fontSize: 24, color: result.slaGap <= 1 ? 'var(--teal-700)' : 'var(--red)' }}>
            {result.achievedServicePct}%
          </strong>
          <span className="tiny muted">Sales promised {result.promisedServicePct}%</span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Obsolescence &amp; Scrap</span>
          <strong className="mono" style={{ fontSize: 24, color: result.obsolescencePct <= 4 ? 'var(--teal-700)' : 'var(--red)' }}>
            {result.obsolescencePct}%
          </strong>
          <span className="tiny muted">Plant uptime {result.uptimePct}%</span>
        </div>
      </div>

      {/* Two-Zone Simulation Workbench */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 1.15fr) minmax(290px, 1fr)', gap: 16, alignItems: 'start' }}>
        {/* Left Zone: Executive Seat Control Deck */}
        <div className="card stack" style={{ padding: 18 }}>
          <div className="lab-seg-group" role="tablist" aria-label="Executive C-Suite Seats">
            {BOARDROOM_SEATS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={activeSeat === s.id}
                className={`lab-seg-btn ${activeSeat === s.id ? 'is-active' : ''}`}
                onClick={() => setActiveSeat(s.id)}
              >
                {s.title}
              </button>
            ))}
          </div>

          <div className="stack-xs" style={{ paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
            <strong className="small" style={{ color: seatObj.accent }}>{seatObj.title} Levers</strong>
            <span className="tiny muted">{seatObj.objective}</span>
          </div>

          {activeSeat === 'purchasing' && (
            <div className="stack">
              <label className="stack-xs">
                <div className="between small">
                  <span>Contracted Supplier Reliability Tier</span>
                  <strong className="mono">{decisions.supplierReliability}%</strong>
                </div>
                <input type="range" min={72} max={98} step={1} value={decisions.supplierReliability} onChange={(e) => setDec('supplierReliability', Number(e.target.value))} />
                <span className="tiny muted">Higher reliability cuts stockouts but raises unit purchasing cost.</span>
              </label>

              <label className="stack-xs">
                <div className="between small">
                  <span>Supplier Payment Terms</span>
                  <strong className="mono">{decisions.paymentTermsDays} days</strong>
                </div>
                <input type="range" min={15} max={90} step={5} value={decisions.paymentTermsDays} onChange={(e) => setDec('paymentTermsDays', Number(e.target.value))} />
                <span className="tiny muted">Longer credit frees working capital, but terms &gt; 45 days erode supplier delivery priority.</span>
              </label>

              <label className="row" style={{ gap: 10, alignItems: 'center', cursor: 'pointer', padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 10 }}>
                <input type="checkbox" checked={Boolean(decisions.dualSourcing)} onChange={(e) => setDec('dualSourcing', e.target.checked)} />
                <span className="small">
                  <strong>Enable Dual-Sourcing Backup (+2.2% cost)</strong>
                  <span className="tiny muted" style={{ display: 'block' }}>Shields Q3 port congestion shock and boosts effective delivery reliability by +4.2%.</span>
                </span>
              </label>
            </div>
          )}

          {activeSeat === 'supply_chain' && (
            <div className="stack">
              <label className="stack-xs">
                <div className="between small">
                  <span>Finished Goods Safety Stock Cover</span>
                  <strong className="mono">{decisions.safetyStockWeeks} weeks</strong>
                </div>
                <input type="range" min={0.5} max={6} step={0.5} value={decisions.safetyStockWeeks} onChange={(e) => setDec('safetyStockWeeks', Number(e.target.value))} />
                <span className="tiny muted">Too low causes SLA breaches; too high causes cash lock-up and shelf-life expiry scrap.</span>
              </label>

              <label className="stack-xs">
                <div className="between small">
                  <span>Inventory Review &amp; Replenishment Cadence</span>
                  <strong className="mono">Every {decisions.reviewCycleDays} days</strong>
                </div>
                <input type="range" min={3} max={28} step={1} value={decisions.reviewCycleDays} onChange={(e) => setDec('reviewCycleDays', Number(e.target.value))} />
                <span className="tiny muted">Shorter review cycles respond faster to retail demand shifts.</span>
              </label>
            </div>
          )}

          {activeSeat === 'operations' && (
            <div className="stack">
              <label className="stack-xs">
                <div className="between small">
                  <span>Production Batch / Lot Size</span>
                  <strong className="mono">{Number(decisions.lotSizeUnits).toLocaleString()} units</strong>
                </div>
                <input type="range" min={2000} max={24000} step={1000} value={decisions.lotSizeUnits} onChange={(e) => setDec('lotSizeUnits', Number(e.target.value))} />
                <span className="tiny muted">Huge lots minimize changeover cost but age stock past Sales’s shelf-life commitment.</span>
              </label>

              <label className="stack-xs">
                <div className="between small">
                  <span>Preventive Maintenance Budget</span>
                  <strong className="mono">{decisions.preventiveMaintPct}% of ops</strong>
                </div>
                <input type="range" min={1} max={12} step={1} value={decisions.preventiveMaintPct} onChange={(e) => setDec('preventiveMaintPct', Number(e.target.value))} />
                <span className="tiny muted">Raises plant uptime (currently {result.uptimePct}%) and reduces unplanned line breakdowns.</span>
              </label>
            </div>
          )}

          {activeSeat === 'sales' && (
            <div className="stack">
              <label className="stack-xs">
                <div className="between small">
                  <span>Contracted Retail Service Level (SLA)</span>
                  <strong className="mono">{decisions.promisedServicePct}%</strong>
                </div>
                <input type="range" min={86} max={99} step={1} value={decisions.promisedServicePct} onChange={(e) => setDec('promisedServicePct', Number(e.target.value))} />
                <span className="tiny muted">Over-promising triggers severe penalty clauses if Supply Chain cannot match it.</span>
              </label>

              <label className="stack-xs">
                <div className="between small">
                  <span>Minimum Remaining Shelf-Life Promise</span>
                  <strong className="mono">{decisions.shelfLifePromisePct}%</strong>
                </div>
                <input type="range" min={55} max={90} step={5} value={decisions.shelfLifePromisePct} onChange={(e) => setDec('shelfLifePromisePct', Number(e.target.value))} />
                <span className="tiny muted">Demanding 85%+ fresh stock requires smaller production lots and leaner buffers.</span>
              </label>

              <label className="stack-xs">
                <div className="between small">
                  <span>Promotional Campaign Intensity</span>
                  <strong className="mono">{decisions.promoIntensityPct}%</strong>
                </div>
                <input type="range" min={0} max={30} step={2} value={decisions.promoIntensityPct} onChange={(e) => setDec('promoIntensityPct', Number(e.target.value))} />
                <span className="tiny muted">Lifts top-line demand but induces bullwhip surges and erodes unit margin.</span>
              </label>
            </div>
          )}
        </div>

        {/* Right Zone: Visual 4-Quarter Turnaround Trajectory + Cross-Department Conflict Radar */}
        <div className="stack">
          <div className="card stack-sm" style={{ padding: 18 }}>
            <div className="between">
              <strong className="small">4-Quarter ROI Turnaround Trajectory</strong>
              <span className="tiny mono muted">Includes Q3 Port Shock</span>
            </div>
            <svg viewBox={`0 0 ${chartW} ${chartH}`} width="100%" style={{ display: 'block' }} role="img" aria-label="4-quarter ROI trajectory chart">
              <line x1={padL} y1={zeroY} x2={chartW - padR} y2={zeroY} stroke="var(--line)" strokeWidth="1.5" strokeDasharray="4 4" />
              <text x={padL - 6} y={zeroY + 4} textAnchor="end" fontSize="10" fontFamily="var(--mono)" fill="var(--muted)">0%</text>
              <text x={padL - 6} y={padT + 4} textAnchor="end" fontSize="10" fontFamily="var(--mono)" fill="var(--muted)">+24%</text>
              <text x={padL - 6} y={chartH - padB} textAnchor="end" fontSize="10" fontFamily="var(--mono)" fill="var(--muted)">-12%</text>
              <polyline fill="none" stroke={result.roiPct >= 0 ? '#0f766e' : '#dc2626'} strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" points={polyPoints} />
              {pts.map((pt, i) => {
                const cx = padL + i * stepX;
                const cy = mapY(pt.roi);
                return (
                  <g key={pt.label}>
                    <circle cx={cx} cy={cy} r="5" fill={pt.roi >= 0 ? '#0f766e' : '#dc2626'} stroke="var(--surface)" strokeWidth="2" />
                    <text x={cx} y={cy - 10} textAnchor="middle" fontSize="10" fontWeight="700" fontFamily="var(--mono)" fill="var(--text)">
                      {pt.roi >= 0 ? '+' : ''}{pt.roi}%
                    </text>
                    <text x={cx} y={chartH - 8} textAnchor="middle" fontSize="10" fontFamily="var(--mono)" fill="var(--muted)">
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="between tiny muted mono" style={{ paddingTop: 6, borderTop: '1px solid var(--line)' }}>
              <span>Net Rev: GHS {result.netRevenue.toLocaleString()}</span>
              <span>Op. Profit: GHS {result.operatingProfit.toLocaleString()}</span>
            </div>
          </div>

          <div className="card stack-sm" style={{ padding: 18 }}>
            <strong className="small">Cross-Departmental Alignment Diagnostics</strong>
            {result.conflicts.length === 0 ? (
              <div className="small" style={{ color: 'var(--teal-700)', fontWeight: 600 }}>
                All 4 C-Suite departments are aligned — zero structural trade-off conflicts detected.
              </div>
            ) : (
              <div className="stack-xs">
                {result.conflicts.map((c, idx) => (
                  <div key={idx} className="card-soft" style={{ padding: '9px 12px' }}>
                    <div className="tiny mono" style={{ fontWeight: 700, color: c.severity === 'high' ? 'var(--red)' : '#b45309' }}>
                      {c.severity === 'high' ? 'HIGH CONFLICT' : 'WATCH'} · {c.pair}
                    </div>
                    <div className="tiny muted" style={{ marginTop: 2 }}>{c.message}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Executive Turnaround Judgement */}
      <div className="card stack-xs" style={{ padding: 18 }}>
        <label className="small" htmlFor="boardroom-judgement">
          <strong>Boardroom Executive Memo (Required for Submission)</strong>
        </label>
        <textarea
          id="boardroom-judgement"
          className="textarea"
          rows={3}
          placeholder="Explain how your team aligned Purchasing, Supply Chain, Operations, and Sales to turn ROI positive while surviving the Q3 port shock…"
          value={judgement}
          onChange={(e) => setJudgement(e.target.value)}
        />
      </div>
    </div>
  );
}
