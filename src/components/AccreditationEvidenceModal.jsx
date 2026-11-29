import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Loading, Modal, useToast } from './ui.jsx';
import { supabase } from '../lib/supabase.js';
import { downloadWorkbook } from '../lib/sheets.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import {
  CIPS_PLO_FRAMEWORK,
  buildAccreditationExcelSheets,
  buildAccreditationPdfLines,
  computeAccreditationEvidence,
  mapAssessmentToPlo,
} from '../lib/nextGenCourseEngine.js';

export default function AccreditationEvidenceModal({ course, lecturerName = 'Lecturer', onClose }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [assessments, setAssessments] = useState([]);
  const [ploOverrides, setPloOverrides] = useState({});
  const [thresholdPct, setThresholdPct] = useState(60);

  useEffect(() => {
    let alive = true;
    async function load() {
      setLoading(true);
      try {
        const [qRes, aRes] = await Promise.all([
          supabase.from('quizzes').select('id, title').eq('course_id', course.id),
          supabase.from('assignments').select('id, title, max_marks').eq('course_id', course.id),
        ]);
        const quizzes = qRes.data || [];
        const assigns = aRes.data || [];
        const qIds = quizzes.map((q) => q.id);
        const aIds = assigns.map((a) => a.id);

        const [attRes, qMarksRes, subRes] = await Promise.all([
          qIds.length ? supabase.from('attempts').select('quiz_id, score, max_score').in('quiz_id', qIds).not('score', 'is', null) : { data: [] },
          qIds.length ? supabase.from('questions').select('quiz_id, marks').in('quiz_id', qIds) : { data: [] },
          aIds.length ? supabase.from('submissions').select('assignment_id, marks').in('assignment_id', aIds).not('marks', 'is', null) : { data: [] },
        ]);

        const qMaxMap = new Map();
        for (const row of qMarksRes.data || []) {
          qMaxMap.set(row.quiz_id, (qMaxMap.get(row.quiz_id) || 0) + Number(row.marks || 0));
        }

        const list = [];
        for (const q of quizzes) {
          const qAtts = (attRes.data || []).filter((x) => x.quiz_id === q.id);
          const attemptMax = qAtts.find((x) => Number(x.max_score) > 0)?.max_score;
          const computedMax = Number(attemptMax || qMaxMap.get(q.id) || 100);
          list.push({
            id: `q:${q.id}`,
            kind: 'quiz',
            title: q.title,
            maxMarks: computedMax,
            scores: qAtts.map((x) => Number(x.score)),
          });
        }
        for (const a of assigns) {
          list.push({
            id: `a:${a.id}`,
            kind: /lab/i.test(a.title) ? 'lab' : 'assignment',
            title: a.title,
            maxMarks: Number(a.max_marks || 100),
            scores: (subRes.data || []).filter((x) => x.assignment_id === a.id).map((x) => Number(x.marks)),
          });
        }
        if (alive) setAssessments(list);
      } catch (err) {
        toast(err.message || 'Could not compute accreditation evidence.', 'error');
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    return () => { alive = false; };
  }, [course.id, toast]);

  const evidence = useMemo(() => {
    const mapped = assessments.map((a) => ({
      ...a,
      ploCode: ploOverrides[a.id] || mapAssessmentToPlo(a.title),
    }));
    return computeAccreditationEvidence({ course, assessments: mapped, targetThresholdPct: thresholdPct });
  }, [assessments, ploOverrides, course, thresholdPct]);

  function exportExcel() {
    const sheets = buildAccreditationExcelSheets(evidence);
    const slug = (course.code || 'course').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadWorkbook(`${slug}-cips-accreditation-evidence.xlsx`, sheets);
    toast('Downloaded CIPS / GTEC Accreditation Evidence Workbook (.xlsx).');
  }

  function exportPdf() {
    const lines = buildAccreditationPdfLines(evidence, lecturerName);
    const blob = buildTypedResponsePdfBlob({
      title: `Accreditation Evidence — ${course.code}`,
      studentLine: `${course.code} · ${course.title}`,
      submittedAt: new Date().toLocaleDateString('en-GB'),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(course.code || 'course').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-accreditation-evidence.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <Modal title={`Accreditation & CIPS Outcome Evidence — ${course.code}`} wide onClose={onClose}>
      <div className="stack">
        <div className="card-soft between" style={{ padding: '12px 14px', flexWrap: 'wrap', gap: 10 }}>
          <div className="row-wrap" style={{ gap: 12, alignItems: 'center' }}>
            <label className="row tiny muted" style={{ gap: 6 }}>
              <span>Proficiency Threshold:</span>
              <select
                className="select"
                style={{ width: 95, minHeight: 32, fontSize: 12.5 }}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(Number(e.target.value))}
              >
                <option value={50}>≥ 50%</option>
                <option value={60}>≥ 60%</option>
                <option value={70}>≥ 70%</option>
              </select>
            </label>
            <span className="tiny muted">
              Overall Attainment: <strong className="mono" style={{ color: 'var(--teal-700)' }}>{evidence.overallAttainmentPct !== null ? `${evidence.overallAttainmentPct}%` : '—'}</strong> ({evidence.assessedCount}/6 PLOs)
            </span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={exportPdf} disabled={loading}>
              <Icon name="printer" size={14} /> Official PDF
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={exportExcel} disabled={loading}>
              <Icon name="download" size={14} /> Export Evidence (.xlsx)
            </button>
          </div>
        </div>

        {loading ? (
          <Loading label="Computing CIPS & GTEC Programme Learning Outcomes…" />
        ) : (
          <>
            <div className="stack-sm">
              {evidence.outcomes.map((o) => (
                <div key={o.code} className="card stack-xs" style={{ padding: 14 }}>
                  <div className="between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div>
                      <span className="mono tiny" style={{ color: 'var(--teal-700)', fontWeight: 700 }}>{o.code} · {o.cipsTheme}</span>
                      <div className="small" style={{ fontWeight: 600 }}>{o.title}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <strong className="mono" style={{ fontSize: 16, color: o.attainmentPct === null ? 'var(--muted)' : o.attainmentPct >= 65 ? 'var(--teal-700)' : 'var(--red)' }}>
                        {o.attainmentPct !== null ? `${o.attainmentPct}%` : '—'}
                      </strong>
                      <div className="tiny muted">{o.status} · n={o.sampleSize}</div>
                    </div>
                  </div>
                  <div style={{ height: 7, background: 'var(--surface-2)', borderRadius: 99, overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${o.attainmentPct || 0}%`,
                        height: '100%',
                        background: o.attainmentPct >= 65 ? 'var(--teal-700)' : '#d97706',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {assessments.length > 0 && (
              <div className="card-soft stack-xs" style={{ padding: 14 }}>
                <strong className="small">Fine-Tune Instrument → PLO Mapping</strong>
                <div style={{ maxHeight: 200, overflowY: 'auto' }} className="stack-xs">
                  {assessments.map((a) => (
                    <div key={a.id} className="between" style={{ gap: 8, padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
                      <span className="tiny">
                        <strong className="mono">[{a.kind.toUpperCase()}]</strong> {a.title} ({a.scores.length} scripts)
                      </span>
                      <select
                        className="select"
                        style={{ width: 220, minHeight: 30, fontSize: 12 }}
                        value={ploOverrides[a.id] || mapAssessmentToPlo(a.title)}
                        onChange={(e) => setPloOverrides((p) => ({ ...p, [a.id]: e.target.value }))}
                      >
                        {CIPS_PLO_FRAMEWORK.map((p) => (
                          <option key={p.code} value={p.code}>{p.code}: {p.title.slice(0, 34)}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
