import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeProjectHealth,
  buildAnnotationFeedbackLines,
  buildScoreSheetPdfLines,
  buildSupervisionDossierLines,
  buildSupervisionRegisterSheets,
  buildThesisScoreSheetRows,
  buildThesisScoreSheetWorkbook,
  computeCohortSummary,
  computeStudentThesisScore,
  computeThesisRubricTotal,
  detectThesisFileKind,
  getMilestonesForDegree,
  parseBulkSuperviseesText,
  parseGroupMembersText,
  sanitizeSpreadsheetCell,
  validateThesisUploadFile,
} from '../src/lib/thesisEngine.js';

test('Thesis degree templates produce 7 (BSc), 8 (MSc), and 9 (PhD) milestone stages', () => {
  assert.equal(getMilestonesForDegree('BSc').length, 7);
  assert.equal(getMilestonesForDegree('MSc').length, 8);
  assert.equal(getMilestonesForDegree('PhD').length, 9);
});

test('Project health computes weighted progress, review SLA turnaround, and silent supervisee risk', () => {
  const now = Date.UTC(2026, 10, 27);
  const projectA = { id: 'p1', status: 'active', created_at: new Date(now - 30 * 86400000).toISOString() };
  const milesA = [
    { id: 'm1', status: 'approved' },
    { id: 'm2', status: 'submitted' },
    { id: 'm3', status: 'not_started' },
    { id: 'm4', status: 'not_started' },
  ];
  const subsA = [
    {
      id: 's1',
      milestone_id: 'm1',
      review_status: 'approved',
      submitted_at: new Date(now - 20 * 86400000).toISOString(),
      reviewed_at: new Date(now - 17 * 86400000).toISOString(),
      annotations: [{ id: 'a1', page: 2, text: 'Good', studentResolved: true }],
    },
    {
      id: 's2',
      milestone_id: 'm2',
      review_status: 'pending',
      submitted_at: new Date(now - 8 * 86400000).toISOString(),
      reviewed_at: null,
      annotations: [],
    },
  ];
  const hA = analyzeProjectHealth(projectA, milesA, subsA, [], now);
  assert.equal(hA.approvedCount, 1);
  assert.equal(hA.pendingReviewCount, 1);
  assert.equal(hA.oldestPendingDays, 8);
  assert.equal(hA.slaLevel, 'overdue');
  assert.equal(hA.avgTurnaroundDays, 3);
  assert.equal(hA.isSilentRisk, false);

  const projectSilent = { id: 'p2', status: 'active', created_at: new Date(now - 25 * 86400000).toISOString() };
  const hSilent = analyzeProjectHealth(projectSilent, [{ id: 'm1', status: 'not_started' }], [], [], now);
  assert.equal(hSilent.isSilentRisk, true);
  assert.ok(hSilent.inactiveDays >= 25);

  const cohort = computeCohortSummary([projectA, projectSilent], { p1: milesA, p2: [] }, { p1: subsA, p2: [] }, {}, now);
  assert.equal(cohort.totalSupervisees, 2);
  assert.equal(cohort.pendingReviews, 1);
  assert.equal(cohort.silentCount, 1);
});

test('File validation enforces allowed formats & 25 MB cap and detects PDF vs DOCX', () => {
  assert.equal(detectThesisFileKind('Chapter_2.PDF', ''), 'pdf');
  assert.equal(detectThesisFileKind('Chapter_2.docx', ''), 'docx');
  assert.equal(validateThesisUploadFile({ name: 'Chapter1.pdf', size: 1024 * 500, type: 'application/pdf' }).ok, true);
  assert.equal(validateThesisUploadFile({ name: 'malware.exe', size: 500 }).ok, false);
  assert.equal(validateThesisUploadFile({ name: 'huge.pdf', size: 30 * 1024 * 1024 }).ok, false);
});

