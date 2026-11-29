import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOARDROOM_PRESETS,
  FLEET_MODES,
  NETWORK_CORRIDOR_PRESETS,
  buildBoardroomReportLines,
  buildNetworkDesignerReportLines,
  evaluateBoardroomTurnaround,
  simulateSupplyNetwork30Days,
} from '../src/lib/nextGenLabsEngine.js';

import {
  AI_DISCLOSURE_OPTIONS,
  CIPS_PLO_FRAMEWORK,
  EXTERNAL_RECOMMENDATIONS,
  PRELAB_READINESS_CHECKS,
  buildAccreditationExcelSheets,
  buildAccreditationPdfLines,
  buildConfusionHeatmap,
  buildDebriefDataset,
  clusterShortAnswers,
  computeAccreditationEvidence,
  evaluateMasteryGate,
  generateOfficeHourSlots,
  mapAssessmentToPlo,
  normalizeClusterText,
  recalculateRetroactiveRubricMarks,
} from '../src/lib/nextGenCourseEngine.js';

test('Lab #19: Company Turnaround Boardroom evaluates 4 quarters, Q3 shock & conflicts', () => {
  const preset = BOARDROOM_PRESETS[0];
  const balanced = evaluateBoardroomTurnaround(
    {
      supplierTier: 'balanced',
      dualSourcePct: 50,
      safetyStockDays: 22,
      expediteCap: 12,
      qaAuditPct: 60,
      preventiveMaint: 60,
      paymentTerms: 45,
      promisedSla: 94,
    },
    preset,
  );
  assert.equal(balanced.quarters.length, 4);
  assert.ok(balanced.alignmentScore >= 0 && balanced.alignmentScore <= 100);
  assert.ok(Number.isFinite(balanced.roiPct));
  assert.ok(Array.isArray(balanced.conflicts));

  const risky = evaluateBoardroomTurnaround(
    {
      supplierTier: 'low_cost',
      dualSourcePct: 0,
      safetyStockDays: 2,
      expediteCap: 0,
      qaAuditPct: 5,
      preventiveMaint: 10,
      paymentTerms: 90,
      promisedSla: 99,
    },
    preset,
  );
  assert.ok(risky.conflicts.length >= 1, 'Extreme risky settings must trigger C-suite conflict diagnostics');
  const lines = buildBoardroomReportLines(balanced, preset, 'Balanced dual-sourcing cushions Q3 port disruption.');
  assert.ok(lines.some((l) => /Turnaround|ROI|Boardroom/i.test(l)));
});

test('Lab #20: Visual Supply Chain Network Designer runs 30-day corridor simulation', () => {
  const preset = NETWORK_CORRIDOR_PRESETS[0];
  const sim = simulateSupplyNetwork30Days({
    preset,
    activeHubIds: ['tema', 'accra', 'kumasi'],
    fleetMode: 'rail_intermodal',
    safetyBufferPct: 20,
    stormEnabled: true,
  });
  assert.equal(sim.dailyTimeline.length, 30);
  assert.ok(sim.serviceLevelPct >= 0 && sim.serviceLevelPct <= 100);
  assert.ok(sim.totalNetworkCost > 0);
  assert.ok(sim.totalCo2Kg > 0);
  assert.ok(Object.keys(FLEET_MODES).includes('rail_intermodal'));

  const lines = buildNetworkDesignerReportLines(sim, 'Opening Kumasi hub protects northern fill rates.');
  assert.ok(lines.some((l) => /Network|Corridor|Service/i.test(l)));
});

test('Feature 1: Gradescope-style answer clustering groups near-identical responses & retroactive rubric sync scales cleanly', () => {
  assert.equal(normalizeClusterText('  Economic Order Quantity! '), 'economic order quantity');
  const clusters = clusterShortAnswers([
    { attempt_id: 'a1', answerText: 'Economic Order Quantity (EOQ)', student_name: 'Ama' },
    { attempt_id: 'a2', answerText: 'economic order quantity eoq', student_name: 'Kofi' },
    { attempt_id: 'a3', answerText: 'Just in Time manufacturing', student_name: 'Esi' },
  ]);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].count, 2);

  const updates = recalculateRetroactiveRubricMarks(
    [{ id: 's1', marks: 16, rubric_scores: { c1: 8, c2: 8 } }],
    [{ id: 'c1', maxMarks: 10 }, { id: 'c2', maxMarks: 10 }],
    [{ id: 'c1', maxMarks: 15 }, { id: 'c2', maxMarks: 5 }],
    20,
  );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].submissionId, 's1');
  assert.equal(updates[0].nextRubricScores.c1, 12);
  assert.equal(updates[0].nextRubricScores.c2, 4);
  assert.equal(updates[0].newMarks, 16);
});

