import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Loading, Modal, useToast } from './ui.jsx';
import { downloadWorkbook } from '../lib/sheets.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { rpc, supabase } from '../lib/supabase.js';
import {
  CHECKIN_TEMPLATES,
  RISK_LEVEL_META,
  analyzeAtRiskStudents,
  buildAtRiskAdvisoryPdfLines,
  buildAtRiskAdvisorySheets,
} from '../lib/studentRadarEngine.js';

export default function AtRiskRadarModal({ courses = [], lecturerName = 'Lecturer', onClose }) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [radar, setRadar] = useState(null);
  const [courseFilter, setCourseFilter] = useState('ALL');
  const [levelFilter, setLevelFilter] = useState('flagged'); // flagged | critical | watch | all
  const [templateId, setTemplateId] = useState(CHECKIN_TEMPLATES[0].id);
  const [customMsg, setCustomMsg] = useState(CHECKIN_TEMPLATES[0].body);
  const [sendingKey, setSendingKey] = useState('');

  useEffect(() => {
    let alive = true;
    async function loadRadar() {
      setLoading(true);
      try {
        const courseIds = courses.map((c) => c.id);
        if (!courseIds.length) {
          setRadar({ all: [], flagged: [], criticalCount: 0, watchCount: 0, onTrackCount: 0 });
          setLoading(false);
          return;
        }

        const [enrRes, sessRes, assignRes, quizRes] = await Promise.all([
          supabase.from('enrollments').select('course_id, student_id, created_at').in('course_id', courseIds),
          supabase.from('attendance_sessions').select('id, course_id, created_at, opens_at').in('course_id', courseIds),
          supabase.from('assignments').select('id, course_id, title, due_at, max_marks').in('course_id', courseIds),
          supabase.from('quizzes').select('id, course_id, title, is_practice').in('course_id', courseIds),
        ]);

        const enrollments = enrRes.data || [];
        const sessions = sessRes.data || [];
        const assignments = assignRes.data || [];
        const quizzes = quizRes.data || [];

        const studentIds = [...new Set(enrollments.map((e) => e.student_id).filter(Boolean))];
        const sessionIds = sessions.map((s) => s.id);
        const assignIds = assignments.map((a) => a.id);
        const quizIds = quizzes.map((q) => q.id);

        const [profRes, attRecRes, subRes, qaRes] = await Promise.all([
          studentIds.length ? supabase.from('profiles').select('id, full_name, index_no').in('id', studentIds) : { data: [] },
          sessionIds.length ? supabase.from('attendance_records').select('session_id, student_id, checked_in_at, created_at').in('session_id', sessionIds) : { data: [] },
          assignIds.length ? supabase.from('submissions').select('assignment_id, student_id, submitted_at, created_at').in('assignment_id', assignIds) : { data: [] },
          quizIds.length ? supabase.from('quiz_attempts').select('quiz_id, student_id, score, max_score, submitted_at, started_at').in('quiz_id', quizIds) : { data: [] },
        ]);

        if (!alive) return;
        const profilesById = Object.fromEntries((profRes.data || []).map((p) => [p.id, p]));
        const result = analyzeAtRiskStudents({
          courses,
          enrollments,
          attendanceSessions: sessions,
          attendanceRecords: attRecRes.data || [],
          assignments,
          submissions: subRes.data || [],
          quizzes,
          quizAttempts: qaRes.data || [],
          profilesById,
        });
        setRadar(result);
      } catch (e) {
        if (alive) toast(e.message || 'Could not analyze student engagement.', 'error');
      } finally {
        if (alive) setLoading(false);
      }
    }
    loadRadar();
    return () => { alive = false; };
  }, [courses, toast]);

  const visibleRows = useMemo(() => {
    if (!radar) return [];
    const base = levelFilter === 'all'
      ? radar.all
      : levelFilter === 'flagged'
        ? radar.flagged
        : radar.all.filter((r) => r.level === levelFilter);
    return courseFilter === 'ALL' ? base : base.filter((r) => r.courseId === courseFilter);
  }, [radar, courseFilter, levelFilter]);

  const activeTemplate = CHECKIN_TEMPLATES.find((t) => t.id === templateId) || CHECKIN_TEMPLATES[0];

  async function sendCheckIn(rowsToNudge, key) {
    if (!rowsToNudge.length) return;
    setSendingKey(key);
    try {
      // Group by courseId so notification links open the exact course
      const byCourse = new Map();
      for (const r of rowsToNudge) {
        if (!byCourse.has(r.courseId)) byCourse.set(r.courseId, []);
        byCourse.get(r.courseId).push(r.studentId);
      }
      let total = 0;
      for (const [cid, uids] of byCourse.entries()) {
        const uniqueUids = [...new Set(uids)];
        const sent = await rpc('send_student_checkin_nudge', {
          p_student_ids: uniqueUids,
          p_course_id: cid,
          p_title: activeTemplate.title,
          p_body: customMsg.trim() || activeTemplate.body,
        });
        total += Number(sent || uniqueUids.length);
      }
      toast(`Sent supportive check-in alert to ${total} student${total === 1 ? '' : 's'}!`);
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Run the World-Class Suite SQL in Supabase once to enable 1-click check-in notifications.'
          : (err.message || 'Could not send check-in.'),
        'error',
      );
    } finally {
      setSendingKey('');
    }
  }

  async function exportAdvisoryExcel() {
    const sheets = buildAtRiskAdvisorySheets(visibleRows);
    await downloadWorkbook(`PSCM_AtRisk_Student_Advisory_${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
    toast('Downloaded Departmental Advisory Report (.xlsx).');
  }

  function exportAdvisoryPdf() {
    const lines = buildAtRiskAdvisoryPdfLines(visibleRows, lecturerName);
    const blob = buildTypedResponsePdfBlob({
      title: 'Departmental Early-Warning Student Advisory Report',
      studentLine: `Prepared by ${lecturerName} · ${visibleRows.length} Student Records`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PSCM_AtRisk_Advisory_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    toast('Downloaded Departmental Advisory Report (PDF).');
  }

  return (
    <Modal
      title="Early-Warning At-Risk Student Radar"
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={!visibleRows.length} onClick={exportAdvisoryExcel}>
              <Icon name="download" size={14} /> Advisory Report (.xlsx)
            </button>
            <button type="button" className="btn btn-sm" disabled={!visibleRows.length} onClick={exportAdvisoryPdf}>
              <Icon name="printer" size={14} /> Advisory PDF
            </button>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            {visibleRows.filter((r) => r.level !== 'ok').length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={sendingKey === 'batch'}
                onClick={() => sendCheckIn(visibleRows.filter((r) => r.level !== 'ok'), 'batch')}
              >
                {sendingKey === 'batch' ? 'Sending…' : `Send Check-In to All Flagged (${visibleRows.filter((r) => r.level !== 'ok').length})`}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
          </div>
        </div>
      }
    >
      {loading ? (
        <Loading label="Scanning attendance, quiz scores, and assignment deadlines across courses…" />
      ) : (
        <div className="stack-sm">
          {/* Summary Strip */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
            <div className="card-soft" style={{ padding: '10px 14px' }}>
              <div className="tiny muted">Critical Support</div>
              <strong className="mono" style={{ fontSize: 22, color: 'var(--red)' }}>{radar?.criticalCount || 0}</strong>
            </div>
            <div className="card-soft" style={{ padding: '10px 14px' }}>
              <div className="tiny muted">Early Watch</div>
              <strong className="mono" style={{ fontSize: 22, color: 'var(--amber)' }}>{radar?.watchCount || 0}</strong>
            </div>
            <div className="card-soft" style={{ padding: '10px 14px' }}>
              <div className="tiny muted">On Track</div>
              <strong className="mono" style={{ fontSize: 22, color: 'var(--teal)' }}>{radar?.onTrackCount || 0}</strong>
            </div>
          </div>

          {/* Filter & Check-in Message Bar */}
          <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
            <select className="select" style={{ width: 170, minHeight: 34, fontSize: 13 }} value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}>
              <option value="ALL">All Active Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.title.slice(0, 26)}</option>)}
            </select>
            <div className="lab-seg-group" style={{ background: 'var(--surface-2)', padding: 3, borderRadius: 9 }}>
              {[
                { id: 'flagged', label: 'Flagged Only' },
                { id: 'critical', label: 'Critical' },
                { id: 'watch', label: 'Watch' },
                { id: 'all', label: 'All Students' },
              ].map((opt) => (
                <button key={opt.id} type="button" className={`lab-seg-btn ${levelFilter === opt.id ? 'is-active' : ''}`} onClick={() => setLevelFilter(opt.id)}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Customizable Warm Check-In Message */}
          <div className="card-soft stack-xs" style={{ padding: 12 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <strong className="tiny">Supportive Check-In Message Template</strong>
              <select
                className="select"
                style={{ width: 220, minHeight: 30, fontSize: 12 }}
                value={templateId}
                onChange={(e) => {
                  const t = CHECKIN_TEMPLATES.find((x) => x.id === e.target.value);
                  setTemplateId(e.target.value);
                  if (t) setCustomMsg(t.body);
                }}
              >
                {CHECKIN_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
            <textarea
              className="textarea"
              rows={2}
              style={{ fontSize: 12.5 }}
              value={customMsg}
              onChange={(e) => setCustomMsg(e.target.value)}
            />
          </div>

          {/* Student List */}
          <div className="stack-xs" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {visibleRows.length === 0 ? (
              <div className="card-soft small muted" style={{ padding: 24, textAlign: 'center' }}>
                No students flagged under the current filter — everyone looks on track.
              </div>
            ) : (
              visibleRows.map((r) => {
                const key = `${r.studentId}::${r.courseId}`;
                const meta = RISK_LEVEL_META[r.level] || RISK_LEVEL_META.ok;
                return (
                  <div key={key} className="card between" style={{ padding: '12px 14px', gap: 12, flexWrap: 'wrap' }}>
                    <div className="stack-xs" style={{ gap: 3 }}>
                      <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                        <strong className="small">{r.studentName}</strong>
                        <span className="mono tiny muted">{r.indexNo || '—'} · {r.courseCode}</span>
                        <span className="tiny" style={{ fontWeight: 600, color: meta.color }}>
                          {r.level === 'critical' ? '▲ Critical Support' : r.level === 'watch' ? '● Early Watch' : '✓ On Track'}
                        </span>
                      </div>
                      <div className="tiny muted">
                        {r.reasons.length ? r.reasons.join(' · ') : 'Attendance, deadlines, and quiz performance look healthy.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={sendingKey === key}
                      onClick={() => sendCheckIn([r], key)}
                    >
                      {sendingKey === key ? 'Sending…' : 'Send Check-In'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
