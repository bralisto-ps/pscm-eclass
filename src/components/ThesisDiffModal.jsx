import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { Loading, Modal, useToast } from './ui.jsx';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { extractTextFromStoredThesis } from '../lib/thesisDocExtract.js';
import { buildDiffSummaryPdfLines, computeDocumentDiff } from '../lib/thesisWorldClassEngine.js';
import { fmtDateTime } from '../lib/format.js';

export default function ThesisDiffModal({
  projectLabel,
  milestoneTitle,
  submissions = [],
  onClose,
}) {
  const toast = useToast();
  const sorted = useMemo(
    () => [...submissions].sort((a, b) => Number(a.version_no) - Number(b.version_no)),
    [submissions],
  );

  const [oldId, setOldId] = useState(() => (sorted.length >= 2 ? sorted[sorted.length - 2].id : sorted[0]?.id || ''));
  const [newId, setNewId] = useState(() => (sorted.length >= 1 ? sorted[sorted.length - 1].id : ''));
  const [changesOnly, setChangesOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [diff, setDiff] = useState(null);

  const oldSub = sorted.find((s) => s.id === oldId);
  const newSub = sorted.find((s) => s.id === newId);

  useEffect(() => {
    let alive = true;
    async function runDiff() {
      if (!oldSub || !newSub) return;
      if (oldSub.id === newSub.id) {
        setDiff(null);
        setError('Select two different versions to compare what changed.');
        return;
      }
      setLoading(true);
      setError('');
      try {
        const [oldText, newText] = await Promise.all([
          extractTextFromStoredThesis(oldSub.file_path, oldSub.file_name, oldSub.mime_type),
          extractTextFromStoredThesis(newSub.file_path, newSub.file_name, newSub.mime_type),
        ]);
        if (!alive) return;
        setDiff(computeDocumentDiff(oldText, newText));
      } catch (e) {
        if (alive) setError(e.message || 'Could not extract text from one of these versions.');
      } finally {
        if (alive) setLoading(false);
      }
    }
    runDiff();
    return () => { alive = false; };
  }, [oldSub?.id, newSub?.id]);

  const visibleBlocks = useMemo(() => {
    if (!diff) return [];
    return changesOnly ? diff.blocks.filter((b) => b.type !== 'unchanged') : diff.blocks;
  }, [diff, changesOnly]);

  function exportDiffPdf() {
    if (!diff || !oldSub || !newSub) return;
    const lines = buildDiffSummaryPdfLines({
      projectLabel,
      milestoneTitle,
      oldLabel: `v${oldSub.version_no} (${oldSub.file_name})`,
      newLabel: `v${newSub.version_no} (${newSub.file_name})`,
      diff,
    });
    const blob = buildTypedResponsePdfBlob({
      title: `Draft Revision Diff — ${milestoneTitle}`,
      studentLine: `${projectLabel} · v${oldSub.version_no} → v${newSub.version_no}`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Revision_Diff_v${oldSub.version_no}_to_v${newSub.version_no}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    toast('Downloaded Revision Diff Summary PDF.');
  }

  return (
    <Modal
      title={`Compare Draft Versions — ${milestoneTitle}`}
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-sm" disabled={!diff} onClick={exportDiffPdf}>
            <Icon name="printer" size={14} /> Export Diff Summary PDF
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>Close</button>
        </div>
      }
    >
      <div className="stack-sm">
        {/* Version Selectors & View Toggle */}
        <div className="row-wrap" style={{ gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
          <div className="row-wrap" style={{ gap: 8, alignItems: 'center' }}>
            <label className="tiny muted">Earlier:</label>
            <select className="select" style={{ width: 205, minHeight: 34, fontSize: 13 }} value={oldId} onChange={(e) => setOldId(e.target.value)}>
              {sorted.map((s) => (
                <option key={s.id} value={s.id}>v{s.version_no} · {s.file_name.slice(0, 24)}</option>
              ))}
            </select>
            <span className="muted">→</span>
            <label className="tiny muted">Newer:</label>
            <select className="select" style={{ width: 205, minHeight: 34, fontSize: 13 }} value={newId} onChange={(e) => setNewId(e.target.value)}>
              {sorted.map((s) => (
                <option key={s.id} value={s.id}>v{s.version_no} · {s.file_name.slice(0, 24)}</option>
              ))}
            </select>
          </div>

          <div className="lab-seg-group" style={{ background: 'var(--surface-2)', padding: 3, borderRadius: 9 }}>
            <button type="button" className={`lab-seg-btn ${changesOnly ? 'is-active' : ''}`} onClick={() => setChangesOnly(true)}>
              Changes Only
            </button>
            <button type="button" className={`lab-seg-btn ${!changesOnly ? 'is-active' : ''}`} onClick={() => setChangesOnly(false)}>
              Full Document
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        {diff && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: 8 }}>
            <div className="card-soft" style={{ padding: '8px 12px' }}>
              <div className="tiny muted">Words Added</div>
              <strong className="mono" style={{ fontSize: 17, color: 'var(--green-ink)' }}>+{diff.stats.wordsAdded}</strong>
            </div>
            <div className="card-soft" style={{ padding: '8px 12px' }}>
              <div className="tiny muted">Words Removed</div>
              <strong className="mono" style={{ fontSize: 17, color: 'var(--red-ink)' }}>-{diff.stats.wordsRemoved}</strong>
            </div>
            <div className="card-soft" style={{ padding: '8px 12px' }}>
              <div className="tiny muted">Sections Revised</div>
              <strong className="mono" style={{ fontSize: 17 }}>{diff.stats.changedBlocks}</strong>
            </div>
            <div className="card-soft" style={{ padding: '8px 12px' }}>
              <div className="tiny muted">Overall Revision</div>
              <strong className="mono" style={{ fontSize: 17, color: 'var(--teal)' }}>{diff.stats.pctChanged}%</strong>
            </div>
          </div>
        )}

        {loading && <Loading label="Extracting & comparing text between draft versions…" />}
        {error && <div className="notice notice-warn small">{error}</div>}

        {!loading && !error && diff && (
          <div className="stack-sm" style={{ maxHeight: 430, overflowY: 'auto', padding: 12, background: 'var(--ground)', borderRadius: 12, border: '1px solid var(--line)' }}>
            {visibleBlocks.length === 0 ? (
              <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>
                No textual differences were detected between v{oldSub?.version_no} and v{newSub?.version_no}.
              </div>
            ) : (
              visibleBlocks.map((b, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'var(--surface)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="between tiny muted" style={{ marginBottom: 6 }}>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {b.type === 'added' && `Added · New §${b.newIndex}`}
                      {b.type === 'removed' && `Removed · Earlier §${b.oldIndex}`}
                      {b.type === 'modified' && `Revised · §${b.oldIndex} → §${b.newIndex}`}
                      {b.type === 'unchanged' && `Unchanged · §${b.newIndex}`}
                    </span>
                    <span>
                      {b.type === 'added' ? 'New content' : b.type === 'removed' ? 'Deleted' : b.type === 'modified' ? 'Inline edits' : 'Same'}
                    </span>
                  </div>

                  {b.type === 'added' && (
                    <div className="small" style={{ lineHeight: 1.6 }}>
                      <span className="diff-add">{b.newText}</span>
                    </div>
                  )}
                  {b.type === 'removed' && (
                    <div className="small" style={{ lineHeight: 1.6 }}>
                      <span className="diff-del">{b.oldText}</span>
                    </div>
                  )}
                  {b.type === 'unchanged' && (
                    <div className="small muted" style={{ lineHeight: 1.55 }}>{b.newText}</div>
                  )}
                  {b.type === 'modified' && (
                    <div className="small" style={{ lineHeight: 1.65 }}>
                      {(b.tokens || []).map((tok, ti) => (
                        <span
                          key={ti}
                          className={tok.type === 'added' ? 'diff-add' : tok.type === 'removed' ? 'diff-del' : undefined}
                        >
                          {tok.text}{' '}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {oldSub && newSub && (
          <div className="tiny muted">
            v{oldSub.version_no} uploaded {fmtDateTime(oldSub.submitted_at)} · v{newSub.version_no} uploaded {fmtDateTime(newSub.submitted_at)}
          </div>
        )}
      </div>
    </Modal>
  );
}
