// Pure, zero-dependency engine for the PSCM E-Class Thesis & Dissertation Supervision Portal.

export const DEGREE_LEVELS = ['HND', 'BSc', 'BBA', 'MSc', 'MBA', 'MPhil', 'PhD'];

export const MILESTONE_TEMPLATES = {
  undergrad: [
    { stage_key: 'proposal', title: 'Topic Proposal & Synopsis', sort_order: 1 },
    { stage_key: 'chapter_1', title: 'Chapter 1: Introduction & Background', sort_order: 2 },
    { stage_key: 'chapter_2', title: 'Chapter 2: Literature Review', sort_order: 3 },
    { stage_key: 'chapter_3', title: 'Chapter 3: Research Methodology', sort_order: 4 },
    { stage_key: 'chapter_4', title: 'Chapter 4: Data Analysis & Findings', sort_order: 5 },
    { stage_key: 'chapter_5', title: 'Chapter 5: Conclusions & Recommendations', sort_order: 6 },
    { stage_key: 'final_draft', title: 'Full Draft & Plagiarism Clearance', sort_order: 7 },
  ],
  masters: [
    { stage_key: 'proposal', title: 'Research Proposal & Objectives', sort_order: 1 },
    { stage_key: 'ethics', title: 'Instrument & Ethics Approval', sort_order: 2 },
    { stage_key: 'chapter_1', title: 'Chapter 1: Introduction', sort_order: 3 },
    { stage_key: 'chapter_2', title: 'Chapter 2: Literature & Conceptual Framework', sort_order: 4 },
    { stage_key: 'chapter_3', title: 'Chapter 3: Methodology & Sampling', sort_order: 5 },
    { stage_key: 'chapter_4', title: 'Chapter 4: Empirical Analysis & Discussion', sort_order: 6 },
    { stage_key: 'chapter_5', title: 'Chapter 5: Contributions & Recommendations', sort_order: 7 },
    { stage_key: 'final_draft', title: 'Full Dissertation & Viva Readiness', sort_order: 8 },
  ],
  doctoral: [
    { stage_key: 'concept', title: 'Concept Note & Research Gap', sort_order: 1 },
    { stage_key: 'proposal_defence', title: 'Proposal & Confirmation Defence', sort_order: 2 },
    { stage_key: 'ethics_field', title: 'Ethics Clearance & Fieldwork Protocol', sort_order: 3 },
    { stage_key: 'lit_review', title: 'Systematic Literature & Theory Chapter', sort_order: 4 },
    { stage_key: 'methodology', title: 'Research Design & Methodology Chapter', sort_order: 5 },
    { stage_key: 'findings', title: 'Empirical Findings & Modelling', sort_order: 6 },
    { stage_key: 'discussion', title: 'Discussion & Theoretical Contributions', sort_order: 7 },
    { stage_key: 'full_thesis', title: 'Complete Thesis Submission', sort_order: 8 },
    { stage_key: 'viva_corrections', title: 'Viva Voce & Post-Defence Corrections', sort_order: 9 },
  ],
};

export function getMilestonesForDegree(degreeLevel = 'BSc') {
  const lvl = String(degreeLevel || 'BSc').toUpperCase();
  if (lvl === 'PHD') return MILESTONE_TEMPLATES.doctoral.map((m) => ({ ...m }));
  if (lvl === 'MSC' || lvl === 'MBA' || lvl === 'MPHIL') {
    return MILESTONE_TEMPLATES.masters.map((m) => ({ ...m }));
  }
  return MILESTONE_TEMPLATES.undergrad.map((m) => ({ ...m }));
}

export const MILESTONE_STATUS_META = {
  not_started: { label: 'Not Started', cls: 'badge-muted', color: '#64748b' },
  submitted: { label: 'Needs Review', cls: 'badge-amber', color: '#d97706' },
  under_review: { label: 'Under Review', cls: 'badge-blue', color: '#2563eb' },
  revisions_requested: { label: 'Revisions Needed', cls: 'badge-red', color: '#dc2626' },
  approved: { label: 'Approved', cls: 'badge-teal', color: '#0f766e' },
};

export const ETHICS_STATUS_META = {
  not_required: { label: 'Not Required', cls: 'badge-muted' },
  pending: { label: 'Ethics Pending', cls: 'badge-amber' },
  submitted: { label: 'Ethics Submitted', cls: 'badge-blue' },
  approved: { label: 'Ethics Cleared', cls: 'badge-teal' },
};

export const PROJECT_STATUS_META = {
  active: { label: 'Active Supervision', cls: 'badge-blue' },
  submitted_for_defence: { label: 'Ready for Defence', cls: 'badge-teal' },
  completed: { label: 'Completed / Graduated', cls: 'badge-teal' },
  on_hold: { label: 'On Hold', cls: 'badge-amber' },
};

