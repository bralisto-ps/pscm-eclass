// ============================================================================
// PSCM E-Class — World-Class Thesis Supervision Engines
// 1. Confidential Peer Contribution Evaluation (Anti-Free-Rider Factor)
// 2. Paragraph & Word-Level Thesis Draft Diff Engine (v1 -> v2)
// 3. Local Cross-Cohort & Past-Thesis Similarity Scanner (6-Word Shingles)
// 4. Viva / Defence Panel Auto-Scheduler, Conflict Detector & Examiner Packet
// ============================================================================

import { sanitizeSpreadsheetCell, getProjectMembersList, formatProjectDisplayLabel } from './thesisEngine.js';

// ----------------------------------------------------------------------------
// 1. CONFIDENTIAL PEER CONTRIBUTION ENGINE
// ----------------------------------------------------------------------------
export const PEER_CRITERIA = [
  { id: 'research_score', label: 'Research & Data Collection', hint: 'Literature search, fieldwork, and analysis' },
  { id: 'writing_score', label: 'Drafting & Editing', hint: 'Chapter writing quality and formatting' },
  { id: 'reliability_score', label: 'Reliability & Deadlines', hint: 'Attending group meetings and delivering on time' },
  { id: 'teamwork_score', label: 'Teamwork & Communication', hint: 'Responsiveness and constructive collaboration' },
];

export function computePeerContributionSummary(members = [], peerReviews = []) {
  const byRatee = new Map();
  const raterSet = new Set();

  for (const m of members) {
    const idx = String(m.student_index_no || '').toUpperCase();
    byRatee.set(idx, {
      student_index_no: m.student_index_no,
      student_name: m.student_name,
      is_leader: Boolean(m.is_leader),
      ratingsReceived: 0,
      researchAvg: null,
      writingAvg: null,
      reliabilityAvg: null,
      teamworkAvg: null,
      overallAvg: null,
      factor: 1,
      suggestedAdj: 0,
      isFreeRiderFlag: false,
      comments: [],
    });
  }

  const acc = new Map();
  for (const rev of peerReviews || []) {
    const rater = String(rev.rater_index_no || '').toUpperCase();
    const ratee = String(rev.ratee_index_no || '').toUpperCase();
    if (!rater || !ratee || rater === ratee) continue;
    raterSet.add(rater);
    if (!acc.has(ratee)) acc.set(ratee, { r: 0, w: 0, rel: 0, t: 0, n: 0, comments: [] });
    const a = acc.get(ratee);
    a.r += Number(rev.research_score || 3);
    a.w += Number(rev.writing_score || 3);
    a.rel += Number(rev.reliability_score || 3);
    a.t += Number(rev.teamwork_score || 3);
    a.n += 1;
    if (String(rev.comment || '').trim()) {
      a.comments.push(String(rev.comment).trim());
    }
  }

  const avgs = [];
  for (const [idx, entry] of byRatee.entries()) {
    const a = acc.get(idx);
    if (a && a.n > 0) {
      entry.ratingsReceived = a.n;
      entry.researchAvg = Number((a.r / a.n).toFixed(2));
      entry.writingAvg = Number((a.w / a.n).toFixed(2));
      entry.reliabilityAvg = Number((a.rel / a.n).toFixed(2));
      entry.teamworkAvg = Number((a.t / a.n).toFixed(2));
      entry.overallAvg = Number(((a.r + a.w + a.rel + a.t) / (4 * a.n)).toFixed(2));
      entry.comments = a.comments;
      avgs.push(entry.overallAvg);
    }
  }

  const groupMean = avgs.length
    ? Number((avgs.reduce((s, x) => s + x, 0) / avgs.length).toFixed(2))
    : null;

  for (const entry of byRatee.values()) {
    if (entry.overallAvg !== null && groupMean && groupMean > 0) {
      const ratio = entry.overallAvg / groupMean;
      entry.factor = Number(Math.max(0.5, Math.min(1.2, ratio)).toFixed(2));
      // Translate peer delta cleanly into suggested mark adjustment (-10 to +4)
      const delta = entry.overallAvg - groupMean;
      if (entry.overallAvg < 2.5) {
        entry.suggestedAdj = -8;
      } else if (entry.overallAvg < 3.0) {
        entry.suggestedAdj = -5;
      } else if (delta <= -0.8) {
        entry.suggestedAdj = -4;
      } else if (delta >= 0.6 && entry.overallAvg >= 4.4) {
        entry.suggestedAdj = 3;
      } else {
        entry.suggestedAdj = Number(Math.max(-6, Math.min(3, Math.round(delta * 3))).toFixed(1));
      }
      entry.isFreeRiderFlag = entry.overallAvg < 3.0 || (groupMean - entry.overallAvg) >= 1.0;
    }
  }

  const list = [...byRatee.values()];
  return {
    members: list,
    byIndex: Object.fromEntries(list.map((x) => [String(x.student_index_no || '').toUpperCase(), x])),
    respondedCount: raterSet.size,
    totalMembers: members.length,
    groupMean,
    freeRiderCount: list.filter((x) => x.isFreeRiderFlag).length,
  };
}