test('Thesis rubric, Excel formula sanitization, Audit Dossier PDF lines, and Bulk parser work cleanly', () => {
  const rub = computeThesisRubricTotal({ problem: 13, literature: 16, methodology: 17, analysis: 20, writing: 8, viva: 8 });
  assert.equal(rub.earned, 82);
  assert.equal(rub.gradeBand, 'Distinction / First Class');
  assert.equal(sanitizeSpreadsheetCell('=CMD|calc'), "'=CMD|calc");
  assert.equal(sanitizeSpreadsheetCell('Normal Title'), 'Normal Title');

  const sheets = buildSupervisionRegisterSheets(
    [{ id: 'p1', student_index_no: 'PSCM/22/01', student_name: 'Ama', degree_level: 'BSc', title: '=EvilFormula', ethics_status: 'approved', status: 'active', rubric_scores: {} }],
    { p1: [{ id: 'm1', title: 'Proposal', status: 'approved', latest_version_no: 1 }] },
    {},
    {},
  );
  assert.equal(sheets.length, 2);
  const titleColIdx = sheets[0].rows[0].indexOf('Thesis Title');
  assert.equal(sheets[0].rows[1][titleColIdx], "'=EvilFormula");

  const dossier = buildSupervisionDossierLines({
    project: { student_name: 'Ama', student_index_no: 'PSCM/22/01', degree_level: 'MSc', title: 'Green Logistics' },
    milestones: [{ id: 'm1', title: 'Proposal', status: 'approved', latest_version_no: 2 }],
    submissions: [],
    meetings: [{ meeting_date: '2026-11-10T10:00:00Z', mode: 'online', summary: 'Reviewed sampling', action_items: [{ text: 'Add Yamane formula' }] }],
  });
  assert.ok(dossier.some((l) => l.includes('OFFICIAL THESIS SUPERVISION AUDIT DOSSIER')));
  assert.ok(dossier.some((l) => l.includes('Add Yamane formula')));

  const annLines = buildAnnotationFeedbackLines({
    title: 'Ch 2',
    studentLabel: 'Ama',
    fileName: 'ch2.pdf',
    annotations: [{ page: 4, tag: 'correction', text: 'Add 2024 source', studentReply: 'Added in v2', studentResolved: true }],
  });
  assert.ok(annLines.some((l) => l.includes('[ADDRESSED]')));
  assert.ok(annLines.some((l) => l.includes('Student Reply: Added in v2')));

  const parsed = parseBulkSuperviseesText('Index No, Name, Title\nPSCM/22/01, Ama Mensah, Green SCM\nPSCM/22/02\tKwame\tHospital Logistics', 'MSc', '2026/2027');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].index_no, 'PSCM/22/01');
  assert.equal(parsed[1].title, 'Hospital Logistics');
});

test('Group member parser deduplicates index numbers and assigns first member as leader', () => {
  const members = parseGroupMembersText(
    'Index No, Full Name\nPSCM/22/001, Ama Mensah\nPSCM/22/002\tKwame Boateng\npscm/22/001, Duplicate Ama\nPSCM/22/003, Efua Owusu',
  );
  assert.equal(members.length, 3);
  assert.equal(members[0].index_no, 'PSCM/22/001');
  assert.equal(members[0].is_leader, true);
  assert.equal(members[1].is_leader, false);
  assert.equal(members[2].student_name, 'Efua Owusu');
});