export const THESIS_RUBRIC_CRITERIA = [
  { id: 'problem', label: 'Problem Statement & Research Objectives', max: 15, hint: 'Clarity of research gap, scope, and measurable objectives' },
  { id: 'literature', label: 'Literature Review & Theoretical Grounding', max: 20, hint: 'Critical synthesis of recent peer-reviewed scholarship & framework' },
  { id: 'methodology', label: 'Methodology, Sampling & Ethics Rigour', max: 20, hint: 'Appropriate research design, validity, reliability, and ethical compliance' },
  { id: 'analysis', label: 'Data Analysis, Results & Discussion', max: 25, hint: 'Statistical/qualitative rigour linked directly back to objectives' },
  { id: 'writing', label: 'Academic Writing, Structure & Referencing', max: 10, hint: 'Coherence, scholarly tone, and APA/Harvard citation accuracy' },
  { id: 'viva', label: 'Originality, Practical Impact & Viva Readiness', max: 10, hint: 'Managerial/policy relevance and defence preparedness' },
];

export const THESIS_ANNOTATION_SNIPPETS = [
  { id: 'cite', title: 'Add recent citation', text: 'Support this claim with a recent peer-reviewed citation (2021 or newer).' },
  { id: 'obj', title: 'Link to objective', text: 'Explicitly tie this section back to your stated Research Objectives in Chapter 1.' },
  { id: 'sample', title: 'Justify sample size', text: 'Provide a formal justification (e.g., Yamane, Krejcie & Morgan, or G*Power) for this sample size.' },
  { id: 'apa', title: 'Citation / APA format', text: 'Check in-text citation formatting and ensure this source appears in the Reference List.' },
  { id: 'clarity', title: 'Tighten academic tone', text: 'Rewrite this paragraph more concisely in formal academic prose; avoid unsupported generalisations.' },
  { id: 'data', title: 'Interpret table/figure', text: 'Do not merely repeat numbers from the table — interpret what the result means for procurement practice.' },
  { id: 'strong', title: 'Strong section', text: 'Well-argued section with strong synthesis of literature and practical PSCM relevance.' },
];

export function computeThesisRubricTotal(scores = {}) {
  let earned = 0;
  let maxTotal = 0;
  let filled = 0;
  for (const c of THESIS_RUBRIC_CRITERIA) {
    maxTotal += c.max;
    const raw = scores?.[c.id];
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
      earned += Math.max(0, Math.min(c.max, Number(raw)));
      filled += 1;
    }
  }
  const pct = maxTotal > 0 ? Math.round((earned / maxTotal) * 100) : 0;
  let gradeBand = 'Unscored';
  if (filled > 0) {
    if (pct >= 80) gradeBand = 'Distinction / First Class';
    else if (pct >= 70) gradeBand = 'Very Good / 2:1';
    else if (pct >= 60) gradeBand = 'Good / 2:2';
    else if (pct >= 50) gradeBand = 'Pass (Revisions Needed)';
    else gradeBand = 'Below Pass Standard';
  }
  return {
    earned: Number(earned.toFixed(1)),
    maxTotal,
    pct,
    filled,
    totalCriteria: THESIS_RUBRIC_CRITERIA.length,
    gradeBand,
  };
}

export function detectThesisFileKind(fileName = '', mimeType = '') {
  const lower = String(fileName || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();
  if (lower.endsWith('.pdf') || mime.includes('pdf')) return 'pdf';
  if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx';
  return 'other';
}

export const THESIS_MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['pdf', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'zip', 'png', 'jpg', 'jpeg']);

export function validateThesisUploadFile(file) {
  if (!file) return { ok: false, error: 'Choose a file to upload.' };
  const name = String(file.name || '');
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_EXTS.has(ext)) {
    return {
      ok: false,
      error: 'Unsupported file format. Upload a PDF (recommended for inline page annotations), Word (.docx/.doc), Excel, PowerPoint, ZIP, or image.',
    };
  }
  if (Number(file.size) > THESIS_MAX_BYTES) {
    return { ok: false, error: 'File exceeds the 25 MB thesis upload limit. Compress large images or export a compressed PDF.' };
  }
  return { ok: true, kind: detectThesisFileKind(name, file.type) };
}

export function daysBetween(fromIso, toMs = Date.now()) {
  if (!fromIso) return null;
  const start = new Date(fromIso).getTime();
  if (Number.isNaN(start)) return null;
  return Math.max(0, Math.floor((toMs - start) / 86400000));
}

