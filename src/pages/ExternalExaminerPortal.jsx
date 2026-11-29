import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import { Loading } from '../components/ui.jsx';
import { rpc } from '../lib/supabase.js';
import { THESIS_RUBRIC_CRITERIA, computeThesisRubricTotal, gradeFromThesisScore } from '../lib/thesisEngine.js';
import { EXTERNAL_RECOMMENDATIONS } from '../lib/nextGenCourseEngine.js';

function isSafeHttpUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\//i.test(url.trim());
}

export default function ExternalExaminerPortal() {
  const { token } = useParams();
  const [loading, setLoading] = useState(true);
  const [packet, setPacket] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [scores, setScores] = useState({});
  const [recommendation, setRecommendation] = useState(EXTERNAL_RECOMMENDATIONS[1]);
  const [reportText, setReportText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await rpc('get_external_examiner_packet', { p_token: token || '' });
        if (!active) return;
        if (!res?.valid) {
          setErrorMsg(
            res?.reason || 'This External Examiner link is invalid or has been revoked.'
          );
          setPacket(null);
        } else {
          setPacket(res);
          if (res.rubric_scores && Object.keys(res.rubric_scores).length > 0) {
            setScores(res.rubric_scores);
          }
          if (res.recommendation) setRecommendation(res.recommendation);
          if (res.report_text) setReportText(res.report_text);
        }
      } catch (err) {
        if (!active) return;
        setErrorMsg(err.message || 'Unable to load examination packet.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [token]);

  const totalScore = useMemo(() => computeThesisRubricTotal(scores), [scores]);
  const gradeLetter = useMemo(() => gradeFromThesisScore(totalScore), [totalScore]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!reportText.trim()) {
      setSubmittedNotice('Please enter your narrative assessment or corrections before submitting.');
      return;
    }
    setSubmitting(true);
    setSubmittedNotice('');
    try {
      const res = await rpc('submit_external_examiner_review', {
        p_token: token,
        p_rubric_scores: scores,
        p_overall_score: totalScore,
        p_recommendation: recommendation,
        p_report_text: reportText.trim(),
      });
      setPacket((prev) => prev ? {
        ...prev,
        submitted_at: res?.submitted_at || new Date().toISOString(),
        overall_score: totalScore,
        recommendation,
        report_text: reportText.trim(),
        rubric_scores: scores,
      } : prev);
      setSubmittedNotice('Your official External Examiner report has been securely recorded and the supervisor has been notified.');
    } catch (err) {
      setSubmittedNotice(err.message || 'Could not submit review. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen py-8 px-4 sm:px-6" style={{ background: 'var(--ground)', color: 'var(--text)' }}>
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="thesis-masthead">
          <div className="thesis-masthead-top">
            <div>
              <div className="thesis-masthead-kicker">PSCM E-Class · Independent Academic Assessment</div>
              <h1 className="thesis-masthead-title">External Examiner Monograph Evaluation</h1>
              <p className="thesis-masthead-sub">
                Zero-account blind assessment packet. Download the thesis manuscript, score each criterion on the official departmental rubric, and submit your formal recommendation directly.
              </p>
            </div>
            {packet?.examiner_name && (
              <div style={{ textAlign: "right", fontSize: 13 }}>
                <div style={{ fontWeight: 700, color: "#ffffff" }}>{packet.examiner_name}</div>
                <div style={{ color: "rgba(226, 232, 240, 0.78)" }}>{packet.examiner_institution || "External Assessor"}</div>
              </div>
            )}
          </div>
        </header>

        {loading ? (
          <div className="card p-8"><Loading label="Verifying examiner credentials and loading thesis packet..." /></div>
        ) : errorMsg ? (
          <div className="card p-8 text-center space-y-3">
            <div className="mx-auto w-11 h-11 rounded-full flex items-center justify-center" style={{ background: 'var(--surface-2)' }}>
              <Icon name="lock" size={20} />
            </div>
            <h2 className="text-lg font-semibold">Assessment Link Unavailable</h2>
            <p className="text-sm max-w-md mx-auto" style={{ color: 'var(--muted)' }}>{errorMsg}</p>
          </div>
        ) : packet?.project ? (
          <>
            <section className="card p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5 flex-1 min-w-[260px]">
                  <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>
                    {packet.project.degree_level} · {packet.project.programme || 'Procurement & Supply Chain Management'} · {packet.project.academic_year || 'Current Cohort'}
                    {packet.project.research_area ? ` · ${packet.project.research_area}` : ''}
                  </div>
                  <h2 className="thesis-serif" style={{ fontSize: 24, lineHeight: 1.25 }}>{packet.project.title}</h2>
                  <div className="text-xs" style={{ color: 'var(--muted)' }}>
                    {packet.project.is_group && packet.project.group_name
                      ? `Group Research Project (${packet.project.group_name})`
                      : 'Individual Thesis Candidate (Blind Review Header)'}
                    {' · '}
                    {packet.project.meetings_logged || 0} supervision meetings logged
                    {' · '}
                    Link valid until {new Date(packet.expires_at).toLocaleDateString()}
                  </div>
                </div>

                {isSafeHttpUrl(packet.document_signed_url) && (
                  <a
                    href={packet.document_signed_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary"
                  >
                    <Icon name="download" size={15} />
                    Download Manuscript
                  </a>
                )}
              </div>

              {packet.project.abstract && (
                <div className="pt-3" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="text-xs font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--muted)' }}>
                    Abstract
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--text)' }}>
                    {packet.project.abstract}
                  </p>
                </div>
              )}

              {Array.isArray(packet.project.milestones) && packet.project.milestones.length > 0 && (
                <div className="pt-3" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--muted)' }}>
                    Supervision Milestones Cleared
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {packet.project.milestones.map((m, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2"
                        style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
                      >
                        <span className="truncate font-medium">{m.title}</span>
                        <span className="shrink-0 capitalize" style={{ color: m.status === 'approved' ? '#0f766e' : 'var(--muted)' }}>
                          {m.status === 'approved' ? 'Approved' : m.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <form onSubmit={handleSubmit} className="card p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3" style={{ borderBottom: '1px solid var(--line)' }}>
                <div>
                  <h3 className="text-base font-semibold">Official Grading Rubric & Examiner Report</h3>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>
                    Score each criterion independently. You may update and re-submit while this link remains active.
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-2xl font-bold" style={{ color: 'var(--teal-700)' }}>
                    {totalScore} <span className="text-sm font-normal" style={{ color: 'var(--muted)' }}>/ 100</span>
                  </div>
                  <div className="text-xs font-medium" style={{ color: 'var(--muted)' }}>Grade Band: {gradeLetter}</div>
                </div>
              </div>

              <div className="space-y-3">
                {THESIS_RUBRIC_CRITERIA.map((c) => {
                  const val = scores[c.id] ?? '';
                  return (
                    <div
                      key={c.id}
                      className="rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      style={{ background: 'var(--surface-2)', border: '1px solid var(--line)' }}
                    >
                      <div className="flex-1">
                        <div className="text-sm font-semibold">{c.label}</div>
                        <div className="text-xs mt-0.5" style={{ color: 'var(--muted)' }}>{c.hint}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="number"
                          min={0}
                          max={c.max}
                          step="0.5"
                          className="input w-24 text-right tabular-nums"
                          value={val}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              setScores((s) => ({ ...s, [c.id]: '' }));
                              return;
                            }
                            const n = Math.max(0, Math.min(c.max, Number(raw)));
                            setScores((s) => ({ ...s, [c.id]: Number.isFinite(n) ? n : 0 }));
                          }}
                          placeholder="0"
                        />
                        <span className="text-xs font-medium tabular-nums w-10" style={{ color: 'var(--muted)' }}>
                          / {c.max}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">Formal Examination Recommendation *</label>
                  <select
                    className="select"
                    value={recommendation}
                    onChange={(e) => setRecommendation(e.target.value)}
                  >
                    {EXTERNAL_RECOMMENDATIONS.map((rec) => (
                      <option key={rec} value={rec}>{rec}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end">
                  {packet.submitted_at && (
                    <div className="text-xs px-3 py-2.5 rounded-lg w-full" style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--muted)' }}>
                      Last submitted: <strong>{new Date(packet.submitted_at).toLocaleString()}</strong>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="label">Examiner Narrative Report, Strengths & Required Corrections *</label>
                <textarea
                  className="textarea"
                  rows={6}
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value)}
                  placeholder="Provide your evaluation of research rigour, methodological soundness, contribution to procurement/supply chain practice, and specific corrections required before final binding..."
                  required
                />
              </div>

              {submittedNotice && (
                <div className="rounded-lg p-3 text-sm" style={{ background: 'var(--surface-2)', border: '1px solid var(--teal-700)' }}>
                  {submittedNotice}
                </div>
              )}

              <div className="flex items-center justify-end gap-3">
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  <Icon name="check" size={15} />
                  {submitting ? 'Submitting Assessment...' : packet.submitted_at ? 'Update External Report' : 'Submit Official Assessment'}
                </button>
              </div>
            </form>
          </>
        ) : null}
      </div>
    </div>
  );
}
