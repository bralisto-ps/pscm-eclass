import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computePeerContributionSummary,
  computeDocumentDiff,
  computeWordDiff,
  buildDiffSummaryPdfLines,
  buildWordShingles,
  compareFingerprints,
  findMatchingPassages,
  buildSimilarityReportPdfLines,
  generateDefenceSlots,
  detectDefenceConflicts,
  buildExaminerPacketSheets,
} from '../src/lib/thesisWorldClassEngine.js';

import {
  analyzeAtRiskStudents,
  buildAtRiskAdvisorySheets,
  buildAtRiskAdvisoryPdfLines,
} from '../src/lib/studentRadarEngine.js';

import {
  buildSkillsTranscriptSummary,
  buildVerificationMatrixCells,
  buildSkillsTranscriptPdfLines,
} from '../src/lib/skillsTranscriptEngine.js';

// 1. Confidential Peer Contribution Engine
test('computePeerContributionSummary flags free-rider and ignores self-ratings', () => {
  const members = [
    { student_index_no: 'PSCM/001', student_name: 'Ama Mensah', is_leader: true },
    { student_index_no: 'PSCM/002', student_name: 'Kojo Boateng', is_leader: false },
    { student_index_no: 'PSCM/003', student_name: 'Yaw Asante', is_leader: false },
  ];
  const reviews = [
    { rater_index_no: 'PSCM/001', ratee_index_no: 'PSCM/001', research_score: 5, writing_score: 5, reliability_score: 5, teamwork_score: 5 },
    { rater_index_no: 'PSCM/001', ratee_index_no: 'PSCM/002', research_score: 5, writing_score: 5, reliability_score: 5, teamwork_score: 5, comment: 'Strong analysis' },
    { rater_index_no: 'PSCM/001', ratee_index_no: 'PSCM/003', research_score: 1, writing_score: 2, reliability_score: 1, teamwork_score: 2, comment: 'Missed all meetings' },
    { rater_index_no: 'PSCM/002', ratee_index_no: 'PSCM/001', research_score: 5, writing_score: 4, reliability_score: 5, teamwork_score: 5 },
    { rater_index_no: 'PSCM/002', ratee_index_no: 'PSCM/003', research_score: 2, writing_score: 1, reliability_score: 2, teamwork_score: 1 },
  ];

  const summary = computePeerContributionSummary(members, reviews);
  assert.equal(summary.respondedCount, 2);
  assert.equal(summary.freeRiderCount, 1);
  assert.equal(summary.byIndex['PSCM/003'].isFreeRiderFlag, true);
  assert.ok(summary.byIndex['PSCM/003'].suggestedAdj <= -5);
  assert.equal(summary.byIndex['PSCM/001'].isFreeRiderFlag, false);
  assert.equal(summary.byIndex['PSCM/001'].ratingsReceived, 1);
  assert.equal(summary.byIndex['PSCM/002'].comments[0], 'Strong analysis');
});

// 2. Thesis Draft Diff Engine
test('computeDocumentDiff detects added, removed, modified, and unchanged paragraphs', () => {
  const oldText = [
    'Procurement plays a vital role in hospital supply chains across Ghana.',
    'The sample size for this study was fifty regional purchasing officers.',
    'This outdated sentence should be completely removed in version two.',
  ].join('\n\n');

  const newText = [
    'Procurement plays a vital role in hospital supply chains across Ghana.',
    'The sample size for this study was eighty-five regional purchasing officers using stratified sampling.',
    'A brand new section on e-procurement transparency was added per supervisor review.',
  ].join('\n\n');

  const diff = computeDocumentDiff(oldText, newText);
  assert.ok(diff.stats.unchangedBlocks >= 1);
  assert.ok(diff.stats.changedBlocks >= 1);
  assert.ok(diff.stats.wordsAdded > 0);
  assert.ok(diff.stats.wordsRemoved > 0);

  const wordTokens = computeWordDiff('old supply chain model', 'new agile supply chain model');
  assert.ok(wordTokens.some((t) => t.type === 'removed' && t.text.includes('old')));
  assert.ok(wordTokens.some((t) => t.type === 'added' && t.text.includes('agile')));

  const lines = buildDiffSummaryPdfLines({
    projectLabel: 'Group A',
    milestoneTitle: 'Chapter 3',
    oldLabel: 'v1 (ch3_v1.docx)',
    newLabel: 'v2 (ch3_v2.docx)',
    diff,
  });
  assert.ok(lines.some((l) => l.includes('Chapter 3')));
});