export function analyzeProjectHealth(project, milestones = [], submissions = [], meetings = [], nowMs = Date.now()) {
  const totalMilestones = milestones.length;
  const approvedCount = milestones.filter((m) => m.status === 'approved').length;
  const submittedCount = milestones.filter((m) => m.status === 'submitted' || m.status === 'under_review').length;
  const revisionsCount = milestones.filter((m) => m.status === 'revisions_requested').length;

  // Weighted progress: approved = 1.0, revisions/under_review = 0.6, submitted = 0.45
  let weightSum = 0;
  for (const m of milestones) {
    if (m.status === 'approved') weightSum += 1;
    else if (m.status === 'under_review' || m.status === 'revisions_requested') weightSum += 0.6;
    else if (m.status === 'submitted') weightSum += 0.45;
  }
  const progressPct = totalMilestones > 0 ? Math.round((weightSum / totalMilestones) * 100) : 0;

  // Pending reviews awaiting supervisor
  const pendingSubs = submissions.filter((s) => s.review_status === 'pending' || s.review_status === 'under_review');
  const oldestPendingDays = pendingSubs.length
    ? Math.max(...pendingSubs.map((s) => daysBetween(s.submitted_at, nowMs) ?? 0))
    : null;

  let slaLevel = 'ok';
  if (oldestPendingDays !== null) {
    if (oldestPendingDays >= 7) slaLevel = 'overdue';
    else if (oldestPendingDays >= 3) slaLevel = 'due_soon';
  }

  // Turnaround times for reviewed submissions
  const turnarounds = submissions
    .filter((s) => s.submitted_at && s.reviewed_at)
    .map((s) => Math.max(0, (new Date(s.reviewed_at).getTime() - new Date(s.submitted_at).getTime()) / 86400000))
    .filter((d) => Number.isFinite(d));
  const avgTurnaroundDays = turnarounds.length
    ? Number((turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length).toFixed(1))
    : null;

  // Last meaningful activity (submission, meeting, or project creation)
  const timestamps = [
    project?.created_at,
    ...submissions.map((s) => s.submitted_at),
    ...submissions.map((s) => s.reviewed_at),
    ...meetings.map((m) => m.meeting_date),
  ]
    .filter(Boolean)
    .map((t) => new Date(t).getTime())
    .filter((t) => !Number.isNaN(t));

  const lastActivityMs = timestamps.length ? Math.max(...timestamps) : nowMs;
  const inactiveDays = Math.max(0, Math.floor((nowMs - lastActivityMs) / 86400000));
  const isActiveProject = project?.status === 'active';
  const isSilentRisk = isActiveProject && pendingSubs.length === 0 && inactiveDays >= 14;

  // Total open annotations (unresolved by student)
  let totalAnnotations = 0;
  let unresolvedAnnotations = 0;
  for (const s of submissions) {
    const anns = Array.isArray(s.annotations) ? s.annotations : [];
    totalAnnotations += anns.length;
    unresolvedAnnotations += anns.filter((a) => !a.studentResolved).length;
  }

  return {
    totalMilestones,
    approvedCount,
    submittedCount,
    revisionsCount,
    progressPct,
    pendingReviewCount: pendingSubs.length,
    oldestPendingDays,
    slaLevel,
    avgTurnaroundDays,
    inactiveDays,
    isSilentRisk,
    meetingCount: meetings.length,
    submissionCount: submissions.length,
    totalAnnotations,
    unresolvedAnnotations,
  };
}

export function computeCohortSummary(projects = [], milestonesByProj = {}, subsByProj = {}, meetingsByProj = {}, nowMs = Date.now()) {
  let pendingReviews = 0;
  let silentCount = 0;
  let defenceReady = 0;
  let totalProgress = 0;
  const turnarounds = [];
  const healthById = {};

  for (const p of projects) {
    const h = analyzeProjectHealth(
      p,
      milestonesByProj[p.id] || [],
      subsByProj[p.id] || [],
      meetingsByProj[p.id] || [],
      nowMs,
    );
    healthById[p.id] = h;
    pendingReviews += h.pendingReviewCount;
    if (h.isSilentRisk) silentCount += 1;
    if (p.status === 'submitted_for_defence' || p.status === 'completed' || h.progressPct >= 95) defenceReady += 1;
    totalProgress += h.progressPct;
    if (h.avgTurnaroundDays !== null) turnarounds.push(h.avgTurnaroundDays);
  }

  const avgTurnaroundDays = turnarounds.length
    ? Number((turnarounds.reduce((a, b) => a + b, 0) / turnarounds.length).toFixed(1))
    : null;
  const avgProgressPct = projects.length ? Math.round(totalProgress / projects.length) : 0;

  return {
    totalSupervisees: projects.length,
    pendingReviews,
    silentCount,
    defenceReady,
    avgProgressPct,
    avgTurnaroundDays,
    healthById,
  };
}

// Neutralize spreadsheet formula prefixes (=, +, -, @) for safe Excel export
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return value;
  const s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

export const WRITTEN_RUBRIC_IDS = ['problem', 'literature', 'methodology', 'analysis', 'writing'];
export const WRITTEN_RUBRIC_MAX = 90;
export const VIVA_RUBRIC_MAX = 10;

export function gradeFromThesisScore(score) {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) {
    return { grade: '—', classification: 'Unscored' };
  }
  const n = Number(score);
  if (n >= 80) return { grade: 'A', classification: 'First Class / Distinction' };
  if (n >= 75) return { grade: 'B+', classification: 'Second Class Upper' };
  if (n >= 70) return { grade: 'B', classification: 'Second Class Upper' };
  if (n >= 65) return { grade: 'C+', classification: 'Second Class Lower' };
  if (n >= 60) return { grade: 'C', classification: 'Second Class Lower' };
  if (n >= 55) return { grade: 'D+', classification: 'Third Class' };
  if (n >= 50) return { grade: 'D', classification: 'Pass' };
  return { grade: 'F', classification: 'Fail' };
}

export function computeWrittenSubtotal(scores = {}) {
  let earned = 0;
  let filled = 0;
  for (const c of THESIS_RUBRIC_CRITERIA) {
    if (!WRITTEN_RUBRIC_IDS.includes(c.id)) continue;
    const raw = scores?.[c.id];
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw))) {
      earned += Math.max(0, Math.min(c.max, Number(raw)));
      filled += 1;
    }
  }
  return {
    earned: Number(earned.toFixed(1)),
    maxTotal: WRITTEN_RUBRIC_MAX,
    filled,
    totalCriteria: WRITTEN_RUBRIC_IDS.length,
  };
}

