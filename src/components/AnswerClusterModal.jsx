import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Empty, Modal, useToast } from './ui.jsx';
import { rpc } from '../lib/supabase.js';
import { clusterShortAnswers } from '../lib/nextGenCourseEngine.js';

export default function AnswerClusterModal({ quiz, queue = [], onGraded, onClose }) {
  const toast = useToast();

  // Group marking queue items by question
  const questions = useMemo(() => {
    const map = new Map();
    for (const row of queue || []) {
      const qid = row.question_id;
      if (!qid) continue;
      if (!map.has(qid)) {
        map.set(qid, {
          id: qid,
          prompt: row.question_prompt || row.prompt || 'Open-ended Question',
          maxMarks: Number(row.max_marks || row.question_marks || 5),
          items: [],
        });
      }
      map.get(qid).items.push({
        attemptId: row.attempt_id,
        studentName: row.student_name || row.full_name || 'Student',
        indexNo: row.index_no || '',
        answerText: row.answer ?? row.text_answer ?? row.answer_text ?? row.response ?? '',
        currentMarks: row.marks_awarded ?? null,
        needsMarking: row.marks_awarded === null || row.marks_awarded === undefined,
      });
    }
    return [...map.values()];
  }, [queue]);

  const [selectedQId, setSelectedQId] = useState(() => questions[0]?.id || '');
  const [threshold, setThreshold] = useState(0.78);
  const [drafts, setDrafts] = useState({});
  const [busyClusterId, setBusyClusterId] = useState(null);

  const activeQ = useMemo(
    () => questions.find((q) => q.id === selectedQId) || questions[0] || null,
    [questions, selectedQId],
  );

  const clusters = useMemo(
    () => (activeQ ? clusterShortAnswers(activeQ.items, threshold) : []),
    [activeQ, threshold],
  );

  async function applyClusterGrade(cluster) {
    if (!activeQ) return;
    const d = drafts[cluster.id] || { marks: '', feedback: '' };
    const marksNum = Number(d.marks);
    if (d.marks === '' || Number.isNaN(marksNum) || marksNum < 0 || marksNum > activeQ.maxMarks) {
      toast(`Enter a valid mark between 0 and ${activeQ.maxMarks}.`, 'error');
      return;
    }
    setBusyClusterId(cluster.id);
    try {
      const attemptIds = cluster.items.map((x) => x.attemptId).filter(Boolean);
      const res = await rpc('batch_grade_quiz_answers', {
        p_quiz_id: quiz.id,
        p_question_id: activeQ.id,
        p_attempt_ids: attemptIds,
        p_marks: marksNum,
        p_feedback: d.feedback || '',
      });
      toast(`Graded ${res?.updated || attemptIds.length} student answer${attemptIds.length === 1 ? '' : 's'} in one click!`);
      await onGraded?.();
    } catch (err) {
      toast(err.message || 'Run the Next-Gen 11 SQL script in Supabase to enable batch cluster grading.', 'error');
    } finally {
      setBusyClusterId(null);
    }
  }

  return (
    <Modal title={`Gradescope-Style Answer Clustering — ${quiz?.title || 'Quiz'}`} wide onClose={onClose}>
      <div className="stack">
        {questions.length === 0 ? (
          <Empty icon="check" title="No short-answer responses waiting in queue">
            Open-ended and essay responses appear here automatically grouped by identical or near-identical answers so you can grade large classes in seconds.
          </Empty>
        ) : (
          <>
            <div className="card-soft between" style={{ padding: '10px 14px', flexWrap: 'wrap', gap: 10 }}>
              <select
                className="select"
                style={{ flex: 1, minWidth: 240, minHeight: 36, fontSize: 13 }}
                value={activeQ?.id || ''}
                onChange={(e) => setSelectedQId(e.target.value)}
              >
                {questions.map((q, idx) => (
                  <option key={q.id} value={q.id}>
                    Q{idx + 1}: {q.prompt.slice(0, 72)} ({q.items.length} scripts · /{q.maxMarks})
                  </option>
                ))}
              </select>
              <label className="row tiny muted" style={{ gap: 8 }}>
                <span>Match strictness:</span>
                <select
                  className="select"
                  style={{ width: 145, minHeight: 34, fontSize: 12.5 }}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                >
                  <option value={0.95}>Exact Match (95%)</option>
                  <option value={0.78}>Smart Group (78%)</option>
                  <option value={0.62}>Broad Group (62%)</option>
                </select>
              </label>
            </div>

            {activeQ && (
              <div className="tiny muted">
                <strong>Question ({activeQ.maxMarks} marks):</strong> {activeQ.prompt} · Grouped{' '}
                <strong className="mono">{activeQ.items.length}</strong> answers into{' '}
                <strong className="mono">{clusters.length}</strong> cluster{clusters.length === 1 ? '' : 's'}.
              </div>
            )}

            <div className="stack-sm" style={{ maxHeight: 460, overflowY: 'auto' }}>
              {clusters.map((c, idx) => {
                const d = drafts[c.id] || { marks: c.avgMarks ?? '', feedback: '' };
                const busy = busyClusterId === c.id;
                return (
                  <div key={c.id} className="card stack-sm" style={{ padding: 14 }}>
                    <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <div className="thesis-meta-row">
                        <strong className="mono" style={{ color: 'var(--teal-700)' }}>Cluster #{idx + 1}</strong>
                        <span>· <strong>{c.count}</strong> student{c.count === 1 ? '' : 's'}</span>
                        <span>· {c.unmarkedCount} unmarked</span>
                        {c.avgMarks !== null && <span className="mono">· Current avg: {c.avgMarks}/{activeQ.maxMarks}</span>}
                      </div>
                      <span className="tiny mono muted">
                        {c.items.slice(0, 4).map((x) => x.indexNo || x.studentName).join(', ')}
                        {c.items.length > 4 ? ` +${c.items.length - 4} more` : ''}
                      </span>
                    </div>

                    <div
                      className="small pre"
                      style={{
                        padding: '9px 12px',
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--line)',
                        maxHeight: 110,
                        overflowY: 'auto',
                      }}
                    >
                      {c.sampleText}
                    </div>

                    <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
                      <input
                        type="number"
                        min={0}
                        max={activeQ.maxMarks}
                        step={0.5}
                        className="input mono"
                        style={{ width: 95, minHeight: 34, fontSize: 13 }}
                        placeholder={`0–${activeQ.maxMarks}`}
                        value={d.marks}
                        onChange={(e) => setDrafts((p) => ({ ...p, [c.id]: { ...d, marks: e.target.value } }))}
                      />
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 180, minHeight: 34, fontSize: 13 }}
                        placeholder="Shared feedback for all students in this cluster (optional)…"
                        value={d.feedback}
                        onChange={(e) => setDrafts((p) => ({ ...p, [c.id]: { ...d, feedback: e.target.value } }))}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() => applyClusterGrade(c)}
                      >
                        <Icon name="check" size={13} /> {busy ? 'Applying…' : `Grade All (${c.count})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