// 3. Built-In Cohort & Past-Thesis Similarity Scanner
test('buildWordShingles + compareFingerprints detect copied passages and ignore unrelated text', () => {
  const sourceText =
    'Public procurement transparency in Ghana depends heavily on electronic tendering systems, supplier qualification audits, and timely contract management controls across metropolitan assemblies.';
  const copiedText =
    'In our research we found that public procurement transparency in Ghana depends heavily on electronic tendering systems, supplier qualification audits, and timely contract management controls across metropolitan assemblies in 2026.';
  const unrelatedText =
    'Statistical process control charts monitor upper and lower limits in textile manufacturing factories using six sigma control rules and capability ratios.';

  const fpA = buildWordShingles(sourceText, 6);
  const fpB = buildWordShingles(copiedText, 6);
  const fpC = buildWordShingles(unrelatedText, 6);

  assert.ok(fpA.shingles.length > 5);
  const hit = compareFingerprints(fpA.shingles, fpB.shingles);
  const miss = compareFingerprints(fpA.shingles, fpC.shingles);

  assert.ok(hit.containmentPct > 50, `Expected high overlap, got ${hit.containmentPct}%`);
  assert.equal(miss.containmentPct, 0);

  const passages = findMatchingPassages(sourceText, copiedText, 6);
  assert.ok(passages.length >= 1);

  const report = buildSimilarityReportPdfLines({
    targetLabel: 'Group 4 — Chapter 2',
    fileName: 'ch2.pdf',
    wordCount: fpA.wordCount,
    matches: [{ label: '2024/2025 Thesis', fileName: 'past.pdf', academicYear: '2024/2025', containmentPct: hit.containmentPct, overlapCount: hit.overlapCount }],
  });
  assert.ok(report.some((l) => l.includes('SIMILARITY')));
});

// 4. Viva / Defence Panel Scheduler & Conflict Detector
test('generateDefenceSlots and detectDefenceConflicts schedule cleanly and catch venue/chair overlaps', () => {
  const projects = [
    { id: 'p1', student_name: 'Group 1', title: 'Green Procurement', degree_level: 'BSc', is_group: true, group_name: 'Group 1' },
    { id: 'p2', student_name: 'Group 2', title: 'Cold Chain Logistics', degree_level: 'BSc', is_group: true, group_name: 'Group 2' },
    { id: 'p3', student_name: 'Group 3', title: 'Vendor Risk', degree_level: 'BSc', is_group: true, group_name: 'Group 3' },
  ];

  const slots = generateDefenceSlots({
    projects,
    defenceDate: '2026-07-14',
    startTime: '09:00',
    durationMins: 25,
    breakMins: 5,
    venue: 'PSCM Boardroom',
    panelChair: 'Prof. Mensah',
    externalExaminer: 'Dr. Owusu',
  });

  assert.equal(slots.length, 3);
  assert.equal(slots[0].start_time, '09:00');
  assert.equal(slots[0].end_time, '09:25');
  assert.equal(slots[1].start_time, '09:30');
  assert.equal(slots[2].start_time, '10:00');
  assert.equal(detectDefenceConflicts(slots).length, 0);

  const clashing = [
    slots[0],
    { ...slots[1], start_time: '09:15', end_time: '09:40' },
  ];
  const conflicts = detectDefenceConflicts(clashing);
  assert.ok(conflicts.length >= 1);

  const schedulesByProj = { p1: { ...slots[0], venue: '=HYPERLINK("http://evil")' } };
  const sheets = buildExaminerPacketSheets(projects, schedulesByProj, {});
  const venueCell = sheets[0].rows[1][2];
  assert.ok(!String(venueCell).startsWith('='), 'Formula cell must be neutralized');
});

