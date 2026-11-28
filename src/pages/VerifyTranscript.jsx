import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loading } from '../components/ui.jsx';
import { VerificationMatrixSvg } from '../components/SkillsTranscriptModal.jsx';
import { rpc } from '../lib/supabase.js';
import { fmtDate } from '../lib/format.js';

export default function VerifyTranscript() {
  const { code } = useParams();
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    rpc('verify_skills_transcript', { p_code: code || '' })
      .then((res) => {
        if (!alive) return;
        setRecord(res || null);
      })
      .catch((e) => {
        if (alive) setError(e.message || 'Verification service unavailable.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [code]);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--ground)', padding: '36px 18px' }}>
      <div style={{ maxWidth: 760, margin: '0 auto' }} className="stack">
        <div className="between">
          <div>
            <div className="tiny muted" style={{ fontWeight: 600 }}>PSCM E-Class Institutional Registry</div>
            <h1 style={{ fontFamily: 'var(--serif)', fontSize: 26, marginTop: 2 }}>Practical Skills Verification</h1>
          </div>
          <Link to="/login" className="btn btn-sm">Portal Sign In</Link>
        </div>

        {loading ? (
          <div className="card" style={{ padding: 32 }}>
            <Loading label={`Verifying credential ${code || ''}…`} />
          </div>
        ) : error ? (
          <div className="card" style={{ padding: 28 }}>
            <div className="notice notice-warn small">{error}</div>
          </div>
        ) : !record ? (
          <div className="card stack-sm" style={{ padding: 28 }}>
            <h2 style={{ color: 'var(--red)' }}>Credential Not Found</h2>
            <p className="small muted">
              No verified PSCM Practical Skills Transcript matches code <span className="mono">{code}</span>. Check the code printed on the candidate’s PDF transcript and try again.
            </p>
          </div>
        ) : (
          <div className="card stack" style={{ padding: 26 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 16, paddingBottom: 18, borderBottom: '1px solid var(--line)' }}>
              <div className="stack-xs">
                <div className="small" style={{ color: 'var(--teal)', fontWeight: 700 }}>
                  ✓ AUTHENTIC CREDENTIAL VERIFIED
                </div>
                <h2 style={{ fontFamily: 'var(--serif)', fontSize: 24 }}>{record.student_name}</h2>
                <div className="thesis-meta-row">
                  <span className="mono">{record.student_index_no}</span>
                  <span>·</span>
                  <strong>{record.summary?.masteryTier || 'Applied Practitioner'}</strong>
                  <span>·</span>
                  <span>Issued {fmtDate(record.issued_at)}</span>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                <VerificationMatrixSvg code={record.verify_code} size={92} />
                <span className="mono tiny muted">{record.verify_code}</span>
              </div>
            </div>

            <div className="stack-sm">
              <div className="small" style={{ fontWeight: 600 }}>
                Verified Practical Simulation Labs ({record.summary?.completedCount || 0})
              </div>
              {(record.summary?.domains || []).map((dom) => (
                <div key={dom.id} className="card-soft stack-xs" style={{ padding: 14 }}>
                  <div className="between">
                    <strong className="small">{dom.label}</strong>
                    <span className="mono tiny muted">{dom.completedCount} lab{dom.completedCount === 1 ? '' : 's'}</span>
                  </div>
                  {(dom.labs || []).map((l) => (
                    <div key={l.code} className="between small" style={{ paddingTop: 6, borderTop: '1px solid var(--line-2)' }}>
                      <span>
                        <span className="mono tiny" style={{ color: 'var(--teal)', fontWeight: 700, marginRight: 8 }}>{l.code}</span>
                        {l.title}
                      </span>
                      <span className="tiny muted">{l.courseCode}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
