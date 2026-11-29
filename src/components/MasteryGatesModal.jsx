import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Modal, useToast } from './ui.jsx';
import { parseCourseMeta, serializeCourseMeta } from '../lib/courseMeta.js';
import { run, supabase } from '../lib/supabase.js';
import { PRELAB_READINESS_CHECKS } from '../lib/nextGenCourseEngine.js';

export default function MasteryGatesModal({ course, quizzes = [], onSaved, onClose }) {
  const toast = useToast();
  const meta = useMemo(() => parseCourseMeta(course), [course]);
  const openLabs = meta.labs_config || [];

  const [gates, setGates] = useState(() => {
    const existing = meta.course_info?.mastery_gates || [];
    const map = {};
    for (const g of existing) map[g.targetLabId] = g;
    return map;
  });
  const [saving, setSaving] = useState(false);

  function updateGate(labId, patch) {
    setGates((prev) => ({
      ...prev,
      [labId]: {
        targetLabId: labId,
        enabled: false,
        mode: 'readiness',
        prereqQuizId: '',
        minPct: 60,
        ...(prev[labId] || {}),
        ...patch,
      },
    }));
  }

  async function saveGates() {
    setSaving(true);
    try {
      const fresh = await run(supabase.from('courses').select('id, description').eq('id', course.id).single());
      const curMeta = parseCourseMeta(fresh);
      const nextInfo = {
        ...(curMeta.course_info || {}),
        mastery_gates: Object.values(gates).filter((g) => g.enabled),
      };
      const serialized = serializeCourseMeta(
        curMeta.about,
        curMeta.ca_config,
        curMeta.exam_config,
        nextInfo,
        curMeta.labs_config,
        curMeta.lab_datasets,
      );
      await run(supabase.from('courses').update({ description: serialized }).eq('id', course.id));
      toast('Adaptive Mastery Pathways saved!');
      onSaved?.();
      onClose?.();
    } catch (err) {
      toast(err.message || 'Could not save mastery gates.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={`Adaptive Mastery Pathways & Pre-Lab Gates — ${course.code}`}
      wide
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={saveGates}>
            <Icon name="check" size={14} /> {saving ? 'Saving…' : 'Save Mastery Gates'}
          </button>
        </>
      }
    >
      <div className="stack">
        <div className="notice notice-info tiny">
          Require students to pass either a quick <strong>3-question Pre-Lab Readiness Check</strong> (with instant refresher hints) or achieve a minimum score on one of your course quizzes before launching a simulation lab.
        </div>

        {openLabs.length === 0 ? (
          <div className="small muted">Open at least one Software Lab for this course first to attach a mastery gate.</div>
        ) : (
          <div className="stack-sm">
            {openLabs.map((cfg) => {
              const g = gates[cfg.labId] || { targetLabId: cfg.labId, enabled: false, mode: 'readiness', prereqQuizId: '', minPct: 60 };
              return (
                <div key={cfg.labId} className="card stack-sm" style={{ padding: 14 }}>
                  <div className="between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(g.enabled)}
                        onChange={(e) => updateGate(cfg.labId, { enabled: e.target.checked })}
                      />
                      <strong className="small">{cfg.title || cfg.labId}</strong>
                    </label>
                    <span className="tiny mono muted">{g.enabled ? 'GATED' : 'OPEN ACCESS'}</span>
                  </div>

                  {g.enabled && (
                    <div className="row-wrap" style={{ gap: 8 }}>
                      <select
                        className="select"
                        style={{ width: 230, minHeight: 34, fontSize: 13 }}
                        value={g.mode}
                        onChange={(e) => updateGate(cfg.labId, { mode: e.target.value })}
                      >
                        <option value="readiness">3-Question Pre-Lab Readiness Check</option>
                        <option value="quiz">Require Course Quiz Mastery</option>
                      </select>
                      {g.mode === 'quiz' && (
                        <select
                          className="select"
                          style={{ flex: 1, minWidth: 200, minHeight: 34, fontSize: 13 }}
                          value={g.prereqQuizId || ''}
                          onChange={(e) => updateGate(cfg.labId, { prereqQuizId: e.target.value })}
                        >
                          <option value="">Select prerequisite quiz…</option>
                          {quizzes.map((q) => (
                            <option key={q.id} value={q.id}>{q.title}</option>
                          ))}
                        </select>
                      )}
                      <label className="row tiny muted" style={{ gap: 6 }}>
                        <span>Min %</span>
                        <input
                          type="number"
                          min={33}
                          max={100}
                          step={5}
                          className="input mono"
                          style={{ width: 72, minHeight: 34, fontSize: 13 }}
                          value={g.minPct}
                          onChange={(e) => updateGate(cfg.labId, { minPct: Number(e.target.value) || 60 })}
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function PreLabReadinessModal({ labTitle, domainKey = 'scm', minPct = 60, onPassed, onClose }) {
  const bank = PRELAB_READINESS_CHECKS[domainKey] || PRELAB_READINESS_CHECKS.scm;
  const [picks, setPicks] = useState({});
  const [checked, setChecked] = useState(false);

  const scoreCount = bank.reduce((acc, item, idx) => acc + (picks[idx] === item.answer ? 1 : 0), 0);
  const pct = Math.round((scoreCount / bank.length) * 100);
  const passed = checked && pct >= minPct;

  return (
    <Modal title={`Pre-Lab Concept Readiness Check — ${labTitle}`} wide onClose={onClose}>
      <div className="stack">
        <div className="tiny muted">
          Complete this quick 3-question concept check (target: <strong>≥ {minPct}%</strong>) to unlock the interactive simulation lab.
        </div>

        {bank.map((item, idx) => {
          const picked = picks[idx];
          const isRight = checked && picked === item.answer;
          const isWrong = checked && picked !== item.answer;
          return (
            <div key={idx} className="card stack-xs" style={{ padding: 14 }}>
              <strong className="small">{idx + 1}. {item.q}</strong>
              <div className="stack-xs">
                {item.options.map((opt, oi) => (
                  <label key={oi} className="row small" style={{ gap: 8, cursor: 'pointer' }}>
                    <input
                      type="radio"
                      name={`ready_${idx}`}
                      checked={picked === oi}
                      onChange={() => { setPicks((p) => ({ ...p, [idx]: oi })); setChecked(false); }}
                    />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
              {isWrong && (
                <div className="tiny card-soft" style={{ padding: '7px 10px', color: '#b45309' }}>
                  <strong>Refresher Hint:</strong> {item.refresher}
                </div>
              )}
              {isRight && (
                <div className="tiny" style={{ color: 'var(--teal-700)', fontWeight: 600 }}>Correct — concept mastered.</div>
              )}
            </div>
          );
        })}

        <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
          {checked ? (
            <strong className="small mono" style={{ color: passed ? 'var(--teal-700)' : 'var(--red)' }}>
              Score: {scoreCount}/{bank.length} ({pct}%) — {passed ? 'Unlocked!' : `Review the refresher hints above and retry to reach ${minPct}%.`}
            </strong>
          ) : (
            <span className="tiny muted">Answer all 3 questions then verify.</span>
          )}
          <div className="row" style={{ gap: 8 }}>
            {passed ? (
              <button type="button" className="btn btn-primary" onClick={onPassed}>
                Launch Simulation Lab →
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={Object.keys(picks).length < bank.length}
                onClick={() => setChecked(true)}
              >
                Check Readiness
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
