import Icon from './Icon.jsx';
import { fmtDate } from '../lib/format.js';

function initialsOf(name = '') {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_TONES = [
  { bg: 'rgba(11, 122, 111, 0.14)', fg: '#0f766e', border: 'rgba(11, 122, 111, 0.28)' },
  { bg: 'rgba(30, 58, 138, 0.13)', fg: '#1e40af', border: 'rgba(30, 58, 138, 0.25)' },
  { bg: 'rgba(120, 53, 15, 0.13)', fg: '#92400e', border: 'rgba(120, 53, 15, 0.25)' },
  { bg: 'rgba(20, 83, 45, 0.13)', fg: '#166534', border: 'rgba(20, 83, 45, 0.25)' },
];

function toneFor(seed = '') {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

export function ThesisMonogramAvatar({ name = '', members = [], isGroup = false, size = 38 }) {
  if (isGroup && members.length > 1) {
    const shown = members.slice(0, 3);
    const extra = members.length - shown.length;
    return (
      <div className="thesis-avatar-stack" aria-hidden="true">
        {shown.map((m, idx) => {
          const t = toneFor(m.student_name || m.student_index_no || String(idx));
          return (
            <span
              key={m.id || m.student_index_no || idx}
              className="thesis-avatar"
              style={{
                width: size - 4,
                height: size - 4,
                fontSize: Math.max(10, Math.round((size - 4) * 0.34)),
                background: t.bg,
                color: t.fg,
                borderColor: t.border,
              }}
              title={m.student_name}
            >
              {initialsOf(m.student_name)}
            </span>
          );
        })}
        {extra > 0 && (
          <span
            className="thesis-avatar thesis-avatar-more"
            style={{ width: size - 4, height: size - 4, fontSize: 10 }}
          >
            +{extra}
          </span>
        )}
      </div>
    );
  }
  const t = toneFor(name);
  return (
    <span
      className="thesis-avatar"
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.35)),
        background: t.bg,
        color: t.fg,
        borderColor: t.border,
      }}
    >
      {initialsOf(name)}
    </span>
  );
}

