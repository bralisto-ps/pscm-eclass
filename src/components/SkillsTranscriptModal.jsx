import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Modal, useToast } from './ui.jsx';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { rpc, supabase } from '../lib/supabase.js';
import {
  buildSkillsTranscriptPdfLines,
  buildSkillsTranscriptSummary,
  buildVerificationMatrixCells,
} from '../lib/skillsTranscriptEngine.js';

export function VerificationMatrixSvg({ code, size = 104 }) {
  const cells = useMemo(() => buildVerificationMatrixCells(code || 'PSCM-0000-0000'), [code]);
  const n = cells.length;
  const cell = size / n;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={`Verification code matrix ${code || ''}`}
      style={{ display: 'block', background: '#ffffff', padding: 6, borderRadius: 10, border: '1px solid var(--line)' }}
    >
      {cells.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect
              key={`${r}-${c}`}
              x={c * cell}
              y={r * cell}
              width={cell - 0.35}
              height={cell - 0.35}
              rx={0.9}
              fill="#0a1222"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}

export default function SkillsTranscriptModal({ profile, coursesData = [], onClose }) {
  const toast = useToast();
  const [verifyCode, setVerifyCode] = useState('');
  const [issuing, setIssuing] = useState(false);

  const summary = useMemo(
    () =>
      buildSkillsTranscriptSummary({
        studentName: profile?.full_name || profile?.index_no || 'Student',
        indexNo: profile?.index_no || '',
        coursesData,
      }),
    [profile, coursesData],
  );

  useEffect(() => {
    let alive = true;
    supabase
      .from('pscm_transcript_tokens')
      .select('verify_code')
      .eq('student_id', profile?.id)
      .maybeSingle()
      .then((res) => {
        if (alive && !res.error && res.data?.verify_code) {
          setVerifyCode(res.data.verify_code);
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [profile?.id]);

  const verifyUrl = verifyCode
    ? `${window.location.origin}/verify/${verifyCode}`
    : '';

  async function handleIssueOrRefresh() {
    setIssuing(true);
    try {
      // Store only non-sensitive verified competency facts (no private numeric grades)
      const publicSummary = {
        masteryTier: summary.masteryTier,
        completedCount: summary.completedCount,
        totalCatalog: summary.totalCatalog,
        domains: summary.domains.map((d) => ({
          id: d.id,
          label: d.label,
          completedCount: d.completedCount,
          labs: d.labs.map((l) => ({
            code: l.code,
            title: l.title,
            courseCode: l.courseCode,
            completedAt: l.completedAt,
          })),
        })),
      };
      const res = await rpc('issue_my_skills_transcript', { p_summary: publicSummary });
      if (res?.verify_code) {
        setVerifyCode(res.verify_code);
        toast('Verified Practical Skills Transcript link is live!');
      }
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Your lecturer needs to run the latest SQL update before public verification links activate. You can still download your PDF transcript below.'
          : (err.message || 'Could not issue verification link.'),
        'error',
      );
    } finally {
      setIssuing(false);
    }
  }

  function handleDownloadPdf() {
    const lines = buildSkillsTranscriptPdfLines({
      summary,
      verifyCode: verifyCode || 'LOCAL-PREVIEW',
      verifyUrl: verifyUrl || window.location.origin,
    });
    const blob = buildTypedResponsePdfBlob({
      title: 'Official PSCM Practical Competency Transcript',
      studentLine: `${summary.studentName} (${summary.indexNo}) · ${summary.masteryTier}`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PSCM_Skills_Transcript_${(summary.indexNo || 'student').replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    toast('Downloaded Official PSCM Practical Skills Transcript (PDF).');
  }

  return (
    <Modal
      title="Verified PSCM Practical Skills Transcript"
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary" disabled={issuing} onClick={handleIssueOrRefresh}>
              <Icon name="check" size={14} /> {issuing ? 'Issuing…' : verifyCode ? 'Refresh Verification Link' : 'Generate Employer Verify Link'}
            </button>
            <button type="button" className="btn btn-sm" onClick={handleDownloadPdf}>
              <Icon name="printer" size={14} /> Download Official PDF
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
        </div>
      }
    >
      <div className="stack">
        {/* Official Certificate Header */}
        <div
          className="between"
          style={{
            padding: 20,
            borderRadius: 14,
            background: 'var(--surface-2)',
            border: '1px solid var(--line)',
            flexWrap: 'wrap',
            gap: 16,
          }}
        >
          <div className="stack-xs" style={{ flex: 1, minWidth: 240 }}>
            <div className="tiny muted" style={{ fontWeight: 600 }}>
              Procurement &amp; Supply Chain Management Practical Portfolio
            </div>
            <h2 style={{ margin: 0, fontFamily: 'var(--serif)', fontSize: 22 }}>{summary.studentName}</h2>
            <div className="thesis-meta-row">
              <span className="mono">{summary.indexNo || 'Student'}</span>
              <span>·</span>
              <strong style={{ color: 'var(--teal)' }}>{summary.masteryTier}</strong>
              <span>·</span>
              <span>{summary.completedCount} of {summary.totalCatalog} labs completed</span>
            </div>
            {verifyCode && (
              <div className="row-wrap" style={{ gap: 8, marginTop: 8, alignItems: 'center' }}>
                <span className="mono tiny" style={{ fontWeight: 700, color: 'var(--teal)' }}>{verifyCode}</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(verifyUrl);
                    toast('Copied public verification link for your CV / LinkedIn!');
                  }}
                >
                  Copy Verification URL
                </button>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <VerificationMatrixSvg code={verifyCode || summary.indexNo || 'PSCM'} size={96} />
            <span className="mono tiny muted">{verifyCode || 'Not yet issued'}</span>
          </div>
        </div>

        {/* Competency Domains */}
        {summary.completedLabs.length === 0 ? (
          <div className="card-soft small muted" style={{ padding: 24, textAlign: 'center' }}>
            Complete interactive Software Labs inside your courses (PSIS, Negotiation Science, Quality &amp; SPC, Inventory/WMS, or Strategic Sourcing) to build your employer-verifiable Practical Competency Transcript.
          </div>
        ) : (
          <div className="stack-sm">
            {summary.domains.map((dom) => (
              <div key={dom.id} className="card stack-xs" style={{ padding: 14 }}>
                <div className="between">
                  <strong className="small">{dom.label}</strong>
                  <span className="mono tiny muted">{dom.completedCount} verified</span>
                </div>
                <div className="stack-xs" style={{ gap: 6 }}>
                  {dom.labs.map((l) => (
                    <div key={l.labId} className="between small" style={{ padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
                      <div>
                        <span className="mono tiny" style={{ color: 'var(--teal)', fontWeight: 700, marginRight: 8 }}>{l.code}</span>
                        <span>{l.title}</span>
                      </div>
                      <span className="tiny muted">{l.courseCode}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