export function getProjectMembersList(project, membersByProj = {}) {
  if (!project) return [];
  const rows = membersByProj?.[project.id];
  if (Array.isArray(rows) && rows.length > 0) {
    return [...rows].sort((a, b) => {
      if (Boolean(b.is_leader) !== Boolean(a.is_leader)) return b.is_leader ? 1 : -1;
      return String(a.student_index_no || '').localeCompare(String(b.student_index_no || ''));
    });
  }
  return [
    {
      id: `fallback-${project.id}`,
      project_id: project.id,
      student_index_no: project.student_index_no || '',
      student_id: project.student_id || null,
      student_name: project.student_name || project.student_index_no || 'Student',
      is_leader: true,
    },
  ];
}

export function formatProjectDisplayLabel(project, members = []) {
  if (!project) return '';
  if (project.is_group || members.length > 1) {
    const gName = (project.group_name || '').trim() || `Group (${project.student_name || 'Team'})`;
    return gName;
  }
  return project.student_name || project.student_index_no || 'Supervisee';
}

export function parseGroupMembersText(rawText = '') {
  const lines = String(rawText || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const sep = lines[i].includes('\t') ? '\t' : ',';
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && /index|matric|student/i.test(cols[0]) && /name/i.test(cols[1] || '')) continue;
    const index_no = String(cols[0] || '').replace(/\s+/g, '').toUpperCase();
    if (!index_no || seen.has(index_no)) continue;
    seen.add(index_no);
    out.push({
      index_no,
      student_name: cols[1] || index_no,
      is_leader: out.length === 0,
    });
  }
  return out;
}

export function computeStudentThesisScore(project, memberScoreRow = null) {
  const rub = project?.rubric_scores || {};
  const writtenSub = computeWrittenSubtotal(rub);
  const rawWrittenOverride = memberScoreRow?.written_score;
  const hasWrittenOverride = rawWrittenOverride !== null && rawWrittenOverride !== undefined && rawWrittenOverride !== '' && Number.isFinite(Number(rawWrittenOverride));
  const written = hasWrittenOverride
    ? Number(Math.max(0, Math.min(WRITTEN_RUBRIC_MAX, Number(rawWrittenOverride))).toFixed(1))
    : (writtenSub.filled > 0 ? writtenSub.earned : null);

  const rawVivaOverride = memberScoreRow?.viva_score;
  const hasVivaOverride = rawVivaOverride !== null && rawVivaOverride !== undefined && rawVivaOverride !== '' && Number.isFinite(Number(rawVivaOverride));
  const rawProjViva = rub?.viva;
  const hasProjViva = rawProjViva !== null && rawProjViva !== undefined && rawProjViva !== '' && Number.isFinite(Number(rawProjViva));
  const viva = hasVivaOverride
    ? Number(Math.max(0, Math.min(VIVA_RUBRIC_MAX, Number(rawVivaOverride))).toFixed(1))
    : (hasProjViva ? Number(Math.max(0, Math.min(VIVA_RUBRIC_MAX, Number(rawProjViva))).toFixed(1)) : null);

  const rawAdj = memberScoreRow?.contribution_adj;
  const adj = (rawAdj !== null && rawAdj !== undefined && rawAdj !== '' && Number.isFinite(Number(rawAdj)))
    ? Number(Math.max(-20, Math.min(20, Number(rawAdj))).toFixed(1))
    : 0;

  const hasScore = written !== null || viva !== null;
  const finalScore = hasScore
    ? Number(Math.max(0, Math.min(100, (written ?? 0) + (viva ?? 0) + adj)).toFixed(1))
    : null;
  const { grade, classification } = gradeFromThesisScore(finalScore);

  return {
    written,
    viva,
    adj,
    finalScore,
    grade,
    classification,
    hasScore,
    isIndividualWrittenOverride: hasWrittenOverride,
    isIndividualVivaOverride: hasVivaOverride,
    remarks: String(memberScoreRow?.remarks || '').trim(),
  };
}