// ----------------------------------------------------------------------------
// 2. PARAGRAPH & WORD-LEVEL THESIS DRAFT DIFF ENGINE (v1 -> v2)
// ----------------------------------------------------------------------------
export function extractParagraphs(text = '') {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n{2,}|\n(?=[A-Z0-9#•\-])/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0);
}

function lcsMatrix(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }
  return dp;
}

export function computeWordDiff(oldText = '', newText = '') {
  const a = String(oldText || '').trim().split(/\s+/).filter(Boolean);
  const b = String(newText || '').trim().split(/\s+/).filter(Boolean);
  if (a.length * b.length > 45000) {
    // Graceful fallback for huge paragraphs so UI never freezes
    return [
      ...(a.length ? [{ type: 'removed', text: a.join(' ') }] : []),
      ...(b.length ? [{ type: 'added', text: b.join(' ') }] : []),
    ];
  }
  const dp = lcsMatrix(a, b);
  const raw = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      raw.push({ type: 'same', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'removed', text: a[i] });
      i++;
    } else {
      raw.push({ type: 'added', text: b[j] });
      j++;
    }
  }
  while (i < a.length) { raw.push({ type: 'removed', text: a[i++] }); }
  while (j < b.length) { raw.push({ type: 'added', text: b[j++] }); }

  // Merge consecutive tokens of the same type for clean rendering
  const merged = [];
  for (const tok of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === tok.type) prev.text += ` ${tok.text}`;
    else merged.push({ ...tok });
  }
  return merged;
}

