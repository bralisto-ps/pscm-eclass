import { useEffect, useMemo, useState } from 'react';
import {
  FLEET_MODES,
  NETWORK_CORRIDOR_PRESETS,
  buildNetworkDesignerReportLines,
  simulateSupplyNetwork30Days,
} from '../../lib/nextGenLabsEngine.js';

export default function NetworkDesignerLab({
  draftState,
  onDraftChange,
  onRegisterReportBuilder,
}) {
  const preset = NETWORK_CORRIDOR_PRESETS[0];
  const [activeHubs, setActiveHubs] = useState(
    () => draftState?.activeHubs || { accra_hub: true, kumasi_hub: true },
  );
  const [fleetMode, setFleetMode] = useState(() => draftState?.fleetMode || 'standard_truck');
  const [reorderDaysCover, setReorderDaysCover] = useState(() => draftState?.reorderDaysCover ?? 5);
  const [orderBatchUnits, setOrderBatchUnits] = useState(() => draftState?.orderBatchUnits ?? 2400);
  const [disruptionDay, setDisruptionDay] = useState(() => draftState?.disruptionDay ?? 14);
  const [judgement, setJudgement] = useState(() => draftState?.judgement || '');

  // Playback day (1..30)
  const [currentDay, setCurrentDay] = useState(30);
  const [playing, setPlaying] = useState(false);

  const sim = useMemo(
    () =>
      simulateSupplyNetwork30Days({
        preset,
        activeHubs,
        fleetMode,
        reorderDaysCover,
        orderBatchUnits,
        disruptionDay,
      }),
    [preset, activeHubs, fleetMode, reorderDaysCover, orderBatchUnits, disruptionDay],
  );

  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      setCurrentDay((d) => {
        if (d >= sim.horizonDays) {
          setPlaying(false);
          return sim.horizonDays;
        }
        return d + 1;
      });
    }, 260);
    return () => clearInterval(id);
  }, [playing, sim.horizonDays]);

  useEffect(() => {
    onDraftChange?.({ activeHubs, fleetMode, reorderDaysCover, orderBatchUnits, disruptionDay, judgement });
  }, [activeHubs, fleetMode, reorderDaysCover, orderBatchUnits, disruptionDay, judgement, onDraftChange]);

  useEffect(() => {
    onRegisterReportBuilder?.(() => ({
      title: `Supply Chain Network Design Report — ${preset.name}`,
      hasJudgement: judgement.trim().length >= 30,
      lines: buildNetworkDesignerReportLines(sim, judgement),
      metrics: {
        servicePct: sim.serviceLevelPct,
        totalNetworkCost: sim.totalNetworkCost,
        totalCo2Kg: sim.totalCo2Kg,
      },
    }));
  }, [onRegisterReportBuilder, preset.name, sim, judgement]);

  const daySnap = sim.dailyTimeline[Math.max(0, Math.min(sim.dailyTimeline.length - 1, currentDay - 1))];
  const nodeById = useMemo(() => new Map(preset.nodes.map((n) => [n.id, n])), [preset.nodes]);

  const activeRoutes = useMemo(() => {
    const pairs = [];
    for (const ns of sim.nodeSummaries) {
      pairs.push({ from: ns.parentHub, to: ns.id, km: ns.km, stockout: daySnap?.nodes?.[ns.id]?.stockout });
    }
    return pairs;
  }, [sim.nodeSummaries, daySnap]);

  function toggleHub(hubId) {
    setActiveHubs((prev) => ({ ...prev, [hubId]: !prev[hubId] }));
  }

  return (
    <div className="stack">
      {/* Top KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">30-Day Network Fill Rate</span>
          <strong className="mono" style={{ fontSize: 24, color: sim.serviceLevelPct >= 95 ? 'var(--teal-700)' : sim.serviceLevelPct >= 88 ? '#b45309' : 'var(--red)' }}>
            {sim.serviceLevelPct}%
          </strong>
          <span className="tiny muted">{sim.totalStockoutDays} node-days of stockout</span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Total 30-Day Network Cost</span>
          <strong className="mono" style={{ fontSize: 22 }}>GHS {sim.totalNetworkCost.toLocaleString()}</strong>
          <span className="tiny muted">GHS {sim.costPerUnitDelivered} / unit delivered</span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Corridor Carbon Footprint</span>
          <strong className="mono" style={{ fontSize: 22, color: sim.totalCo2Kg < 18000 ? 'var(--teal-700)' : '#b45309' }}>
            {sim.totalCo2Kg.toLocaleString()} kg
          </strong>
          <span className="tiny muted">CO₂e · Spoilage: {sim.totalSpoilage} units</span>
        </div>
        <div className="card stack-xs" style={{ padding: 14 }}>
          <span className="tiny muted">Simulation Day Status</span>
          <strong className="mono" style={{ fontSize: 22, color: daySnap?.disrupted ? 'var(--red)' : 'var(--teal-700)' }}>
            Day {currentDay} / {sim.horizonDays}
          </strong>
          <span className="tiny muted">{daySnap?.disrupted ? 'Highway / Port Delay Active' : 'Nominal Corridor Flow'}</span>
        </div>
      </div>

      {/* Two-Zone Spatial Map Stage + Control Deck */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.35fr) minmax(270px, 1fr)', gap: 16, alignItems: 'start' }}>
        {/* Left Zone: Interactive SVG Corridor Map */}
        <div className="card stack-sm" style={{ padding: 18 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong className="small">{preset.name}</strong>
              <div className="tiny muted">Click Accra or Kumasi hubs on the map to toggle regional warehousing on/off.</div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (currentDay >= sim.horizonDays) setCurrentDay(1);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? 'Pause' : 'Play 30-Day Sim'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setCurrentDay((d) => Math.min(sim.horizonDays, d + 1)); }}>
                Step +1d
              </button>
              <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setCurrentDay(1); }}>
                Reset
              </button>
            </div>
          </div>

          <div style={{ border: '1px solid var(--line)', borderRadius: 12, background: 'var(--surface-2)', overflow: 'hidden' }}>
            <svg viewBox="0 0 540 315" width="100%" style={{ display: 'block' }} role="img" aria-label="Interactive supply chain corridor map">
              <defs>
                <pattern id="net-grid" width="28" height="28" patternUnits="userSpaceOnUse">
                  <path d="M 28 0 L 0 0 0 28" fill="none" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="540" height="315" fill="url(#net-grid)" />

              {/* Subtle Ghana coast & corridor contour */}
              <path
                d="M 75 292 Q 190 278 310 264 T 470 232"
                fill="none"
                stroke="#0284c7"
                strokeOpacity="0.22"
                strokeWidth="3"
                strokeDasharray="6 6"
              />
              <text x="86" y="305" fontSize="9.5" fontFamily="var(--mono)" fill="var(--muted)">GULF OF GUINEA COASTLINE</text>

              {/* Active supply corridors */}
              {activeRoutes.map((rt) => {
                const a = nodeById.get(rt.from);
                const b = nodeById.get(rt.to);
                if (!a || !b) return null;
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2;
                const strokeColor = rt.stockout ? '#dc2626' : daySnap?.disrupted ? '#d97706' : '#0f766e';
                return (
                  <g key={`${rt.from}-${rt.to}`}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={strokeColor}
                      strokeWidth={rt.stockout ? 3 : 2.2}
                      strokeDasharray={daySnap?.disrupted ? '5 4' : undefined}
                      strokeOpacity="0.8"
                    />
                    <rect x={mx - 22} y={my - 9} width="44" height="16" rx="4" fill="var(--surface)" stroke="var(--line)" />
                    <text x={mx} y={my + 2.5} textAnchor="middle" fontSize="8.5" fontFamily="var(--mono)" fill="var(--muted)">
                      {rt.km}km
                    </text>
                  </g>
                );
              })}

              {/* Nodes */}
              {preset.nodes.map((n) => {
                const isHub = n.role === 'hub';
                const hubEnabled = !isHub || activeHubs[n.id] !== false;
                const snap = daySnap?.nodes?.[n.id];
                const isStockout = Boolean(snap?.stockout);
                const fill =
                  n.role === 'port'
                    ? '#1d4ed8'
                    : !hubEnabled
                      ? '#94a3b8'
                      : isStockout
                        ? '#dc2626'
                        : isHub
                          ? '#0f766e'
                          : '#0284c7';

                return (
                  <g
                    key={n.id}
                    onClick={() => isHub && toggleHub(n.id)}
                    style={{ cursor: isHub ? 'pointer' : 'default' }}
                  >
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={n.role === 'port' ? 16 : isHub ? 15 : 12}
                      fill={fill}
                      stroke="var(--surface)"
                      strokeWidth="3"
                    />
                    <text x={n.x} y={n.y + 3.5} textAnchor="middle" fontSize="8.5" fontWeight="700" fontFamily="var(--mono)" fill="#fff">
                      {n.role === 'port' ? 'PORT' : isHub ? (hubEnabled ? 'HUB' : 'OFF') : 'CLN'}
                    </text>
                    <text x={n.x} y={n.y - 19} textAnchor="middle" fontSize="10" fontWeight="700" fill="var(--text)">
                      {n.name}
                    </text>
                    {snap && (
                      <text x={n.x} y={n.y + 26} textAnchor="middle" fontSize="9" fontFamily="var(--mono)" fill={isStockout ? '#dc2626' : 'var(--muted)'}>
                        {isStockout ? 'STOCKOUT!' : `${snap.inventory} u`}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          <label className="stack-xs">
            <div className="between tiny muted mono">
              <span>Timeline Scrubber</span>
              <span>Day {currentDay} of {sim.horizonDays}</span>
            </div>
            <input type="range" min={1} max={sim.horizonDays} value={currentDay} onChange={(e) => { setPlaying(false); setCurrentDay(Number(e.target.value)); }} />
          </label>
        </div>

        {/* Right Zone: Network Controls & Node Performance */}
        <div className="stack">
          <div className="card stack" style={{ padding: 18 }}>
            <strong className="small">Network Topology &amp; Fleet Levers</strong>

            <div className="stack-xs">
              <span className="tiny muted">Regional Distribution Hubs (Click to Toggle)</span>
              <div className="row-wrap" style={{ gap: 8 }}>
                <button type="button" className={`btn btn-sm ${activeHubs.accra_hub ? 'btn-primary' : ''}`} onClick={() => toggleHub('accra_hub')}>
                  Accra Depot: {activeHubs.accra_hub ? 'ACTIVE' : 'BYPASSED'}
                </button>
                <button type="button" className={`btn btn-sm ${activeHubs.kumasi_hub ? 'btn-primary' : ''}`} onClick={() => toggleHub('kumasi_hub')}>
                  Kumasi Hub: {activeHubs.kumasi_hub ? 'ACTIVE' : 'BYPASSED'}
                </button>
              </div>
            </div>

            <div className="stack-xs">
              <span className="tiny muted">Transport Fleet Mode</span>
              <select className="select" value={fleetMode} onChange={(e) => setFleetMode(e.target.value)}>
                {Object.values(FLEET_MODES).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label} ({f.capacityUnits} u · GHS {f.costPerKm}/km)
                  </option>
                ))}
              </select>
            </div>

            <label className="stack-xs">
              <div className="between small">
                <span>Safety Buffer Cover</span>
                <strong className="mono">{reorderDaysCover} days</strong>
              </div>
              <input type="range" min={1} max={10} step={1} value={reorderDaysCover} onChange={(e) => setReorderDaysCover(Number(e.target.value))} />
            </label>

            <label className="stack-xs">
              <div className="between small">
                <span>Replenishment Shipment Size</span>
                <strong className="mono">{orderBatchUnits.toLocaleString()} units</strong>
              </div>
              <input type="range" min={1000} max={5000} step={200} value={orderBatchUnits} onChange={(e) => setOrderBatchUnits(Number(e.target.value))} />
            </label>

            <label className="stack-xs">
              <div className="between small">
                <span>Stress Test: 3-Day Port/Highway Delay</span>
                <strong className="mono">{disruptionDay > 0 ? `Starts Day ${disruptionDay}` : 'Off'}</strong>
              </div>
              <input type="range" min={0} max={24} step={2} value={disruptionDay} onChange={(e) => setDisruptionDay(Number(e.target.value))} />
            </label>
          </div>

          <div className="card stack-xs" style={{ padding: 16 }}>
            <strong className="small">Node Service &amp; Freight Breakdown</strong>
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left' }}>Node</th>
                    <th style={{ textAlign: 'right' }}>Lead</th>
                    <th style={{ textAlign: 'right' }}>Fill %</th>
                    <th style={{ textAlign: 'right' }}>Stockouts</th>
                  </tr>
                </thead>
                <tbody>
                  {sim.nodeSummaries.map((n) => (
                    <tr key={n.id}>
                      <td>{n.name}</td>
                      <td style={{ textAlign: 'right' }} className="mono">{n.leadDays}d</td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: n.fillRatePct >= 95 ? 'var(--teal-700)' : 'var(--red)' }} className="mono">
                        {n.fillRatePct}%
                      </td>
                      <td style={{ textAlign: 'right' }} className="mono">{n.stockoutDays}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Managerial Network Strategy Memo */}
      <div className="card stack-xs" style={{ padding: 18 }}>
        <label className="small" htmlFor="network-judgement">
          <strong>Network Design Trade-Off Analysis (Required for Submission)</strong>
        </label>
        <textarea
          id="network-judgement"
          className="textarea"
          rows={3}
          placeholder="Justify your hub topology (Accra/Kumasi), transport fleet selection, and buffer policy across service level, landed cost, spoilage, and carbon emissions…"
          value={judgement}
          onChange={(e) => setJudgement(e.target.value)}
        />
      </div>
    </div>
  );
}
