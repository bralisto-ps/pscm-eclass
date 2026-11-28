import { useEffect, useState } from 'react';
import Icon from './Icon.jsx';
import { Loading, Modal, useToast } from './ui.jsx';
import { rpc, supabase } from '../lib/supabase.js';
import { buildTypedResponsePdfBlob } from '../lib/textPdf.js';
import { extractTextFromStoredThesis } from '../lib/thesisDocExtract.js';
import { detectThesisFileKind, formatProjectDisplayLabel, getProjectMembersList } from '../lib/thesisEngine.js';
import {
  buildSimilarityReportPdfLines,
  buildWordShingles,
  compareFingerprints,
  findMatchingPassages,
} from '../lib/thesisWorldClassEngine.js';

export default function ThesisSimilarityModal({
  targetProject,
  targetSub,
  targetMilestoneTitle,
  allProjects = [],
  allSubsByProj = {},
  milestonesByProj = {},
  membersByProj = {},
  onClose,
}) {
  const toast = useToast();
  const [scanning, setScanning] = useState(true);
  const [indexingOthers, setIndexingOthers] = useState(false);
  const [statusMsg, setStatusMsg] = useState('Extracting text & building 6-word fingerprint…');
  const [error, setError] = useState('');
  const [wordCount, setWordCount] = useState(0);
  const [matches, setMatches] = useState([]);
  const [archiveCount, setArchiveCount] = useState(0);

  const targetLabel = formatProjectDisplayLabel(targetProject, getProjectMembersList(targetProject, membersByProj));

  async function runScan(indexUnindexedCohort = false) {
    setScanning(true);
    setError('');
    try {
      setStatusMsg(`Reading ${targetSub.file_name}…`);
      const targetText = await extractTextFromStoredThesis(targetSub.file_path, targetSub.file_name, targetSub.mime_type);
      const targetFp = buildWordShingles(targetText, 6);
      setWordCount(targetFp.wordCount);

      if (targetFp.wordCount < 15) {
        setError('This file contains too little selectable text to scan (it may be a scanned image PDF).');
        setScanning(false);
        return;
      }

      // Save/refresh target fingerprint in Supabase archive (ignore gracefully if SQL not run yet)
      await rpc('upsert_thesis_fingerprint', {
        p_submission_id: targetSub.id,
        p_project_id: targetProject.id,
        p_owner_label: targetLabel,
        p_academic_year: targetProject.academic_year || '',
        p_milestone_name: targetMilestoneTitle || 'Chapter',
        p_file_name: targetSub.file_name,
        p_word_count: targetFp.wordCount,
        p_shingles: targetFp.shingles,
        p_sample_text: targetText.slice(0, 12000),
      }).catch(() => {});

      // Fetch all stored fingerprints across current & past academic years
      let storedRows = [];
      const fpRes = await supabase.from('thesis_text_fingerprints').select('*');
      if (!fpRes.error && Array.isArray(fpRes.data)) {
        storedRows = fpRes.data;
      }

      const indexedSubIds = new Set(storedRows.map((r) => r.submission_id));
      indexedSubIds.add(targetSub.id);

      // Optionally index latest drafts of other projects in the current portal so even first-time scan works immediately
      const localComparisons = [...storedRows];
      if (indexUnindexedCohort || storedRows.filter((r) => r.project_id !== targetProject.id).length === 0) {
        setIndexingOthers(true);
        const candidates = [];
        for (const p of allProjects) {
          if (p.id === targetProject.id) continue;
          const pSubs = (allSubsByProj[p.id] || []).filter((s) => {
            const k = detectThesisFileKind(s.file_name, s.mime_type);
            return (k === 'pdf' || k === 'docx') && !indexedSubIds.has(s.id);
          });
          if (pSubs.length) candidates.push({ proj: p, sub: pSubs[0] });
        }
        const limit = Math.min(candidates.length, 15);
        for (let i = 0; i < limit; i++) {
          const { proj, sub } = candidates[i];
          setStatusMsg(`Indexing cohort draft ${i + 1}/${limit} (${sub.file_name})…`);
          try {
            const txt = await extractTextFromStoredThesis(sub.file_path, sub.file_name, sub.mime_type);
            const fp = buildWordShingles(txt, 6);
            const owner = formatProjectDisplayLabel(proj, getProjectMembersList(proj, membersByProj));
            const mTitle = (milestonesByProj[proj.id] || []).find((m) => m.id === sub.milestone_id)?.title || 'Chapter';
            const row = {
              submission_id: sub.id,
              project_id: proj.id,
              owner_label: owner,
              academic_year: proj.academic_year || '',
              milestone_name: mTitle,
              file_name: sub.file_name,
              word_count: fp.wordCount,
              shingles: fp.shingles,
              sample_text: txt.slice(0, 12000),
            };
            localComparisons.push(row);
            await rpc('upsert_thesis_fingerprint', {
              p_submission_id: sub.id,
              p_project_id: proj.id,
              p_owner_label: owner,
              p_academic_year: proj.academic_year || '',
              p_milestone_name: mTitle,
              p_file_name: sub.file_name,
              p_word_count: fp.wordCount,
              p_shingles: fp.shingles,
              p_sample_text: txt.slice(0, 12000),
            }).catch(() => {});
          } catch {
            // Skip unreadable draft cleanly
          }
        }
        setIndexingOthers(false);
      }

      // Compare target against every OTHER project's fingerprint
      const others = localComparisons.filter((r) => r.project_id !== targetProject.id && Array.isArray(r.shingles) && r.shingles.length > 0);
      setArchiveCount(others.length);

      const results = [];
      for (const cand of others) {
        const score = compareFingerprints(targetFp.shingles, cand.shingles);
        if (score.containmentPct >= 3 || score.overlapCount >= 3) {
          const passages = cand.sample_text ? findMatchingPassages(targetText, cand.sample_text, 8) : [];
          results.push({
            ...cand,
            ...score,
            passages,
          });
        }
      }
      results.sort((a, b) => b.containmentPct - a.containmentPct);
      setMatches(results);
    } catch (e) {
      setError(e.message || 'Could not complete similarity scan.');
    } finally {
      setScanning(false);
      setIndexingOthers(false);
    }
  }

  useEffect(() => {
    runScan(false);
  }, [targetSub?.id]);

  const highestPct = matches.length ? matches[0].containmentPct : 0;

  function exportReportPdf() {
    const lines = buildSimilarityReportPdfLines({
      targetLabel,
      fileName: targetSub.file_name,
      wordCount,
      matches,
    });
    const blob = buildTypedResponsePdfBlob({
      title: 'Cohort & Past-Thesis Similarity Report',
      studentLine: `${targetLabel} · ${targetSub.file_name}`,
      submittedAt: new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      body: lines.join('\n'),
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Similarity_Report_${targetSub.version_no}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
    toast('Downloaded Similarity Report PDF.');
  }

  return (
    <Modal
      title="Cohort & Past-Thesis Similarity Scanner"
      wide
      onClose={onClose}
      footer={
        <div className="between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={scanning} onClick={() => runScan(true)}>
              <Icon name="refresh" size={14} /> {indexingOthers ? 'Indexing Archive…' : 'Index & Rescan All Cohorts'}
            </button>
            <button type="button" className="btn btn-sm" disabled={scanning || Boolean(error)} onClick={exportReportPdf}>
              <Icon name="printer" size={14} /> Export Report PDF
            </button>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>Close</button>
        </div>
      }
    >
      <div className="stack-sm">
        <div className="between card-soft" style={{ padding: '12px 16px', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="small" style={{ fontWeight: 600 }}>{targetSub.file_name}</div>
            <div className="tiny muted">
              {targetLabel} · {targetMilestoneTitle} v{targetSub.version_no} · {wordCount.toLocaleString()} words scanned against {archiveCount} other project draft{archiveCount === 1 ? '' : 's'}
            </div>
          </div>
          {!scanning && !error && (
            <div style={{ textAlign: 'right' }}>
              <div className="tiny muted">Highest Cohort Match</div>
              <strong
                className="mono"
                style={{
                  fontSize: 22,
                  color: highestPct >= 30 ? 'var(--red)' : highestPct >= 15 ? 'var(--amber)' : 'var(--teal)',
                }}
              >
                {highestPct}%
              </strong>
            </div>
          )}
        </div>

        {scanning ? (
          <Loading label={statusMsg} />
        ) : error ? (
          <div className="notice notice-warn small">{error}</div>
        ) : matches.length === 0 ? (
          <div className="card-soft" style={{ padding: 24, textAlign: 'center' }}>
            <strong className="small" style={{ color: 'var(--teal)' }}>Original Draft — No Significant Overlap Found</strong>
            <div className="tiny muted" style={{ marginTop: 6 }}>
              Compared against {archiveCount} indexed thesis draft{archiveCount === 1 ? '' : 's'} across your current cohort and archived years (6-word rolling shingle check).
            </div>
          </div>
        ) : (
          <div className="stack-sm" style={{ maxHeight: 410, overflowY: 'auto' }}>
            {matches.map((m, i) => (
              <div key={m.submission_id || i} className="card stack-sm" style={{ padding: 14 }}>
                <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong className="small">{m.owner_label}</strong>
                    <div className="tiny muted">
                      {m.academic_year || 'Archive'} · {m.milestone_name} · {m.file_name}
                    </div>
                  </div>
                  <span
                    className={`badge mono ${m.band === 'high' ? 'badge-red' : m.band === 'moderate' ? 'badge-amber' : 'badge-teal'}`}
                  >
                    {m.containmentPct}% Match · {m.band === 'high' ? 'High Risk' : m.band === 'moderate' ? 'Review' : 'Low'}
                  </span>
                </div>
                {m.passages?.length > 0 && (
                  <div className="stack-xs" style={{ paddingTop: 6, borderTop: '1px solid var(--line-2)' }}>
                    <div className="tiny muted"><strong>Matching Excerpts:</strong></div>
                    {m.passages.slice(0, 3).map((p, pi) => (
                      <div key={pi} className="tiny" style={{ padding: '6px 10px', borderRadius: 6, background: 'var(--red-50)', color: 'var(--text)' }}>
                        “…{p.excerpt}…” <span className="mono muted">({p.wordCount} words)</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