function paragraphSimilarity(p1, p2) {
  const w1 = new Set(String(p1).toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  const w2 = new Set(String(p2).toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  if (!w1.size || !w2.size) return 0;
  let inter = 0;
  for (const w of w1) if (w2.has(w)) inter++;
  return inter / Math.max(w1.size, w2.size);
}

export function computeDocumentDiff(oldText = '', newText = '') {
  const oldParas = extractParagraphs(oldText).slice(0, 350);
  const newParas = extractParagraphs(newText).slice(0, 350);
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const aNorm = oldParas.map(norm);
  const bNorm = newParas.map(norm);
  const dp = lcsMatrix(aNorm, bNorm);

  const rawOps = [];
  let i = 0;
  let j = 0;
  while (i < oldParas.length && j < newParas.length) {
    if (aNorm[i] === bNorm[j]) {
      rawOps.push({ type: 'unchanged', oldIndex: i + 1, newIndex: j + 1, oldText: oldParas[i], newText: newParas[j] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rawOps.push({ type: 'removed', oldIndex: i + 1, newIndex: null, oldText: oldParas[i], newText: '' });
      i++;
    } else {
      rawOps.push({ type: 'added', oldIndex: null, newIndex: j + 1, oldText: '', newText: newParas[j] });
      j++;
    }
  }
  while (i < oldParas.length) {
    rawOps.push({ type: 'removed', oldIndex: i + 1, newIndex: null, oldText: oldParas[i], newText: '' });
    i++;
  }
  while (j < newParas.length) {
    rawOps.push({ type: 'added', oldIndex: null, newIndex: j + 1, oldText: '', newText: newParas[j] });
    j++;
  }

  // Pair adjacent removed + added blocks that share >= 28% vocabulary into "modified" word-level diffs
  const blocks = [];
  let k = 0;
  while (k < rawOps.length) {
    const cur = rawOps[k];
    const next = rawOps[k + 1];
    if (cur.type === 'removed' && next && next.type === 'added' && paragraphSimilarity(cur.oldText, next.newText) >= 0.28) {
      blocks.push({
        type: 'modified',
        oldIndex: cur.oldIndex,
        newIndex: next.newIndex,
        oldText: cur.oldText,
        newText: next.newText,
        tokens: computeWordDiff(cur.oldText, next.newText),
      });
      k += 2;
    } else {
      blocks.push(cur);
      k += 1;
    }
  }

  let wordsAdded = 0;
  let wordsRemoved = 0;
  let changedBlocks = 0;
  for (const b of blocks) {
    if (b.type === 'added') {
      changedBlocks++;
      wordsAdded += b.newText.split(/\s+/).filter(Boolean).length;
    } else if (b.type === 'removed') {
      changedBlocks++;
      wordsRemoved += b.oldText.split(/\s+/).filter(Boolean).length;
    } else if (b.type === 'modified') {
      changedBlocks++;
      for (const t of b.tokens || []) {
        const cnt = t.text.split(/\s+/).filter(Boolean).length;
        if (t.type === 'added') wordsAdded += cnt;
        else if (t.type === 'removed') wordsRemoved += cnt;
      }
    }
  }

  const totalBlocks = blocks.length || 1;
  const pctChanged = Math.round((changedBlocks / totalBlocks) * 100);

  return {
    blocks,
    stats: {
      oldParagraphs: oldParas.length,
      newParagraphs: newParas.length,
      changedBlocks,
      unchangedBlocks: blocks.length - changedBlocks,
      wordsAdded,
      wordsRemoved,
      pctChanged,
    },
  };
}

export function buildDiffSummaryPdfLines({ projectLabel, milestoneTitle, oldLabel, newLabel, diff }) {
  const lines = [
    'THESIS DRAFT REVISION COMPARISON REPORT',
    `Project / Supervisee: ${projectLabel || '—'}`,
    `Milestone:            ${milestoneTitle || '—'}`,
    `Comparing:            ${oldLabel}  -->  ${newLabel}`,
    `Summary:              +${diff.stats.wordsAdded} words added | -${diff.stats.wordsRemoved} words removed | ${diff.stats.changedBlocks} sections revised (${diff.stats.pctChanged}% changed)`,
    '------------------------------------------------------------------------',
  ];
  const changed = diff.blocks.filter((b) => b.type !== 'unchanged');
  if (!changed.length) {
    lines.push('No textual differences detected between these two versions.');
    return lines;
  }
  changed.slice(0, 60).forEach((b, idx) => {
    if (b.type === 'added') {
      lines.push(`${idx + 1}. [ADDED · New Para #${b.newIndex}]`);
      lines.push(`   + ${b.newText}`);
    } else if (b.type === 'removed') {
      lines.push(`${idx + 1}. [REMOVED · Old Para #${b.oldIndex}]`);
      lines.push(`   - ${b.oldText}`);
    } else {
      lines.push(`${idx + 1}. [REVISED · Para #${b.oldIndex} -> #${b.newIndex}]`);
      lines.push(`   Before: ${b.oldText}`);
      lines.push(`   After:  ${b.newText}`);
    }
    lines.push('');
  });
  return lines;
}

// ----------------------------------------------------------------------------
// 3. LOCAL COHORT & PAST-THESIS SIMILARITY SCANNER (ZERO TURNITIN FEES)
// ----------------------------------------------------------------------------
export function normalizeSimilarityWords(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

// Fast FNV-1a 32-bit hash for compact shingle fingerprinting
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function buildWordShingles(text = '', k = 6, maxShingles = 1200) {
  const words = normalizeSimilarityWords(text);
  if (words.length < k) {
    return { wordCount: words.length, shingles: [] };
  }
  const set = new Set();
  for (let i = 0; i <= words.length - k; i++) {
    const gram = words.slice(i, i + k).join(' ');
    set.add(fnv1a(gram));
    if (set.size >= maxShingles) break;
  }
  return {
    wordCount: words.length,
    shingles: [...set],
  };
}

export function compareFingerprints(shinglesA = [], shinglesB = []) {
  if (!shinglesA.length || !shinglesB.length) {
    return { containmentPct: 0, jaccardPct: 0, overlapCount: 0, band: 'low' };
  }
  const setA = new Set(shinglesA);
  const setB = new Set(shinglesB);
  let overlap = 0;
  for (const s of setA) {
    if (setB.has(s)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  const containmentPct = Math.round((overlap / Math.max(1, setA.size)) * 100);
  const jaccardPct = Math.round((overlap / Math.max(1, union)) * 100);
  const band = containmentPct >= 30 ? 'high' : containmentPct >= 15 ? 'moderate' : 'low';
  return { containmentPct, jaccardPct, overlapCount: overlap, band };
}

export function findMatchingPassages(textA = '', textB = '', minWords = 8) {
  const wordsA = normalizeSimilarityWords(textA);
  const wordsB = normalizeSimilarityWords(textB);
  if (wordsA.length < minWords || wordsB.length < minWords) return [];

  const indexB = new Map();
  for (let j = 0; j <= wordsB.length - minWords; j++) {
    const key = wordsB.slice(j, j + minWords).join(' ');
    if (!indexB.has(key)) indexB.set(key, j);
  }

  const passages = [];
  let i = 0;
  while (i <= wordsA.length - minWords && passages.length < 8) {
    const key = wordsA.slice(i, i + minWords).join(' ');
    if (indexB.has(key)) {
      const startB = indexB.get(key);
      let len = minWords;
      while (i + len < wordsA.length && startB + len < wordsB.length && wordsA[i + len] === wordsB[startB + len] && len < 60) {
        len++;
      }
      passages.push({
        wordCount: len,
        excerpt: wordsA.slice(i, i + len).join(' '),
      });
      i += len;
    } else {
      i += 1;
    }
  }
  return passages;
}

export function buildSimilarityReportPdfLines({ targetLabel, fileName, wordCount, matches = [] }) {
  const topPct = matches.length ? Math.max(...matches.map((m) => m.containmentPct)) : 0;
  const lines = [
    'PSCM E-CLASS COHORT & PAST-THESIS SIMILARITY REPORT',
    `Document:        ${fileName || '—'} (${wordCount || 0} words indexed)`,
    `Supervisee:      ${targetLabel || '—'}`,
    `Highest Match:   ${topPct}% (${topPct >= 30 ? 'HIGH SIMILARITY — REVIEW REQUIRED' : topPct >= 15 ? 'MODERATE OVERLAP' : 'LOW / ORIGINAL'})`,
    `Generated:       ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    '------------------------------------------------------------------------',
  ];
  if (!matches.length) {
    lines.push('No significant textual overlap detected against indexed cohort or past-year theses.');
    return lines;
  }
  matches.forEach((m, idx) => {
    lines.push(`${idx + 1}. ${m.owner_label} (${m.academic_year || 'Archive'}) — ${m.containmentPct}% Match [${String(m.band).toUpperCase()}]`);
    lines.push(`   Source File: ${m.file_name || m.milestone_name || 'Draft'} (${m.overlapCount} matching 6-word shingles)`);
    (m.passages || []).slice(0, 3).forEach((p) => {
      lines.push(`   Matched Passage (${p.wordCount} words): "${p.excerpt}"`);
    });
    lines.push('');
  });
  return lines;
}

// ----------------------------------------------------------------------------
// 4. VIVA / DEFENCE PANEL AUTO-SCHEDULER & EXAMINER PACKET
// ----------------------------------------------------------------------------
export function timeToMinutes(hhmm = '09:00') {
  const [h, m] = String(hhmm || '09:00').split(':').map((x) => parseInt(x, 10) || 0);
  return h * 60 + m;
}

export function minutesToTime(totalMins) {
  const clamped = ((totalMins % 1440) + 1440) % 1440;
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function generateDefenceSlots({
  projects = [],
  defenceDate,
  startTime = '09:00',
  durationMins = 25,
  breakMins = 5,
  venue = '',
  panelChair = '',
  internalExaminer = '',
  externalExaminer = '',
}) {
  let cursor = timeToMinutes(startTime);
  const dur = Math.max(10, Math.min(180, Number(durationMins) || 25));
  const brk = Math.max(0, Math.min(60, Number(breakMins) || 0));

  return projects.map((p) => {
    const slotStart = minutesToTime(cursor);
    const slotEnd = minutesToTime(cursor + dur);
    cursor += dur + brk;
    return {
      project_id: p.id,
      defence_date: defenceDate,
      start_time: slotStart,
      end_time: slotEnd,
      duration_mins: dur,
      venue: venue.trim(),
      panel_chair: panelChair.trim(),
      internal_examiner: internalExaminer.trim(),
      external_examiner: externalExaminer.trim(),
      status: 'scheduled',
    };
  });
}

export function detectDefenceConflicts(schedules = []) {
  const conflicts = [];
  const valid = schedules.filter((s) => s.defence_date && s.start_time && s.status !== 'deferred');
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i];
      const b = valid[j];
      if (a.defence_date !== b.defence_date) continue;
      // Same venue (or blank venue) overlap check
      const sameVenue = !a.venue || !b.venue || a.venue.toLowerCase() === b.venue.toLowerCase();
      if (!sameVenue) continue;
      const aStart = timeToMinutes(a.start_time);
      const aEnd = aStart + (Number(a.duration_mins) || 25);
      const bStart = timeToMinutes(b.start_time);
      const bEnd = bStart + (Number(b.duration_mins) || 25);
      if (aStart < bEnd && bStart < aEnd) {
        conflicts.push({ aProjectId: a.project_id, bProjectId: b.project_id, date: a.defence_date, venue: a.venue || 'TBA' });
      }
    }
  }
  return conflicts;
}

export function buildExaminerPacketSheets(projects = [], schedulesByProj = {}, membersByProj = {}) {
  const rows = [
    [
      'Date',
      'Time Slot',
      'Venue',
      'Candidate / Group',
      'Members & Index Nos',
      'Level',
      'Thesis Title',
      'Panel Chair',
      'Internal Examiner',
      'External Examiner',
      'Status',
      'Examiner Notes',
    ],
  ];

  const scheduled = projects
    .filter((p) => schedulesByProj[p.id])
    .sort((a, b) => {
      const sa = schedulesByProj[a.id];
      const sb = schedulesByProj[b.id];
      const d = String(sa.defence_date || '').localeCompare(String(sb.defence_date || ''));
      if (d !== 0) return d;
      return String(sa.start_time || '').localeCompare(String(sb.start_time || ''));
    });

  for (const p of scheduled) {
    const s = schedulesByProj[p.id];
    const mems = getProjectMembersList(p, membersByProj);
    const endTime = minutesToTime(timeToMinutes(s.start_time) + (Number(s.duration_mins) || 25));
    rows.push([
      sanitizeSpreadsheetCell(s.defence_date),
      sanitizeSpreadsheetCell(`${s.start_time} – ${endTime}`),
      sanitizeSpreadsheetCell(s.venue || 'TBA'),
      sanitizeSpreadsheetCell(formatProjectDisplayLabel(p, mems)),
      sanitizeSpreadsheetCell(mems.map((m) => `${m.student_index_no} ${m.student_name}`).join('; ')),
      sanitizeSpreadsheetCell(p.degree_level),
      sanitizeSpreadsheetCell(p.title),
      sanitizeSpreadsheetCell(s.panel_chair || ''),
      sanitizeSpreadsheetCell(s.internal_examiner || ''),
      sanitizeSpreadsheetCell(s.external_examiner || ''),
      sanitizeSpreadsheetCell(s.status || 'scheduled'),
      sanitizeSpreadsheetCell(s.examiner_notes || ''),
    ]);
  }

  return [
    {
      name: 'Defence Day Schedule',
      rows,
      widths: [13, 15, 20, 22, 38, 9, 40, 20, 20, 20, 12, 30],
    },
  ];
}

export function buildExaminerPacketPdfLines({ projects = [], schedulesByProj = {}, membersByProj = {}, supervisorName = 'Supervisor' }) {
  const scheduled = projects
    .filter((p) => schedulesByProj[p.id])
    .sort((a, b) => {
      const sa = schedulesByProj[a.id];
      const sb = schedulesByProj[b.id];
      const d = String(sa.defence_date || '').localeCompare(String(sb.defence_date || ''));
      if (d !== 0) return d;
      return String(sa.start_time || '').localeCompare(String(sb.start_time || ''));
    });

  const lines = [
    'OFFICIAL VIVA VOCE & DEFENCE DAY EXAMINER PACKET',
    `Coordinator / Supervisor: ${supervisorName}`,
    `Total Candidates / Groups Scheduled: ${scheduled.length}`,
    `Generated: ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    '========================================================================',
  ];

  if (!scheduled.length) {
    lines.push('No defence slots scheduled yet.');
    return lines;
  }

  scheduled.forEach((p, idx) => {
    const s = schedulesByProj[p.id];
    const mems = getProjectMembersList(p, membersByProj);
    const endTime = minutesToTime(timeToMinutes(s.start_time) + (Number(s.duration_mins) || 25));
    lines.push(
      '',
      `SLOT ${idx + 1}: ${s.defence_date} | ${s.start_time} - ${endTime} (${s.duration_mins} min) | Venue: ${s.venue || 'TBA'}`,
      `Candidate / Group: ${formatProjectDisplayLabel(p, mems)} [${p.degree_level}]`,
      `Members:           ${mems.map((m) => `${m.student_name} (${m.student_index_no})`).join(', ')}`,
      `Thesis Title:      ${p.title}`,
      `Panel:             Chair: ${s.panel_chair || '—'} | Internal: ${s.internal_examiner || '—'} | External: ${s.external_examiner || '—'}`,
    );
    if (p.abstract) lines.push(`Abstract:          ${p.abstract.slice(0, 320)}`);
    if (s.examiner_notes) lines.push(`Panel Notes:       ${s.examiner_notes}`);
    lines.push('------------------------------------------------------------------------');
  });

  return lines;
}