test('Group & Individual thesis score sheet computes shared written + individual viva + adj and sanitizes Excel workbook', () => {
  const groupProj = {
    id: 'pg1',
    is_group: true,
    group_name: 'BSc Group 1',
    student_index_no: 'PSCM/22/001',
    student_name: 'Ama Mensah',
    degree_level: 'BSc',
    programme: 'BSc PSCM',
    academic_year: '2026/2027',
    title: 'Sustainable Public Procurement',
    status: 'submitted_for_defence',
    rubric_scores: { problem: 13, literature: 16, methodology: 16, analysis: 21, writing: 8, viva: 7 }, // written = 74/90
  };
  const soloProj = {
    id: 'ps1',
    is_group: false,
    group_name: '',
    student_index_no: 'MSC/25/009',
    student_name: '=FormulaStudent',
    degree_level: 'MSc',
    programme: 'MSc SCM',
    academic_year: '2026/2027',
    title: 'Cold Chain Resilience',
    status: 'active',
    rubric_scores: { problem: 12, literature: 15, methodology: 15, analysis: 18, writing: 7, viva: 8 }, // written = 67/90, viva = 8 => 75 (B+)
  };
  const membersByProj = {
    pg1: [
      { id: 'm1', project_id: 'pg1', student_index_no: 'PSCM/22/001', student_name: 'Ama Mensah', is_leader: true },
      { id: 'm2', project_id: 'pg1', student_index_no: 'PSCM/22/002', student_name: 'Kwame Boateng', is_leader: false },
    ],
  };
  const memberScoresByProj = {
    pg1: [
      { project_id: 'pg1', student_index_no: 'PSCM/22/001', viva_score: 9, contribution_adj: 0, remarks: 'Outstanding defence' },
      { project_id: 'pg1', student_index_no: 'PSCM/22/002', viva_score: 5, contribution_adj: -3, remarks: '+Minimal chapter drafting' },
    ],
  };

  const amaScore = computeStudentThesisScore(groupProj, memberScoresByProj.pg1[0]);
  assert.equal(amaScore.written, 74);
  assert.equal(amaScore.viva, 9);
  assert.equal(amaScore.finalScore, 83);
  assert.equal(amaScore.grade, 'A');

  const kwameScore = computeStudentThesisScore(groupProj, memberScoresByProj.pg1[1]);
  assert.equal(kwameScore.written, 74);
  assert.equal(kwameScore.viva, 5);
  assert.equal(kwameScore.adj, -3);
  assert.equal(kwameScore.finalScore, 76);
  assert.equal(kwameScore.grade, 'B+');

  const rows = buildThesisScoreSheetRows([groupProj, soloProj], membersByProj, memberScoresByProj);
  assert.equal(rows.length, 3); // 2 group members + 1 solo student

  const sheets = buildThesisScoreSheetWorkbook([groupProj, soloProj], membersByProj, memberScoresByProj, {}, {}, {});
  assert.equal(sheets.length, 3);
  assert.equal(sheets[0].name, 'Individual Score Sheet');
  assert.equal(sheets[0].rows.length, 4); // header + 3 students

  // Verify formula neutralization on student name & remarks
  const soloExcelRow = sheets[0].rows.find((r) => r[1] === 'MSC/25/009');
  assert.equal(soloExcelRow[2], "'=FormulaStudent");
  const kwameExcelRow = sheets[0].rows.find((r) => r[1] === 'PSCM/22/002');
  assert.equal(kwameExcelRow[20], "'+Minimal chapter drafting");

  // Verify PDF score sheet & group audit dossier lines
  const pdfLines = buildScoreSheetPdfLines({ rows, supervisorName: 'Dr. Appiah' });
  assert.ok(pdfLines.some((l) => l.includes('OFFICIAL THESIS & PROJECT WORK SCORE SHEET')));
  assert.ok(pdfLines.some((l) => l.includes('PSCM/22/001')));
  assert.ok(pdfLines.some((l) => l.includes('Supervisor Signature')));

  const groupDossier = buildSupervisionDossierLines({
    project: groupProj,
    supervisorName: 'Dr. Appiah',
    members: membersByProj.pg1,
    memberScores: memberScoresByProj.pg1,
    meetings: [{
      meeting_date: '2026-11-20T10:00:00Z',
      mode: 'in_person',
      summary: 'Final defence prep',
      acknowledged_by: [{ user_id: 'u1', name: 'Ama Mensah', index_no: 'PSCM/22/001' }],
    }],
  });
  assert.ok(groupDossier.some((l) => l.includes('BSc Group 1 (2 Members)')));
  assert.ok(groupDossier.some((l) => l.includes('Acknowledged by Ama Mensah')));
  assert.ok(groupDossier.some((l) => l.includes('INDIVIDUAL STUDENT ASSESSMENT SCORES')));
});