export function buildThesisScoreSheetRows(projects = [], membersByProj = {}, memberScoresByProj = {}) {
  const rows = [];
  const sortedProjects = [...projects].sort((a, b) => {
    const yr = String(b.academic_year || '').localeCompare(String(a.academic_year || ''));
    if (yr !== 0) return yr;
    const lvl = String(a.degree_level || '').localeCompare(String(b.degree_level || ''));
    if (lvl !== 0) return lvl;
    return formatProjectDisplayLabel(a, getProjectMembersList(a, membersByProj)).localeCompare(
      formatProjectDisplayLabel(b, getProjectMembersList(b, membersByProj)),
    );
  });

  for (const p of sortedProjects) {
    const members = getProjectMembersList(p, membersByProj);
    const scoreRows = memberScoresByProj?.[p.id] || [];
    const scoreByIdx = new Map(scoreRows.map((s) => [String(s.student_index_no || '').toUpperCase(), s]));
    const isGroup = Boolean(p.is_group || members.length > 1);
    const groupLabel = isGroup ? ((p.group_name || '').trim() || `Group (${p.student_name})`) : 'Individual';
    const rub = p.rubric_scores || {};

    for (const m of members) {
      const idxKey = String(m.student_index_no || '').toUpperCase();
      const ms = scoreByIdx.get(idxKey) || null;
      const calc = computeStudentThesisScore(p, ms);
      rows.push({
        projectId: p.id,
        studentIndexNo: m.student_index_no || '',
        studentName: m.student_name || m.student_index_no || '',
        role: isGroup ? (m.is_leader ? 'Group Lead' : 'Member') : 'Solo',
        isGroup,
        groupName: groupLabel,
        degreeLevel: p.degree_level || 'BSc',
        programme: p.programme || '',
        academicYear: p.academic_year || '',
        title: p.title || '',
        status: PROJECT_STATUS_META[p.status]?.label || p.status || 'Active',
        problem: rub.problem !== undefined && rub.problem !== '' ? Number(rub.problem) : '',
        literature: rub.literature !== undefined && rub.literature !== '' ? Number(rub.literature) : '',
        methodology: rub.methodology !== undefined && rub.methodology !== '' ? Number(rub.methodology) : '',
        analysis: rub.analysis !== undefined && rub.analysis !== '' ? Number(rub.analysis) : '',
        writing: rub.writing !== undefined && rub.writing !== '' ? Number(rub.writing) : '',
        written: calc.written,
        viva: calc.viva,
        adj: calc.adj,
        finalScore: calc.finalScore,
        grade: calc.grade,
        classification: calc.classification,
        hasScore: calc.hasScore,
        remarks: calc.remarks,
      });
    }
  }
  return rows;
}

export function buildThesisScoreSheetWorkbook(
  projects = [],
  membersByProj = {},
  memberScoresByProj = {},
  milestonesByProj = {},
  subsByProj = {},
  meetingsByProj = {},
  nowMs = Date.now(),
) {
  const studentRows = buildThesisScoreSheetRows(projects, membersByProj, memberScoresByProj);
  const cohort = computeCohortSummary(projects, milestonesByProj, subsByProj, meetingsByProj, nowMs);

  const scoreSheet = [
    [
      '#',
      'Index No.',
      'Student Name',
      'Mode / Role',
      'Group Name',
      'Level',
      'Programme',
      'Academic Year',
      'Thesis / Project Title',
      'Problem (/15)',
      'Literature (/20)',
      'Methodology (/20)',
      'Analysis (/25)',
      'Writing (/10)',
      'Written Report (/90)',
      'Individual Viva (/10)',
      'Contribution Adj.',
      'Final Score (/100)',
      'Grade',
      'Classification',
      'Examiner Remarks',
    ],
  ];

  studentRows.forEach((r, idx) => {
    scoreSheet.push([
      idx + 1,
      sanitizeSpreadsheetCell(r.studentIndexNo),
      sanitizeSpreadsheetCell(r.studentName),
      sanitizeSpreadsheetCell(r.role),
      sanitizeSpreadsheetCell(r.groupName),
      sanitizeSpreadsheetCell(r.degreeLevel),
      sanitizeSpreadsheetCell(r.programme),
      sanitizeSpreadsheetCell(r.academicYear),
      sanitizeSpreadsheetCell(r.title),
      r.problem,
      r.literature,
      r.methodology,
      r.analysis,
      r.writing,
      r.written !== null ? r.written : '',
      r.viva !== null ? r.viva : '',
      r.adj !== 0 ? r.adj : 0,
      r.finalScore !== null ? r.finalScore : '',
      sanitizeSpreadsheetCell(r.grade),
      sanitizeSpreadsheetCell(r.classification),
      sanitizeSpreadsheetCell(r.remarks),
    ]);
  });

  const groupSummary = [
    [
      'Project / Group',
      'Type',
      'Members',
      'Member Index Numbers',
      'Level',
      'Academic Year',
      'Thesis Title',
      'Progress %',
      'Meetings',
      'Written (/90)',
      'Avg Final Score (/100)',
      'Status',
    ],
  ];

  for (const p of projects) {
    const members = getProjectMembersList(p, membersByProj);
    const isGroup = Boolean(p.is_group || members.length > 1);
    const h = cohort.healthById[p.id] || {};
    const pRows = studentRows.filter((r) => r.projectId === p.id && r.finalScore !== null);
    const avgFinal = pRows.length
      ? Number((pRows.reduce((a, b) => a + b.finalScore, 0) / pRows.length).toFixed(1))
      : '';
    const wSub = computeWrittenSubtotal(p.rubric_scores || {});
    groupSummary.push([
      sanitizeSpreadsheetCell(formatProjectDisplayLabel(p, members)),
      isGroup ? 'Group' : 'Individual',
      members.length,
      sanitizeSpreadsheetCell(members.map((m) => `${m.student_index_no} (${m.student_name})`).join('; ')),
      sanitizeSpreadsheetCell(p.degree_level),
      sanitizeSpreadsheetCell(p.academic_year),
      sanitizeSpreadsheetCell(p.title),
      h.progressPct ?? 0,
      h.meetingCount ?? 0,
      wSub.filled > 0 ? wSub.earned : '',
      avgFinal,
      sanitizeSpreadsheetCell(PROJECT_STATUS_META[p.status]?.label || p.status),
    ]);
  }

  const scored = studentRows.filter((r) => r.finalScore !== null);
  const scores = scored.map((r) => r.finalScore);
  const mean = scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)) : '';
  const highest = scores.length ? Math.max(...scores) : '';
  const lowest = scores.length ? Math.min(...scores) : '';
  const passed = scores.filter((s) => s >= 50).length;
  const passRate = scores.length ? `${Math.round((passed / scores.length) * 100)}%` : '';

  const gradeBuckets = ['A', 'B+', 'B', 'C+', 'C', 'D+', 'D', 'F'];
  const analyticsRows = [
    ['Cohort Score Sheet Summary', 'Value'],
    ['Total Students (All Groups & Solo)', studentRows.length],
    ['Total Thesis Projects / Groups', projects.length],
    ['Students Scored', scored.length],
    ['Students Pending Score', studentRows.length - scored.length],
    ['Mean Final Score (/100)', mean],
    ['Highest Score (/100)', highest],
    ['Lowest Score (/100)', lowest],
    ['Pass Rate (>= 50%)', passRate],
    ['', ''],
    ['Grade Distribution', 'Student Count'],
    ...gradeBuckets.map((g) => [g, scored.filter((r) => r.grade === g).length]),
    ['', ''],
    ['Rubric Criterion', 'Max Marks'],
    ...THESIS_RUBRIC_CRITERIA.map((c) => [c.label, c.max]),
  ];

  return [
    {
      name: 'Individual Score Sheet',
      rows: scoreSheet,
      widths: [5, 16, 24, 12, 18, 9, 24, 13, 40, 12, 13, 14, 12, 11, 15, 15, 14, 15, 8, 22, 32],
    },
    {
      name: 'Group & Project Summary',
      rows: groupSummary,
      widths: [24, 12, 10, 42, 10, 14, 40, 12, 10, 13, 16, 18],
    },
    {
      name: 'Score Analytics',
      rows: analyticsRows,
      widths: [40, 18],
    },
  ];
}