// 5. Early-Warning At-Risk Student Radar
test('analyzeAtRiskStudents scores multi-signal academic risk and sanitizes advisory exports', () => {
  const nowMs = new Date('2026-11-28T12:00:00Z').getTime();
  const courses = [{ id: 'c1', code: 'PSCM 301', title: 'Strategic Sourcing' }];
  const enrollments = [
    { course_id: 'c1', student_id: 'u1', index_no: 'PSCM/101', full_name: '=CMD|calc' },
    { course_id: 'c1', student_id: 'u2', index_no: 'PSCM/102', full_name: 'Kofi Mensah' },
  ];
  const profilesById = {
    u1: { full_name: '=CMD|calc', index_no: 'PSCM/101', last_seen_at: '2026-10-01T10:00:00Z' },
    u2: { full_name: 'Kofi Mensah', index_no: 'PSCM/102', last_seen_at: '2026-11-27T10:00:00Z' },
  };
  const attendanceSessions = [
    { id: 's1', course_id: 'c1', created_at: '2026-11-01T09:00:00Z' },
    { id: 's2', course_id: 'c1', created_at: '2026-11-08T09:00:00Z' },
    { id: 's3', course_id: 'c1', created_at: '2026-11-15T09:00:00Z' },
    { id: 's4', course_id: 'c1', created_at: '2026-11-22T09:00:00Z' },
  ];
  const attendanceRecords = [
    { session_id: 's1', student_id: 'u1', status: 'present' },
    { session_id: 's1', student_id: 'u2', status: 'present' },
    { session_id: 's2', student_id: 'u2', status: 'present' },
    { session_id: 's3', student_id: 'u2', status: 'present' },
    { session_id: 's4', student_id: 'u2', status: 'present' },
  ];
  const assignments = [
    { id: 'a1', course_id: 'c1', due_at: '2026-11-10T23:59:00Z', max_marks: 20 },
    { id: 'a2', course_id: 'c1', due_at: '2026-11-20T23:59:00Z', max_marks: 20 },
  ];
  const submissions = [
    { assignment_id: 'a1', student_id: 'u2', marks: 18 },
    { assignment_id: 'a2', student_id: 'u2', marks: 17 },
  ];
  const quizzes = [{ id: 'q1', course_id: 'c1', total_marks: 20 }];
  const quizAttempts = [
    { quiz_id: 'q1', student_id: 'u1', score: 6, max_score: 20 },
    { quiz_id: 'q1', student_id: 'u2', score: 18, max_score: 20 },
  ];

  const report = analyzeAtRiskStudents({
    courses,
    enrollments,
    attendanceSessions,
    attendanceRecords,
    assignments,
    submissions,
    quizzes,
    quizAttempts,
    profilesById,
    nowMs,
  });
  assert.equal(report.criticalCount, 1);
  assert.equal(report.flagged[0].indexNo, 'PSCM/101');
  assert.equal(report.flagged[0].level, 'critical');

  const sheets = buildAtRiskAdvisorySheets(report.flagged);
  assert.ok(!String(sheets[0].rows[1][2]).startsWith('='), 'Student name formula must be sanitized');
  const pdfLines = buildAtRiskAdvisoryPdfLines(report.flagged, 'Dr. Mensah');
  assert.ok(pdfLines.some((l) => l.includes('PSCM/101')));
});

// 6. Verified PSCM Practical Skills Transcript & Verification Matrix
test('buildSkillsTranscriptSummary aggregates practical labs and generates deterministic verification matrix', () => {
  const coursesData = [
    {
      code: 'PSCM 301',
      title: 'Procurement Systems',
      description: JSON.stringify({
        labs_config: [
          { labId: 'psis_seven_names', title: 'Seven Names', linkedAssignmentId: 'a1' },
          { labId: 'neg_zopa_batna', title: 'ZOPA & BATNA', linkedAssignmentId: 'a2' },
        ],
      }),
      assignments: [
        { id: 'a1', title: 'Seven Names Lab', max_marks: 20, released: true, submission: { marks: 18, submitted_at: '2026-11-10T10:00:00Z' } },
        { id: 'a2', title: 'ZOPA Lab', max_marks: 20, released: true, submission: { marks: 16, submitted_at: '2026-11-15T10:00:00Z' } },
      ],
    },
  ];

  const transcript = buildSkillsTranscriptSummary({
    studentName: 'Abena Osei',
    indexNo: 'PSCM/2026/014',
    coursesData,
  });

  assert.equal(transcript.completedCount, 2);
  assert.equal(transcript.avgLabPct, 85);
  assert.equal(transcript.completedLabs.length, 2);

  const cells1 = buildVerificationMatrixCells('PSCM-ABCD-1234');
  const cells2 = buildVerificationMatrixCells('PSCM-ABCD-1234');
  assert.equal(cells1.length, 15);
  assert.equal(cells1[0].length, 15);
  assert.deepEqual(cells1, cells2);

  const pdfLines = buildSkillsTranscriptPdfLines({
    summary: transcript,
    verifyCode: 'PSCM-ABCD-1234',
    verifyUrl: 'https://example.edu/verify/PSCM-ABCD-1234',
  });
  assert.ok(pdfLines.some((l) => l.includes('PSCM-ABCD-1234')));
});
