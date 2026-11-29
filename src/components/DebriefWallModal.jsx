import { useMemo, useState } from 'react';
import { Empty, Modal } from './ui.jsx';
import { buildDebriefDataset } from '../lib/nextGenCourseEngine.js';

export default function DebriefWallModal({ assignment, submissions = [], onClose }) {
  const [anonymize, setAnonymize] = useState(true);
  const [spotlightId, setSpotlightId] = useState('');

  const data = useMemo(
    () => buildDebriefDataset(submissions, assignment?.max_marks || 100),
    [submissions, assignment?.max_marks],
  );

  const spotlight = useMemo(
    () => data.points.find((p) => p.id === spotlightId) || data.topExemplars[0] || null,
    [data, spotlightId],
  );

  // SVG Scatterplot (X = Word / Analytical Depth, Y = Score %)
  const W = 560;
  const H = 220;
  const padL = 44;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const maxWords = Math.max(120, ...data.points.map((p) => p.wordCount || 0));
  const mapX = (w) => padL + (Math.min(maxWords, w) / maxWords) * (W - padL - padR);
  const mapY = (pct) => padT + ((100 - Math.max(0, Math.min(100, pct))) / 100) * (H - padT - padB);
  const maxBin = Math.max(1, ...data.bins.map((b) => b.count));

  return (
    <Modal title={`Live Lecture Debrief Wall — ${assignment?.title || 'Assignment'}`} wide onClose={onClose}>
      <div className="stack">
        <div className="card-soft between" style={{ padding: '10px 14px', flexWrap: 'wrap', gap: 10 }}>
          <div className="thesis-meta-row">
            <strong>{data.totalSubmissions} submissions</strong>
            <span>· {data.gradedCount} graded</span>
            <span>· Class avg: <strong className="mono">{data.avgPct !== null ? `${data.avgPct}%` : '—'}</strong></span>
            <span>· Avg depth: <strong className="mono">{data.avgWords} words</strong></span>
          </div>
          <label className="row tiny" style={{ gap: 8, cursor: 'pointer', fontWeight: 600 }}>
            <input type="checkbox" checked={anonymize} onChange={(e) => setAnonymize(e.target.checked)} />
            Projector Privacy Mode (Hide Student Names)
          </label>
        </div>

        {data.gradedCount === 0 ? (
          <Empty icon="chart" title="Mark at least a few submissions to activate the Debrief Scatterplot">
            Once submissions have scores, every student or syndicate appears as a clickable point so you can project class performance and spotlight standout strategies live.
          </Empty>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.4fr) minmax(240px, 1fr)', gap: 16, alignItems: 'start' }}>
            {/* Scatterplot + Distribution */}
            <div className="stack">
              <div className="card stack-xs" style={{ padding: 16 }}>
                <div className="between">
                  <strong className="small">Class Performance vs. Analytical Depth (Click Any Point)</strong>
                  <span className="tiny muted">Y: Score % · X: Word Count</span>
                </div>
                <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }} role="img" aria-label="Class debrief scatterplot">
                  {[0, 50, 75, 100].map((tick) => {
                    const y = mapY(tick);
                    return (
                      <g key={tick}>
                        <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--line)" strokeDasharray={tick === 50 ? '4 4' : undefined} />
                        <text x={padL - 6} y={y + 3.5} textAnchor="end" fontSize="9.5" fontFamily="var(--mono)" fill="var(--muted)">{tick}%</text>
                      </g>
                    );
                  })}
                  {data.points.filter((p) => p.pctScore !== null).map((p) => {
                    const cx = mapX(p.wordCount);
                    const cy = mapY(p.pctScore);
                    const active = spotlight?.id === p.id;
                    const fill = p.pctScore >= 75 ? '#0f766e' : p.pctScore >= 50 ? '#1d4ed8' : '#dc2626';
                    return (
                      <circle
                        key={p.id}
                        cx={cx}
                        cy={cy}
                        r={active ? 8 : 5.5}
                        fill={fill}
                        fillOpacity={active ? 1 : 0.78}
                        stroke="var(--surface)"
                        strokeWidth={active ? 2.5 : 1.5}
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSpotlightId(p.id)}
                      >
                        <title>{`${anonymize ? p.anonLabel : p.name}: ${p.pctScore}% (${p.wordCount} words)`}</title>
                      </circle>
                    );
                  })}
                  <text x={W / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fontFamily="var(--mono)" fill="var(--muted)">
                    Analytical Depth (Words Written: 0 → {maxWords})
                  </text>
                </svg>
              </div>

              <div className="card stack-xs" style={{ padding: 16 }}>
                <strong className="small">Score Band Distribution</strong>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, alignItems: 'end', height: 90, paddingTop: 12 }}>
                  {data.bins.map((b) => (
                    <div key={b.label} className="stack-xs" style={{ alignItems: 'center', gap: 4 }}>
                      <span className="tiny mono" style={{ fontWeight: 700 }}>{b.count}</span>
                      <div
                        style={{
                          width: '100%',
                          height: `${Math.max(6, Math.round((b.count / maxBin) * 48))}px`,
                          background: b.label.startsWith('80') || b.label.startsWith('70') ? 'var(--teal-700)' : b.label.startsWith('0') ? 'var(--red)' : '#1d4ed8',
                          borderRadius: 6,
                        }}
                      />
                      <span className="tiny mono muted">{b.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Classroom Spotlight Panel */}
            <div className="stack">
              {spotlight && (
                <div className="card stack-sm" style={{ padding: 16 }}>
                  <span className="tiny mono" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>
                    CLASSROOM DEBRIEF SPOTLIGHT
                  </span>
                  <div className="between">
                    <strong>{anonymize ? spotlight.anonLabel : spotlight.name}</strong>
                    <strong className="mono" style={{ fontSize: 18, color: 'var(--teal-700)' }}>
                      {spotlight.pctScore !== null ? `${spotlight.pctScore}%` : '—'}
                    </strong>
                  </div>
                  <div className="tiny muted">
                    {spotlight.wordCount} words
                    {spotlight.servicePct !== null ? ` · Service ${spotlight.servicePct}%` : ''}
                    {spotlight.roiPct !== null ? ` · ROI ${spotlight.roiPct}%` : ''}
                  </div>
                  {spotlight.excerpt && (
                    <div className="small card-soft pre" style={{ padding: 10, maxHeight: 150, overflowY: 'auto' }}>
                      {spotlight.excerpt}{spotlight.excerpt.length >= 260 ? '…' : ''}
                    </div>
                  )}
                </div>
              )}

              <div className="card stack-xs" style={{ padding: 14 }}>
                <strong className="small">Quick Spotlight Picks</strong>
                {data.topExemplars.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn btn-sm ${spotlight?.id === p.id ? 'btn-primary' : ''}`}
                    style={{ justifyContent: 'space-between', width: '100%' }}
                    onClick={() => setSpotlightId(p.id)}
                  >
                    <span>Top: {anonymize ? p.anonLabel : p.name}</span>
                    <span className="mono">{p.pctScore}%</span>
                  </button>
                ))}
                {data.discussionOutliers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`btn btn-sm ${spotlight?.id === p.id ? 'btn-primary' : ''}`}
                    style={{ justifyContent: 'space-between', width: '100%' }}
                    onClick={() => setSpotlightId(p.id)}
                  >
                    <span>Debrief: {anonymize ? p.anonLabel : p.name}</span>
                    <span className="mono">{p.pctScore}%</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