export function buildScoreSheetPdfLines({ rows = [], supervisorName = 'Supervisor', degreeFilter = 'ALL', yearFilter = 'ALL' }) {
  const scored = rows.filter((r) => r.finalScore !== null);
  const avg = scored.length ? (scored.reduce((a, b) => a + b.finalScore, 0) / scored.length).toFixed(1) : '—';
  const lines = [
    'OFFICIAL THESIS & PROJECT WORK SCORE SHEET',
    `Supervisor / Examiner: ${supervisorName}`,
    `Filter: Level = ${degreeFilter} | Academic Year = ${yearFilter} | Generated: ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    `Total Students: ${rows.length} | Scored: ${scored.length} | Mean Final Score: ${avg}${scored.length ? ' / 100' : ''}`,
    '--------------------------------------------------------------------------------',
    '#  | Index No.      | Student Name             | Group       | Writ/90 | Viva/10 | Adj  | Final | Grd',
    '--------------------------------------------------------------------------------',
  ];

  rows.forEach((r, idx) => {
    const num = String(idx + 1).padEnd(2);
    const ix = String(r.studentIndexNo || '').slice(0, 14).padEnd(14);
    const nm = String(r.studentName || '').slice(0, 24).padEnd(24);
    const gp = String(r.isGroup ? r.groupName : 'Solo').slice(0, 11).padEnd(11);
    const wr = (r.written !== null ? String(r.written) : '—').padStart(7);
    const vv = (r.viva !== null ? String(r.viva) : '—').padStart(7);
    const ad = (r.adj ? (r.adj > 0 ? `+${r.adj}` : String(r.adj)) : '0').padStart(4);
    const fn = (r.finalScore !== null ? String(r.finalScore) : '—').padStart(5);
    const gr = String(r.grade || '—').padStart(3);
    lines.push(`${num} | ${ix} | ${nm} | ${gp} | ${wr} | ${vv} | ${ad} | ${fn} | ${gr}`);
    if (r.remarks) {
      lines.push(`     Remark: ${r.remarks}`);
    }
  });

  lines.push(
    '--------------------------------------------------------------------------------',
    '',
    'Supervisor Signature: ______________________________   Date: _______________',
    'Head of Department:   ______________________________   Date: _______________',
  );
  return lines;
}

export function buildSupervisionRegisterSheets(
  projects = [],
  milestonesByProj = {},
  subsByProj = {},
  meetingsByProj = {},
  nowMs = Date.now(),
  membersByProj = {},
) {
  const summary = computeCohortSummary(projects, milestonesByProj, subsByProj, meetingsByProj, nowMs);
  const registerRows = [
    [
      'Mode',
      'Group / Lead Name',
      'Lead Index No.',
      'Members (Count)',
      'All Group Members',
      'Level',
      'Programme',
      'Academic Year',
      'Thesis Title',
      'Ethics',
      'Status',
      'Progress %',
      'Approved Chapters',
      'Pending Reviews',
      'Meetings Logged',
      'Avg Turnaround (Days)',
      'Inactive Days',
      'Rubric Score / 100',
    ],
  ];
  const milestoneRows = [
    ['Group / Lead', 'Lead Index No.', 'Milestone', 'Status', 'Latest Version', 'Due Date'],
  ];

  for (const p of projects) {
    const h = summary.healthById[p.id] || {};
    const rub = computeThesisRubricTotal(p.rubric_scores || {});
    const members = getProjectMembersList(p, membersByProj);
    const isGroup = Boolean(p.is_group || members.length > 1);
    const displayLabel = formatProjectDisplayLabel(p, members);
    registerRows.push([
      isGroup ? 'Group' : 'Individual',
      sanitizeSpreadsheetCell(displayLabel),
      sanitizeSpreadsheetCell(p.student_index_no),
      members.length,
      sanitizeSpreadsheetCell(members.map((m) => `${m.student_index_no} ${m.student_name}`).join('; ')),
      sanitizeSpreadsheetCell(p.degree_level),
      sanitizeSpreadsheetCell(p.programme),
      sanitizeSpreadsheetCell(p.academic_year),
      sanitizeSpreadsheetCell(p.title),
      sanitizeSpreadsheetCell(ETHICS_STATUS_META[p.ethics_status]?.label || p.ethics_status),
      sanitizeSpreadsheetCell(PROJECT_STATUS_META[p.status]?.label || p.status),
      h.progressPct ?? 0,
      `${h.approvedCount ?? 0}/${h.totalMilestones ?? 0}`,
      h.pendingReviewCount ?? 0,
      h.meetingCount ?? 0,
      h.avgTurnaroundDays ?? '',
      h.inactiveDays ?? 0,
      rub.filled > 0 ? rub.earned : '',
    ]);
    for (const m of milestonesByProj[p.id] || []) {
      milestoneRows.push([
        sanitizeSpreadsheetCell(displayLabel),
        sanitizeSpreadsheetCell(p.student_index_no),
        sanitizeSpreadsheetCell(m.title),
        sanitizeSpreadsheetCell(MILESTONE_STATUS_META[m.status]?.label || m.status),
        m.latest_version_no ? `v${m.latest_version_no}` : '—',
        sanitizeSpreadsheetCell(m.due_date || ''),
      ]);
    }
  }

  return [
    { name: 'Supervision Register', rows: registerRows, widths: [11, 24, 16, 14, 42, 10, 22, 14, 42, 16, 18, 12, 16, 14, 14, 18, 12, 16] },
    { name: 'Chapter Milestones', rows: milestoneRows, widths: [24, 16, 36, 18, 14, 14] },
  ];
}

export function buildSupervisionDossierLines({
  project,
  supervisorName = 'Supervisor',
  milestones = [],
  submissions = [],
  meetings = [],
  members = [],
  memberScores = [],
}) {
  const health = analyzeProjectHealth(project, milestones, submissions, meetings);
  const rubric = computeThesisRubricTotal(project?.rubric_scores || {});
  const memberList = members.length
    ? members
    : [{ student_index_no: project?.student_index_no || '—', student_name: project?.student_name || '—', is_leader: true }];
  const isGroup = Boolean(project?.is_group || memberList.length > 1);
  const scoreMap = new Map((memberScores || []).map((s) => [String(s.student_index_no || '').toUpperCase(), s]));

  const lines = [
    'OFFICIAL THESIS SUPERVISION AUDIT DOSSIER',
    `Generated: ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    '------------------------------------------------------------------------',
    isGroup
      ? `Research Group:    ${project?.group_name || 'Group'} (${memberList.length} Members)`
      : `Student Name:      ${project?.student_name || '—'} (${project?.student_index_no || '—'})`,
    `Degree & Program:  ${project?.degree_level || 'BSc'} — ${project?.programme || 'PSCM'}`,
    `Academic Year:     ${project?.academic_year || '—'}`,
    `Supervisor:        ${supervisorName}`,
    `Thesis Title:      ${project?.title || 'Untitled Research Topic'}`,
    `Ethics Clearance:  ${ETHICS_STATUS_META[project?.ethics_status]?.label || project?.ethics_status || '—'}`,
    `Target Defence:    ${project?.target_defence_date || 'Not scheduled'}`,
    `Overall Progress:  ${health.progressPct}% (${health.approvedCount}/${health.totalMilestones} chapters approved)`,
    `Total Drafts:      ${health.submissionCount} versions | Meetings Logged: ${health.meetingCount}`,
    `Avg Turnaround:    ${health.avgTurnaroundDays !== null ? `${health.avgTurnaroundDays} days` : 'Pending first review'}`,
  ];

  if (isGroup) {
    lines.push('', 'GROUP MEMBERS');
    memberList.forEach((m, i) => {
      lines.push(`   ${i + 1}. ${m.student_name} (${m.student_index_no})${m.is_leader ? ' [Group Lead]' : ''}`);
    });
  }

  lines.push('', '1. CHAPTER MILESTONE PROGRESSION');
  milestones.forEach((m, idx) => {
    const st = MILESTONE_STATUS_META[m.status]?.label || m.status;
    lines.push(`   ${idx + 1}. ${m.title} — [${st}] (Latest: ${m.latest_version_no ? `v${m.latest_version_no}` : 'None'}${m.due_date ? `, Due ${m.due_date}` : ''})`);
  });

  lines.push('', '2. SUBMISSION & FEEDBACK AUDIT TRAIL');
  if (!submissions.length) {
    lines.push('   No chapter drafts submitted yet.');
  } else {
    submissions.slice(0, 30).forEach((s) => {
      const mTitle = milestones.find((m) => m.id === s.milestone_id)?.title || 'Chapter';
      const annCount = Array.isArray(s.annotations) ? s.annotations.length : 0;
      const subDate = s.submitted_at ? new Date(s.submitted_at).toLocaleDateString('en-GB') : '—';
      const by = s.uploaded_by_name ? ` by ${s.uploaded_by_name}` : '';
      lines.push(`   - ${mTitle} (v${s.version_no}${by}) | Submitted ${subDate} | Status: ${s.review_status} | Inline comments: ${annCount}`);
      if (s.supervisor_feedback) {
        lines.push(`     Supervisor Note: ${s.supervisor_feedback.slice(0, 240)}`);
      }
    });
  }

  lines.push('', '3. SUPERVISION MEETING LOG');
  if (!meetings.length) {
    lines.push('   No supervision meetings recorded yet.');
  } else {
    meetings.forEach((mt, i) => {
      const dt = mt.meeting_date ? new Date(mt.meeting_date).toLocaleDateString('en-GB') : '—';
      const acks = Array.isArray(mt.acknowledged_by) ? mt.acknowledged_by : [];
      const ackLabel = acks.length
        ? `Acknowledged by ${acks.map((a) => a.name || a.index_no).join(', ')}`
        : (mt.student_acknowledged_at ? 'Student Acknowledged' : 'Awaiting Student Ack');
      lines.push(`   ${i + 1}. ${dt} (${mt.mode || 'in_person'}) — ${ackLabel}`);
      if (mt.summary) lines.push(`      Summary: ${mt.summary}`);
      const items = Array.isArray(mt.action_items) ? mt.action_items : [];
      items.forEach((it) => lines.push(`      * Action: ${typeof it === 'string' ? it : it.text || ''}`));
    });
  }

  if (rubric.filled > 0) {
    lines.push('', `4. THESIS READINESS RUBRIC (${rubric.earned} / ${rubric.maxTotal} — ${rubric.gradeBand})`);
    THESIS_RUBRIC_CRITERIA.forEach((c) => {
      const sc = project?.rubric_scores?.[c.id];
      lines.push(`   - ${c.label}: ${sc !== undefined && sc !== '' ? sc : '—'} / ${c.max}`);
    });
  }

  const scoredMembers = memberList
    .map((m) => ({ m, calc: computeStudentThesisScore(project, scoreMap.get(String(m.student_index_no || '').toUpperCase())) }))
    .filter((x) => x.calc.hasScore);

  if (scoredMembers.length > 0) {
    lines.push('', '5. INDIVIDUAL STUDENT ASSESSMENT SCORES');
    scoredMembers.forEach(({ m, calc }) => {
      const adjStr = calc.adj ? `, Adj ${calc.adj > 0 ? `+${calc.adj}` : calc.adj}` : '';
      lines.push(`   - ${m.student_name} (${m.student_index_no}): Written ${calc.written ?? '—'}/90, Viva ${calc.viva ?? '—'}/10${adjStr} => Final ${calc.finalScore}/100 (${calc.grade})`);
      if (calc.remarks) lines.push(`     Examiner Remark: ${calc.remarks}`);
    });
  }

  return lines;
}