test('Feature 2: Social Reading & Confusion Heatmap ranks highest-friction pages', () => {
  const heat = buildConfusionHeatmap([
    { page_ref: 4, kind: 'confused', upvotes: 5, resolved: false },
    { page_ref: 4, kind: 'question', upvotes: 2, resolved: false },
    { page_ref: 2, kind: 'insight', upvotes: 1, resolved: true },
  ]);
  assert.equal(heat.totals.all, 3);
  assert.equal(heat.totals.confused, 1);
  assert.equal(heat.hotspots[0].page, 4);
});

test('Feature 5: Adaptive Mastery Pathways & Pre-Lab Readiness Gates enforce thresholds', () => {
  assert.ok(PRELAB_READINESS_CHECKS.scm.length >= 3);
  const lockedQuiz = evaluateMasteryGate(
    { enabled: true, mode: 'quiz', prereqQuizId: 'q1', minPct: 70, targetLabId: 'scm_landed_cost' },
    [{ id: 'q1', title: 'Incoterms Quiz', best: { score: 5, max_score: 10 } }],
    {},
  );
  assert.equal(lockedQuiz.unlocked, false);

  const unlockedQuiz = evaluateMasteryGate(
    { enabled: true, mode: 'quiz', prereqQuizId: 'q1', minPct: 70, targetLabId: 'scm_landed_cost' },
    [{ id: 'q1', title: 'Incoterms Quiz', best: { score: 8, max_score: 10 } }],
    {},
  );
  assert.equal(unlockedQuiz.unlocked, true);

  const unlockedCheck = evaluateMasteryGate(
    { enabled: true, mode: 'readiness', minPct: 60, targetLabId: 'scm_landed_cost' },
    [],
    { scm_landed_cost: true },
  );
  assert.equal(unlockedCheck.unlocked, true);
});

test('Feature 8: Live Lecture Debrief Wall computes scatterplot, bins & anonymized exemplars', () => {
  const ds = buildDebriefDataset(
    [
      { id: '1', marks: 18, text_response: 'Detailed strategic sourcing recommendation with landed cost breakdown and risk matrix.' },
      { id: '2', marks: 7, text_response: 'Short answer.' },
      { id: '3', marks: 14, text_response: 'Moderate analysis covering EOQ and reorder point.' },
    ],
    20,
  );
  assert.equal(ds.totalSubmissions, 3);
  assert.equal(ds.gradedCount, 3);
  assert.ok(ds.avgPct > 50);
  assert.ok(ds.topExemplars.length >= 1);
});

test('Feature 9 & 11: Office Hour Slot Generator + CIPS Accreditation Pack + CSV formula sanitization', () => {
  const slots = generateOfficeHourSlots({
    slotDate: '2026-12-02',
    startTime: '09:00',
    endTime: '11:00',
    durationMins: 30,
    mode: 'online',
    locationOrLink: 'https://meet.example.edu/pscm',
    topicScope: 'thesis',
  });
  assert.equal(slots.length, 4);
  assert.equal(slots[0].slot_date, '2026-12-02');
  assert.equal(slots[0].start_time, '09:00');
  assert.equal(slots[3].end_time, '11:00');

  assert.ok(CIPS_PLO_FRAMEWORK.length >= 5);
  assert.equal(mapAssessmentToPlo('Incoterms & Global Landed Cost Lab'), 'PLO-2');

  const ev = computeAccreditationEvidence({
    course: { code: '=CMD("bad")', title: 'Strategic Supply Chain Management', semester: 'Sem 1' },
    assessments: [
      { id: 'a1', title: 'Incoterms Landed Cost', kind: 'assignment', maxMarks: 100, scores: [75, 82, 68, 90] },
      { id: 'q1', title: 'PPA Act 663 Ethics & Governance Quiz', kind: 'quiz', maxMarks: 100, scores: [80, 72, 65] },
    ],
    targetThresholdPct: 60,
  });
  assert.ok(ev.overallAttainmentPct >= 80);
  const sheets = buildAccreditationExcelSheets(ev);
  assert.ok(sheets.length >= 2);
  const flatCells = sheets.flatMap((sh) => sh.rows.flat()).map(String);
  assert.ok(!flatCells.some((c) => /^=CMD/.test(c)), 'Spreadsheet export must sanitize formula-like prefixes');

  const pdfLines = buildAccreditationPdfLines(ev, 'Dr. Lecturer');
  assert.ok(pdfLines.some((l) => /CIPS|Accreditation/i.test(l)));
  assert.ok(AI_DISCLOSURE_OPTIONS.length >= 4);
  assert.ok(EXTERNAL_RECOMMENDATIONS.length >= 4);
});
