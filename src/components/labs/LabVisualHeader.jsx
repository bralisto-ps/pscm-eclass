// Bespoke architectural SVG schematics per PSCM lab domain
// Transforms lab cards & simulation headers away from flat spreadsheet tables

function resolveTrackKey(lab) {
  const id = String(lab?.id || '');
  const dom = String(lab?.domain || '');
  if (dom === 'negotiation' || id.startsWith('neg_')) return 'negotiation';
  if (dom === 'psis' || id.startsWith('psis_')) return 'psis';
  if (dom === 'tqm' || id.startsWith('tqm_') || id.includes('spc') || id.includes('quality')) return 'tqm';
  if (id.includes('green') || id.includes('should_cost') || id.includes('landed') || id.includes('contract')) return 'sourcing';
  return 'scm';
}

export const TRACK_VISUAL_PALETTE = {
  negotiation: { accent: '#0f766e', soft: 'rgba(15, 118, 110, 0.11)', label: 'Negotiation Science' },
  psis: { accent: '#1d4ed8', soft: 'rgba(29, 78, 216, 0.10)', label: 'Procurement Systems' },
  tqm: { accent: '#b45309', soft: 'rgba(180, 83, 9, 0.10)', label: 'Quality & SPC' },
  scm: { accent: '#0369a1', soft: 'rgba(3, 105, 161, 0.10)', label: 'Inventory & WMS' },
  sourcing: { accent: '#047857', soft: 'rgba(4, 120, 87, 0.10)', label: 'Strategic Sourcing' },
};

export default function LabVisualHeader({ lab, compact = false }) {
  const key = resolveTrackKey(lab);
  const pal = TRACK_VISUAL_PALETTE[key] || TRACK_VISUAL_PALETTE.scm;
  const h = compact ? 72 : 96;
  const patId = `grid-${String(lab?.id || key).replace(/[^a-zA-Z0-9_-]/g, '')}-${compact ? 'c' : 'f'}`;

  return (
    <div
      className={`lab-visual-banner ${compact ? 'is-compact' : ''}`}
      style={{ '--lab-track-accent': pal.accent, '--lab-track-soft': pal.soft }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 360 96" preserveAspectRatio="xMidYMid slice" width="100%" height={h} style={{ display: 'block' }}>
        {/* Subtle blueprint coordinate grid */}
        <defs>
          <pattern id={patId} width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="360" height="96" fill={`url(#${patId})`} />

        {key === 'negotiation' && (
          <g>
            {/* ZOPA overlap band & Pareto efficiency frontier */}
            <rect x="132" y="16" width="96" height="64" rx="4" fill={pal.accent} fillOpacity="0.13" />
            <line x1="132" y1="16" x2="132" y2="80" stroke={pal.accent} strokeWidth="1.5" strokeDasharray="3 3" />
            <line x1="228" y1="16" x2="228" y2="80" stroke={pal.accent} strokeWidth="1.5" strokeDasharray="3 3" />
            <path d="M 48 76 Q 170 20 308 26" fill="none" stroke={pal.accent} strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="154" cy="44" r="4.5" fill={pal.accent} />
            <circle cx="206" cy="33" r="4.5" fill="#fff" stroke={pal.accent} strokeWidth="2" />
            <circle cx="264" cy="28" r="3.5" fill={pal.accent} fillOpacity="0.45" />
            <text x="150" y="72" fontSize="9" fontFamily="var(--mono)" fill={pal.accent} fontWeight="600">ZOPA</text>
          </g>
        )}

        {key === 'psis' && (
          <g>
            {/* P2P ERP pipeline nodes: REQ -> PO -> GRN -> MATCH */}
            <line x1="56" y1="48" x2="304" y2="48" stroke={pal.accent} strokeWidth="1.8" strokeOpacity="0.35" />
            {[
              { x: 56, label: 'REQ' },
              { x: 138, label: 'PO' },
              { x: 222, label: 'GRN' },
              { x: 304, label: 'PAY' },
            ].map((n, i) => (
              <g key={n.label}>
                <rect
                  x={n.x - 24}
                  y="32"
                  width="48"
                  height="32"
                  rx="7"
                  fill={i === 2 ? pal.accent : 'var(--surface)'}
                  stroke={pal.accent}
                  strokeWidth="1.5"
                />
                <text
                  x={n.x}
                  y="52"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontFamily="var(--mono)"
                  fontWeight="700"
                  fill={i === 2 ? '#ffffff' : pal.accent}
                >
                  {n.label}
                </text>
              </g>
            ))}
          </g>
        )}

        {key === 'tqm' && (
          <g>
            {/* SPC Control Chart UCL / CL / LCL + process waveform */}
            <line x1="28" y1="22" x2="332" y2="22" stroke="#dc2626" strokeWidth="1.2" strokeDasharray="4 4" strokeOpacity="0.7" />
            <line x1="28" y1="48" x2="332" y2="48" stroke={pal.accent} strokeWidth="1.2" strokeOpacity="0.45" />
            <line x1="28" y1="74" x2="332" y2="74" stroke="#dc2626" strokeWidth="1.2" strokeDasharray="4 4" strokeOpacity="0.7" />
            <polyline
              fill="none"
              stroke={pal.accent}
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points="36,52 74,41 112,56 150,38 188,46 226,18 264,49 302,43 328,51"
            />
            <circle cx="226" cy="18" r="4.5" fill="#dc2626" />
            <circle cx="150" cy="38" r="3" fill={pal.accent} />
            <circle cx="302" cy="43" r="3" fill={pal.accent} />
            <text x="32" y="17" fontSize="8" fontFamily="var(--mono)" fill="#dc2626" opacity="0.8">UCL</text>
            <text x="32" y="86" fontSize="8" fontFamily="var(--mono)" fill="#dc2626" opacity="0.8">LCL</text>
          </g>
        )}

        {key === 'scm' && (
          <g>
            {/* EOQ Sawtooth inventory cycle + Safety Stock band */}
            <rect x="28" y="64" width="304" height="16" fill={pal.accent} fillOpacity="0.12" rx="2" />
            <line x1="28" y1="54" x2="332" y2="54" stroke={pal.accent} strokeWidth="1.2" strokeDasharray="4 3" strokeOpacity="0.6" />
            <polyline
              fill="none"
              stroke={pal.accent}
              strokeWidth="2.2"
              strokeLinejoin="round"
              points="36,20 126,64 126,20 216,64 216,20 306,64 306,24"
            />
            <circle cx="104" cy="54" r="3.5" fill={pal.accent} />
            <circle cx="194" cy="54" r="3.5" fill={pal.accent} />
            <text x="34" y="75" fontSize="8" fontFamily="var(--mono)" fill={pal.accent} fontWeight="600">SAFETY STOCK</text>
          </g>
        )}

        {key === 'sourcing' && (
          <g>
            {/* Cost waterfall & sustainability index bars */}
            {[
              { x: 46, y: 24, h: 56, op: 0.85 },
              { x: 96, y: 36, h: 44, op: 0.65 },
              { x: 146, y: 44, h: 36, op: 0.50 },
              { x: 196, y: 52, h: 28, op: 0.38 },
            ].map((b, i) => (
              <rect key={i} x={b.x} y={b.y} width="32" height={b.h} rx="5" fill={pal.accent} fillOpacity={b.op} />
            ))}
            <path d="M 248 68 Q 282 32 326 24" fill="none" stroke={pal.accent} strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="326" cy="24" r="4.5" fill={pal.accent} />
          </g>
        )}
      </svg>
    </div>
  );
}