export function ThesisProgressRing({ pct = 0, size = 72, onDark = false, label = '' }) {
  const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const r = (size - 10) / 2;
  const cx = size / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - safePct / 100);
  const trackStroke = onDark ? 'rgba(255, 255, 255, 0.16)' : 'var(--line)';
  const arcStroke = onDark ? '#5eead4' : 'var(--teal)';
  const textFill = onDark ? '#ffffff' : 'var(--text)';
  const subFill = onDark ? 'rgba(255, 255, 255, 0.72)' : 'var(--muted)';

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ flexShrink: 0 }}
      aria-label={`Thesis progress ${safePct}%`}
    >
      <circle cx={cx} cy={cx} r={r} fill="none" stroke={trackStroke} strokeWidth="5.5" />
      <circle
        cx={cx}
        cy={cx}
        r={r}
        fill="none"
        stroke={arcStroke}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${cx} ${cx})`}
        style={{ transition: 'stroke-dashoffset 0.55s cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
      <text
        x={cx}
        y={label ? cx + 1 : cx + 5}
        textAnchor="middle"
        fontSize={size >= 72 ? 16 : 13}
        fontWeight="700"
        fontFamily="var(--mono)"
        fill={textFill}
      >
        {safePct}%
      </text>
      {label && (
        <text
          x={cx}
          y={cx + 14}
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="600"
          fill={subFill}
        >
          {label}
        </text>
      )}
    </svg>
  );
}

export function thesisStageNodeState(status = '') {
  if (status === 'approved') return 'is-approved';
  if (status === 'revisions_requested') return 'is-revisions';
  if (status === 'submitted' || status === 'under_review') return 'is-review';
  return 'is-upcoming';
}

function shortChapterLabel(title = '', idx = 0) {
  const t = String(title || '');
  if (/proposal|topic/i.test(t)) return 'Proposal';
  if (/chapter\s*1|intro/i.test(t)) return 'Ch. 1';
  if (/chapter\s*2|literature/i.test(t)) return 'Ch. 2';
  if (/chapter\s*3|method/i.test(t)) return 'Ch. 3';
  if (/ethics|data|field/i.test(t)) return 'Field/Data';
  if (/chapter\s*4|result|analysis/i.test(t)) return 'Ch. 4';
  if (/chapter\s*5|conclu|discuss/i.test(t)) return 'Ch. 5';
  if (/final|bind|viva|defen/i.test(t)) return 'Final/Viva';
  return `Stage ${idx + 1}`;
}

export function ThesisChapterJourney({ milestones = [], onSelectStage }) {
  if (!milestones.length) return null;
  const approvedCount = milestones.filter((m) => m.status === 'approved').length;
  const fillPct = milestones.length > 1 ? Math.round((approvedCount / milestones.length) * 100) : 0;

  return (
    <div className="thesis-journey-wrap">
      <div className="thesis-journey-head">
        <span className="thesis-journey-title">Dissertation Chapter Journey</span>
        <span className="thesis-journey-summary mono">
          {approvedCount} / {milestones.length} milestones cleared
        </span>
      </div>
      <div className="thesis-journey-rail" role="list">
        <div className="thesis-journey-track" aria-hidden="true">
          <div className="thesis-journey-track-fill" style={{ width: `${fillPct}%` }} />
        </div>
        {milestones.map((m, idx) => {
          const stateCls = thesisStageNodeState(m.status);
          const isDone = m.status === 'approved';
          const statusWord =
            m.status === 'approved'
              ? 'Approved'
              : m.status === 'revisions_requested'
                ? 'Revisions'
                : m.status === 'submitted' || m.status === 'under_review'
                  ? 'In Review'
                  : 'Upcoming';
          return (
            <button
              key={m.id || idx}
              type="button"
              role="listitem"
              className={`thesis-journey-step ${stateCls}`}
              onClick={() => onSelectStage?.(m, idx)}
              title={`${m.title} — ${statusWord}`}
            >
              <span className={`thesis-journey-dot ${stateCls}`}>
                {isDone ? <Icon name="check" size={12} /> : String(idx + 1).padStart(2, '0')}
              </span>
              <span className="thesis-journey-label">{shortChapterLabel(m.title, idx)}</span>
              <span className="thesis-journey-state">{statusWord}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ThesisEditorialTabs({ value, onChange, tabs = [] }) {
  return (
    <nav className="thesis-editorial-tabs" role="tablist" aria-label="Thesis sections">
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`thesis-editorial-tab ${active ? 'is-active' : ''}`}
            onClick={() => onChange(t.id)}
          >
            <span>{t.label}</span>
            {t.count !== undefined && t.count !== null && (
              <span className="thesis-editorial-tab-count mono">{t.count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

function isSafeHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

export function ThesisVivaBanner({ schedule, onEdit }) {
  if (!schedule) return null;
  const d = schedule.defence_date ? new Date(`${schedule.defence_date}T00:00:00`) : null;
  const dayNum = d && !Number.isNaN(d.getTime()) ? String(d.getDate()).padStart(2, '0') : '—';
  const monthShort = d && !Number.isNaN(d.getTime())
    ? d.toLocaleString('en-US', { month: 'short' }).toUpperCase()
    : 'VIVA';

  return (
    <div className="thesis-viva-banner">
      <div className="thesis-viva-dateblock" aria-hidden="true">
        <span className="thesis-viva-month">{monthShort}</span>
        <strong className="thesis-viva-day mono">{dayNum}</strong>
      </div>
      <div className="thesis-viva-body">
        <div className="thesis-viva-kicker">Scheduled Oral Defence / Viva Voce</div>
        <div className="thesis-viva-main">
          <strong>{fmtDate(schedule.defence_date)}</strong>
          <span aria-hidden="true">·</span>
          <span className="mono">
            {String(schedule.start_time || '').slice(0, 5)} – {String(schedule.end_time || '').slice(0, 5)}
          </span>
          {schedule.venue && (
            <>
              <span aria-hidden="true">·</span>
              <span>{schedule.venue}</span>
            </>
          )}
        </div>
        {(schedule.panel_chair || schedule.external_examiner) && (
          <div className="thesis-viva-meta">
            {schedule.panel_chair ? `Chair: ${schedule.panel_chair}` : ''}
            {schedule.panel_chair && schedule.external_examiner ? ' · ' : ''}
            {schedule.external_examiner ? `External Examiner: ${schedule.external_examiner}` : ''}
          </div>
        )}
      </div>
      <div className="row-wrap" style={{ gap: 8 }}>
        {isSafeHttpUrl(schedule.meeting_link) && (
          <a
            href={schedule.meeting_link}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm"
          >
            Join Defence Room
          </a>
        )}
        {onEdit && (
          <button type="button" className="btn btn-sm" onClick={onEdit}>
            Edit Schedule
          </button>
        )}
      </div>
    </div>
  );
}