export function buildAnnotationFeedbackLines({ title, studentLabel, fileName, annotations = [] }) {
  const lines = [
    'INLINE THESIS ANNOTATION FEEDBACK REPORT',
    `Document: ${fileName || 'Draft'}`,
    `Student:  ${studentLabel || '—'}`,
    `Context:  ${title || 'Thesis Chapter Review'}`,
    `Total Inline Comments: ${annotations.length}`,
    '------------------------------------------------------------------------',
  ];
  if (!annotations.length) {
    lines.push('No inline annotations recorded on this draft.');
    return lines;
  }
  const sorted = [...annotations].sort((a, b) => (Number(a.page || a.paraIndex || 0) - Number(b.page || b.paraIndex || 0)));
  sorted.forEach((a, idx) => {
    const loc = a.paraIndex !== undefined ? `Paragraph ${a.paraIndex + 1}` : `Page ${a.page || 1}`;
    const tag = String(a.tag || 'comment').toUpperCase();
    lines.push(`${idx + 1}. [${tag}] (${loc})${a.studentResolved ? ' [ADDRESSED]' : ''}`);
    lines.push(`   Supervisor: ${a.text || ''}`);
    if (a.studentReply) {
      lines.push(`   Student Reply: ${a.studentReply}`);
    }
    lines.push('');
  });
  return lines;
}

export function parseBulkSuperviseesText(rawText = '', defaultDegree = 'BSc', defaultYear = '') {
  const lines = String(rawText || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const sep = lines[i].includes('\t') ? '\t' : ',';
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (i === 0 && /index|matric|student/i.test(cols[0]) && /name/i.test(cols[1] || '')) continue;
    const index_no = String(cols[0] || '').replace(/\s+/g, '').toUpperCase();
    if (!index_no) continue;
    out.push({
      index_no,
      student_name: cols[1] || index_no,
      title: cols[2] || 'Untitled Research Topic',
      programme: cols[3] || '',
      degree_level: DEGREE_LEVELS.includes(cols[4]) ? cols[4] : defaultDegree,
      academic_year: cols[5] || defaultYear,
    });
  }
  return out;
}
