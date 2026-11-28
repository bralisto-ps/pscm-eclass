import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Modal, useToast } from './ui.jsx';
import { downloadWorkbook } from '../lib/sheets.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { rpc } from '../lib/supabase.js';
import {
  DEGREE_LEVELS,
  WRITTEN_RUBRIC_MAX,
  VIVA_RUBRIC_MAX,
  buildScoreSheetPdfLines,
  buildThesisScoreSheetRows,
  buildThesisScoreSheetWorkbook,
  computeStudentThesisScore,
  getProjectMembersList,
} from '../lib/thesisEngine.js';
import { computePeerContributionSummary } from '../lib/thesisWorldClassEngine.js';

export default function ThesisScoreSheetModal({
  projects = [],
  membersByProj = {},
  memberScoresByProj = {},
  peerReviewsByProj = {},
  milestonesByProj = {},
  subsByProj = {},
  meetingsByProj = {},
  supervisorName = 'Supervisor',
  onSaved,
  onClose,
}) {
  const toast = useToast();
  const [degreeFilter, setDegreeFilter] = useState('ALL');
  const [yearFilter, setYearFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('all'); // all | group | solo
  const [search, setSearch] = useState('');
  const [edits, setEdits] = useState({}); // key `${projectId}::${indexNo}` -> { written_score, viva_score, contribution_adj, remarks }
  const [saving, setSaving] = useState(false);

  const availableYears = useMemo(() => {
    const s = new Set(projects.map((p) => (p.academic_year || '').trim()).filter(Boolean));
    return [...s].sort().reverse();
  }, [projects]);

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  // Merge unsaved inline edits into a temporary memberScoresByProj map so live totals, grades, and exports reflect edits
  const effectiveScoresByProj = useMemo(() => {
    const merged = {};
    for (const p of projects) {
      merged[p.id] = (memberScoresByProj[p.id] || []).map((r) => ({ ...r }));
    }
    for (const [key, patch] of Object.entries(edits)) {
      const [projectId, idx] = key.split('::');
      if (!merged[projectId]) merged[projectId] = [];
      const existingIdx = merged[projectId].findIndex((r) => String(r.student_index_no || '').toUpperCase() === idx);
      if (existingIdx >= 0) {
        merged[projectId][existingIdx] = { ...merged[projectId][existingIdx], ...patch };
      } else {
        merged[projectId].push({ project_id: projectId, student_index_no: idx, ...patch });
      }
    }
    return merged;
  }, [projects, memberScoresByProj, edits]);

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (degreeFilter !== 'ALL' && p.degree_level !== degreeFilter) return false;
      if (yearFilter !== 'ALL' && (p.academic_year || '').trim() !== yearFilter) return false;
      const isGrp = Boolean(p.is_group || (membersByProj[p.id]?.length || 0) > 1);
      if (modeFilter === 'group' && !isGrp) return false;
      if (modeFilter === 'solo' && isGrp) return false;
      return true;
    });
  }, [projects, membersByProj, degreeFilter, yearFilter, modeFilter]);

  const rows = useMemo(() => {
    const all = buildThesisScoreSheetRows(filteredProjects, membersByProj, effectiveScoresByProj);
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) =>
      `${r.studentIndexNo} ${r.studentName} ${r.groupName} ${r.title}`.toLowerCase().includes(q),
    );
  }, [filteredProjects, membersByProj, effectiveScoresByProj, search]);

  const stats = useMemo(() => {
    const scored = rows.filter((r) => r.finalScore !== null);
    const avg = scored.length
      ? Number((scored.reduce((a, b) => a + b.finalScore, 0) / scored.length).toFixed(1))
      : null;
    const passCount = scored.filter((r) => r.finalScore >= 50).length;
    return {
      total: rows.length,
      scored: scored.length,
      avg,
      highest: scored.length ? Math.max(...scored.map((r) => r.finalScore)) : null,
      lowest: scored.length ? Math.min(...scored.map((r) => r.finalScore)) : null,
      passRate: scored.length ? Math.round((passCount / scored.length) * 100) : null,
    };
  }, [rows]);

  const dirtyCount = Object.keys(edits).length;

  const peerSummaryByProj = useMemo(() => {
    const out = {};
    for (const p of projects) {
      const revs = peerReviewsByProj[p.id] || [];
      if (revs.length > 0) {
        out[p.id] = computePeerContributionSummary(getProjectMembersList(p, membersByProj), revs);
      }
    }
    return out;
  }, [projects, membersByProj, peerReviewsByProj]);

  const totalPeerFlagged = useMemo(
    () => Object.values(peerSummaryByProj).reduce((s, x) => s + (x.freeRiderCount || 0), 0),
    [peerSummaryByProj],
  );

  function applyAllPeerAdjustments() {
    let applied = 0;
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const ps = peerSummaryByProj[r.projectId]?.byIndex?.[r.studentIndexNo.toUpperCase()];
        if (!ps || ps.overallAvg === null) continue;
        const key = `${r.projectId}::${r.studentIndexNo.toUpperCase()}`;
        const cur = next[key] || getSavedScoreRow(r.projectId, r.studentIndexNo);
        next[key] = { ...cur, contribution_adj: ps.suggestedAdj };
        applied += 1;
      }
      return next;
    });
    if (applied > 0) {
      toast(`Applied peer contribution adjustments to ${applied} student${applied === 1 ? '' : 's'}. Review and click Save to persist.`);
    } else {
      toast('No submitted confidential peer ratings found for the filtered students yet.', 'error');
    }
  }

  function getSavedScoreRow(projectId, indexNo) {
    const key = `${projectId}::${indexNo.toUpperCase()}`;
    if (edits[key]) return edits[key];
    const existing = (memberScoresByProj[projectId] || []).find(
      (r) => String(r.student_index_no || '').toUpperCase() === indexNo.toUpperCase(),
    );
    return {
      written_score: existing?.written_score ?? '',
      viva_score: existing?.viva_score ?? '',
      contribution_adj: existing?.contribution_adj ?? 0,
      remarks: existing?.remarks ?? '',
    };
  }

  function patchRow(projectId, indexNo, field, value) {
    const idx = indexNo.toUpperCase();
    const key = `${projectId}::${idx}`;
    const cur = getSavedScoreRow(projectId, idx);
    setEdits((prev) => ({
      ...prev,
      [key]: { ...cur, [field]: value },
    }));
  }

  async function handleSaveAll() {
    if (!dirtyCount) return;
    setSaving(true);
    try {
      const byProject = new Map();
      for (const [key, patch] of Object.entries(edits)) {
        const [projectId, student_index_no] = key.split('::');
        if (!byProject.has(projectId)) byProject.set(projectId, []);
        byProject.get(projectId).push({
          student_index_no,
          written_score: patch.written_score === '' ? null : patch.written_score,
          viva_score: patch.viva_score === '' ? null : patch.viva_score,
          contribution_adj: patch.contribution_adj === '' ? 0 : patch.contribution_adj,
          remarks: patch.remarks || '',
        });
      }
      for (const [projectId, payload] of byProject.entries()) {
        await rpc('save_thesis_member_scores', {
          p_project_id: projectId,
          p_scores: payload,
        });
      }
      setEdits({});
      toast(`Saved individual scores for ${dirtyCount} student${dirtyCount === 1 ? '' : 's'}.`);
      if (onSaved) await onSaved();
    } catch (err) {
      toast(
        /does not exist|schema cache|42883/i.test(err.message || '')
          ? 'Run the Group Thesis & Score Sheet SQL in Supabase first to save per-student scores.'
          : (err.message || 'Could not save score sheet changes.'),
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleExportExcel() {
    try {
      const sheets = buildThesisScoreSheetWorkbook(
        filteredProjects,
        membersByProj,
        effectiveScoresByProj,
        milestonesByProj,
        subsByProj,
        meetingsByProj,
      );
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadWorkbook(`PSCM_Thesis_Score_Sheet_${stamp}.xlsx`, sheets);
      toast('Downloaded Official Thesis Score Sheet (.xlsx).');
    } catch (err) {
      toast(err.message || 'Could not export Excel score sheet.', 'error');
    }
  }

  function handleExportPdf() {
    const lines = buildScoreSheetPdfLines({
      rows,
      supervisorName,
      degreeFilter,
      yearFilter,
    });
    const blob = buildTypedResponsePdfBlob({
      title: 'Official Thesis & Project Work Score Sheet',
      studentLine: `Supervisor: ${supervisorName} · ${rows.length} Students`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PSCM_Thesis_Score_Sheet_${new Date().toISOString().slice(0, 10)}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 500);
    toast('Downloaded Printable Score Sheet (.pdf).');
  }

  return (
    <Modal
      title="Thesis & Group Score Sheet"
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={handleExportExcel} disabled={!rows.length}>
              <Icon name="download" size={14} /> Export Score Sheet (.xlsx)
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportPdf} disabled={!rows.length}>
              <Icon name="printer" size={14} /> Printable Score Sheet (PDF)
            </button>
          </div>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={saving || dirtyCount === 0}
              onClick={handleSaveAll}
            >
              {saving ? 'Saving…' : dirtyCount > 0 ? `Save ${dirtyCount} Score Change${dirtyCount === 1 ? '' : 's'}` : 'All Scores Saved'}
            </button>
          </div>
        </div>
      }
    >
      <div className="stack-sm">
        {/* Cohort Stats Strip */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: 8 }}>
          <div className="card-soft" style={{ padding: '8px 12px' }}>
            <div className="tiny muted">Total Students</div>
            <strong className="mono" style={{ fontSize: 18 }}>{stats.total}</strong>
          </div>
          <div className="card-soft" style={{ padding: '8px 12px' }}>
            <div className="tiny muted">Scored</div>
            <strong className="mono" style={{ fontSize: 18, color: 'var(--teal)' }}>{stats.scored} / {stats.total}</strong>
          </div>
          <div className="card-soft" style={{ padding: '8px 12px' }}>
            <div className="tiny muted">Mean Score</div>
            <strong className="mono" style={{ fontSize: 18 }}>{stats.avg !== null ? `${stats.avg}` : '—'}</strong>
          </div>
          <div className="card-soft" style={{ padding: '8px 12px' }}>
            <div className="tiny muted">High / Low</div>
            <strong className="mono" style={{ fontSize: 18 }}>
              {stats.highest !== null ? `${stats.highest} / ${stats.lowest}` : '—'}
            </strong>
          </div>
          <div className="card-soft" style={{ padding: '8px 12px' }}>
            <div className="tiny muted">Pass Rate</div>
            <strong className="mono" style={{ fontSize: 18, color: 'var(--teal)' }}>
              {stats.passRate !== null ? `${stats.passRate}%` : '—'}
            </strong>
          </div>
        </div>

        {/* Filters */}
        <div className="row-wrap" style={{ gap: 8 }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 180, minHeight: 34, fontSize: 13 }}
            placeholder="Filter by student name, index no., or group…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="select" style={{ width: 115, minHeight: 34, fontSize: 13 }} value={degreeFilter} onChange={(e) => setDegreeFilter(e.target.value)}>
            <option value="ALL">All Levels</option>
            {DEGREE_LEVELS.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          {availableYears.length > 0 && (
            <select className="select" style={{ width: 130, minHeight: 34, fontSize: 13 }} value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
              <option value="ALL">All Years</option>
              {availableYears.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          <select className="select" style={{ width: 135, minHeight: 34, fontSize: 13 }} value={modeFilter} onChange={(e) => setModeFilter(e.target.value)}>
            <option value="all">Groups & Solo</option>
            <option value="group">Groups Only</option>
            <option value="solo">Individual Only</option>
          </select>
          {Object.keys(peerSummaryByProj).length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={applyAllPeerAdjustments}
              title="Populate Contribution Adj. from confidential teammate peer reviews"
            >
              <Icon name="users" size={13} /> Apply Peer Adj.{totalPeerFlagged > 0 ? ` (${totalPeerFlagged} flagged)` : ''}
            </button>
          )}
        </div>

        <div className="notice notice-info tiny">
          <strong>How Scoring Works:</strong> Each group shares the Written Report rubric subtotal (<strong>/{WRITTEN_RUBRIC_MAX}</strong>) automatically. You can give each member their own <strong>Individual Viva (/{VIVA_RUBRIC_MAX})</strong> score, optional <strong>Contribution Adj.</strong>, and private <strong>Examiner Remark</strong> — then export the official 1-row-per-student Excel or PDF Score Sheet.
        </div>

        {/* Score Table */}
        <div style={{ maxHeight: 420, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10 }}>
          <table className="table" style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: 'var(--surface-2)', position: 'sticky', top: 0, zIndex: 1 }}>
                <th style={{ padding: '8px 8px', textAlign: 'left' }}>#</th>
                <th style={{ padding: '8px 8px', textAlign: 'left' }}>Index No.</th>
                <th style={{ padding: '8px 8px', textAlign: 'left' }}>Student</th>
                <th style={{ padding: '8px 8px', textAlign: 'left' }}>Group / Mode</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>Written /{WRITTEN_RUBRIC_MAX}</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>Viva /{VIVA_RUBRIC_MAX}</th>
                <th style={{ padding: '8px 6px', textAlign: 'center' }}>Peer</th>
                <th style={{ padding: '8px 6px', textAlign: 'right' }}>Adj.</th>
                <th style={{ padding: '8px 8px', textAlign: 'right' }}>Final /100</th>
                <th style={{ padding: '8px 8px', textAlign: 'center' }}>Grade</th>
                <th style={{ padding: '8px 8px', textAlign: 'left' }}>Examiner Remark</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ padding: 20, textAlign: 'center' }} className="muted">
                    No students match the selected filters.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const key = `${r.projectId}::${r.studentIndexNo.toUpperCase()}`;
                  const saved = getSavedScoreRow(r.projectId, r.studentIndexNo);
                  const proj = projectById.get(r.projectId);
                  const live = computeStudentThesisScore(proj, saved);
                  const isDirty = Boolean(edits[key]);
                  const peerInfo = peerSummaryByProj[r.projectId]?.byIndex?.[r.studentIndexNo.toUpperCase()] || null;
                  return (
                    <tr
                      key={key}
                      style={{
                        borderTop: '1px solid var(--line)',
                        background: isDirty ? 'rgba(15, 118, 110, 0.06)' : undefined,
                      }}
                    >
                      <td style={{ padding: '6px 8px' }} className="mono muted">{i + 1}</td>
                      <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }} className="mono">{r.studentIndexNo}</td>
                      <td style={{ padding: '6px 8px' }}>
                        <div style={{ fontWeight: 600 }}>{r.studentName}</div>
                        <div className="tiny muted">{r.degreeLevel}{r.role !== 'Solo' ? ` · ${r.role}` : ''}</div>
                      </td>
                      <td style={{ padding: '6px 8px', maxWidth: 160 }}>
                        {r.isGroup ? (
                          <span className="badge badge-teal" style={{ fontSize: 10 }}>{r.groupName}</span>
                        ) : (
                          <span className="tiny muted">Individual</span>
                        )}
                      </td>
                      <td style={{ padding: '6px 6px', textAlign: 'right' }}>
                        <input
                          type="number"
                          min={0}
                          max={WRITTEN_RUBRIC_MAX}
                          step={0.5}
                          className="input mono"
                          style={{ width: 64, minHeight: 30, padding: '2px 6px', fontSize: 12, textAlign: 'right' }}
                          placeholder={live.written !== null && !live.isIndividualWrittenOverride ? String(live.written) : '—'}
                          value={saved.written_score}
                          title="Leave blank to inherit group/project Written Rubric subtotal"
                          onChange={(e) => patchRow(r.projectId, r.studentIndexNo, 'written_score', e.target.value)}
                        />
                      </td>
                      <td style={{ padding: '6px 6px', textAlign: 'right' }}>
                        <input
                          type="number"
                          min={0}
                          max={VIVA_RUBRIC_MAX}
                          step={0.5}
                          className="input mono"
                          style={{ width: 58, minHeight: 30, padding: '2px 6px', fontSize: 12, textAlign: 'right' }}
                          placeholder={live.viva !== null && !live.isIndividualVivaOverride ? String(live.viva) : '—'}
                          value={saved.viva_score}
                          title="Individual oral defence / viva score (0–10)"
                          onChange={(e) => patchRow(r.projectId, r.studentIndexNo, 'viva_score', e.target.value)}
                        />
                      </td>
                      <td style={{ padding: '6px 6px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {peerInfo && peerInfo.overallAvg !== null ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost mono"
                            style={{
                              padding: '2px 6px',
                              minHeight: 26,
                              fontSize: 11,
                              color: peerInfo.isFreeRiderFlag ? 'var(--red)' : 'var(--teal-700)',
                              fontWeight: 700,
                            }}
                            title={`Peer avg ${peerInfo.overallAvg}/5 · Factor ${peerInfo.factor}x · Suggested Adj: ${peerInfo.suggestedAdj >= 0 ? '+' : ''}${peerInfo.suggestedAdj}. Click to apply.`}
                            onClick={() => patchRow(r.projectId, r.studentIndexNo, 'contribution_adj', peerInfo.suggestedAdj)}
                          >
                            {peerInfo.isFreeRiderFlag ? '▲ ' : ''}{peerInfo.overallAvg}/5
                          </button>
                        ) : (
                          <span className="tiny muted">—</span>
                        )}
                      </td>
                      <td style={{ padding: '6px 6px', textAlign: 'right' }}>
                        <input
                          type="number"
                          min={-20}
                          max={20}
                          step={0.5}
                          className="input mono"
                          style={{ width: 56, minHeight: 30, padding: '2px 6px', fontSize: 12, textAlign: 'right' }}
                          value={saved.contribution_adj}
                          title="Optional individual contribution adjustment (-20 to +20)"
                          onChange={(e) => patchRow(r.projectId, r.studentIndexNo, 'contribution_adj', e.target.value)}
                        />
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <strong className="mono" style={{ color: live.finalScore !== null ? 'var(--teal)' : 'var(--muted)' }}>
                          {live.finalScore !== null ? live.finalScore : '—'}
                        </strong>
                      </td>
                      <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                        <span className={`badge ${live.finalScore === null ? 'badge-muted' : live.finalScore >= 70 ? 'badge-teal' : live.finalScore >= 50 ? 'badge-blue' : 'badge-red'}`} style={{ fontSize: 11 }}>
                          {live.grade}
                        </span>
                      </td>
                      <td style={{ padding: '6px 8px', minWidth: 165 }}>
                        <input
                          className="input"
                          style={{ minHeight: 30, padding: '2px 8px', fontSize: 12, width: '100%' }}
                          placeholder="Viva / contribution note…"
                          value={saved.remarks}
                          onChange={(e) => patchRow(r.projectId, r.studentIndexNo, 'remarks', e.target.value)}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
