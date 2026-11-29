// ============================================================================
// PSCM E-Class — Next-Gen Course, Assessment & Academic Operations Engines
//   1. Gradescope-Style Short-Answer Clustering & Retroactive Rubric Sync
//   2. Social Reading & Confusion Heatmap Aggregator
//   3. Adaptive Mastery Pathways & Pre-Lab Readiness Gates
//   4. Live Lecture Debrief Wall & Class Scatterplot Engine
//   5. CIPS / GTEC Accreditation & Programme Outcome Evidence Engine
//   6. Office-Hours Slot Generator & AI-Usage Disclosure Standards
// Pure ES module (zero Supabase runtime import; 100% Node-testable).
// ============================================================================

import { sanitizeSpreadsheetCell } from './thesisEngine.js';

// ----------------------------------------------------------------------------
// 1. GRADESCOPE-STYLE ANSWER CLUSTERING & RETROACTIVE RUBRIC SYNC
// ----------------------------------------------------------------------------
export function normalizeClusterText(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.%/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(normText) {
  return new Set(normText.split(' ').filter((w) => w.length > 1));
}

function jaccardSimilarity(aSet, bSet) {
  if (!aSet.size && !bSet.size) return 1;
  if (!aSet.size || !bSet.size) return 0;
  let inter = 0;
  for (const w of aSet) if (bSet.has(w)) inter++;
  return inter / (aSet.size + bSet.size - inter);
}

/**
 * Groups student answers for a single open-ended question into near-identical clusters.
 * Each item: { attemptId, studentName, indexNo, answerText, currentMarks, needsMarking }
 */
export function clusterShortAnswers(items = [], similarityThreshold = 0.78) {
  const clusters = [];
  for (const item of items) {
    const raw = String(item.answerText ?? '').trim();
    const norm = normalizeClusterText(raw);
    const tokens = tokenSet(norm);

    let matched = null;
    for (const c of clusters) {
      if (norm === c.normKey) {
        matched = c;
        break;
      }
      if (norm && c.normKey && jaccardSimilarity(tokens, c.tokens) >= similarityThreshold) {
        matched = c;
        break;
      }
    }

    if (matched) {
      matched.items.push(item);
      if (item.needsMarking) matched.unmarkedCount += 1;
    } else {
      clusters.push({
        id: `cluster_${clusters.length + 1}`,
        sampleText: raw || '(Blank response)',
        normKey: norm,
        tokens,
        items: [item],
        unmarkedCount: item.needsMarking ? 1 : 0,
      });
    }
  }

  return clusters
    .map(({ tokens, ...rest }) => ({
      ...rest,
      count: rest.items.length,
      markedCount: rest.items.length - rest.unmarkedCount,
      avgMarks: (() => {
        const graded = rest.items.filter((x) => x.currentMarks !== null && x.currentMarks !== undefined);
        if (!graded.length) return null;
        return Number((graded.reduce((s, x) => s + Number(x.currentMarks), 0) / graded.length).toFixed(2));
      })(),
    }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Retroactively recalculates submission marks when a lecturer adjusts rubric criteria max points.
 * `submissions` items carry `rubric_scores` map ({ [criterionId]: numericScore }).
 */
export function recalculateRetroactiveRubricMarks(submissions = [], oldCriteria = [], newCriteria = [], maxMarks = 100) {
  const oldById = new Map((oldCriteria || []).map((c) => [c.id, Number(c.max ?? c.maxMarks ?? 0)]));
  const newTotalMax = (newCriteria || []).reduce((s, c) => s + Number(c.max ?? c.maxMarks ?? 0), 0);
  const updates = [];

  for (const sub of submissions || []) {
    if (!sub?.rubric_scores || typeof sub.rubric_scores !== 'object') continue;
    const nextScores = {};
    let rawSum = 0;
    let touched = false;

    for (const nc of newCriteria || []) {
      const prevVal = sub.rubric_scores[nc.id];
      if (prevVal === undefined || prevVal === null || prevVal === '') continue;
      const oldMax = oldById.get(nc.id) || Number(nc.max ?? nc.maxMarks ?? 1);
      const newMax = Number(nc.max ?? nc.maxMarks ?? 0);
      // Scale proportionally if criterion weight changed, clamped cleanly to [0, newMax]
      const scaled = oldMax > 0 ? Number(((Number(prevVal) / oldMax) * newMax).toFixed(2)) : Number(prevVal);
      const clamped = Math.max(0, Math.min(newMax, scaled));
      nextScores[nc.id] = clamped;
      rawSum += clamped;
      if (clamped !== Number(prevVal)) touched = true;
    }

    const scaledFinal = newTotalMax > 0
      ? Number(Math.min(Number(maxMarks || 100), (rawSum / newTotalMax) * Number(maxMarks || 100)).toFixed(2))
      : Number(rawSum.toFixed(2));

    if (touched || Number(sub.marks) !== scaledFinal) {
      updates.push({
        submissionId: sub.id,
        studentName: sub.studentName || '',
        oldMarks: sub.marks,
        newMarks: scaledFinal,
        nextRubricScores: nextScores,
      });
    }
  }

  return updates;
}

// ----------------------------------------------------------------------------
// 2. SOCIAL READING & CONFUSION HEATMAP ENGINE
// ----------------------------------------------------------------------------
export function buildConfusionHeatmap(annotations = []) {
  const byPage = new Map();
  let confusedTotal = 0;
  let questionTotal = 0;
  let insightTotal = 0;
  let unresolvedTotal = 0;

  for (const a of annotations || []) {
    const page = Math.max(1, Number(a.page_ref || 1));
    if (!byPage.has(page)) {
      byPage.set(page, { page, total: 0, confused: 0, questions: 0, insights: 0, upvotes: 0, unresolved: 0 });
    }
    const bucket = byPage.get(page);
    bucket.total += 1;
    bucket.upvotes += Number(a.upvotes || 0);
    if (!a.resolved && a.kind !== 'insight') {
      bucket.unresolved += 1;
      unresolvedTotal += 1;
    }
    if (a.kind === 'confused') {
      bucket.confused += 1;
      confusedTotal += 1;
    } else if (a.kind === 'insight') {
      bucket.insights += 1;
      insightTotal += 1;
    } else {
      bucket.questions += 1;
      questionTotal += 1;
    }
  }

  const pages = [...byPage.values()]
    .map((p) => ({
      ...p,
      heatScore: p.confused * 3 + p.questions * 2 + p.upvotes + p.insights,
    }))
    .sort((a, b) => a.page - b.page);

  const maxHeat = Math.max(1, ...pages.map((p) => p.heatScore));
  const hotspots = [...pages]
    .sort((a, b) => b.heatScore - a.heatScore)
    .slice(0, 3);

  return {
    pages: pages.map((p) => ({ ...p, intensityPct: Math.round((p.heatScore / maxHeat) * 100) })),
    hotspots,
    totals: {
      all: (annotations || []).length,
      confused: confusedTotal,
      questions: questionTotal,
      insights: insightTotal,
      unresolved: unresolvedTotal,
    },
  };
}

// ----------------------------------------------------------------------------
// 3. ADAPTIVE MASTERY PATHWAYS & PRE-LAB READINESS GATES
// ----------------------------------------------------------------------------
export const PRELAB_READINESS_CHECKS = {
  psis: [
    {
      q: 'In a 3-Way Match ERP control, which three documents must reconcile before Accounts Payable releases funds?',
      options: [
        'Purchase Order, Goods Received Note (GRN), and Supplier Invoice',
        'Purchase Requisition, Quotation, and Delivery Truck Waybill',
        'Tender Advertisement, Contract SLA, and Bank Statement',
      ],
      answer: 0,
      refresher: '3-Way Match reconciles PO (what was authorized), GRN (what physically arrived), and Invoice (what is billed).',
    },
    {
      q: 'Why does Blind Mode in the Bullwhip Effect amplify upstream order variance?',
      options: [
        'Suppliers refuse to accept electronic orders',
        'Each tier forecasts from distorted downstream orders instead of real point-of-sale (POS) demand',
        'Warehouse holding costs fall to zero',
      ],
      answer: 1,
      refresher: 'Sharing real-time POS demand collapses upstream order amplification and safety-stock hoarding.',
    },
    {
      q: 'What does Commitment Accounting prevent during requisition-to-order processing?',
      options: [
        'Double-committing the same departmental budget across uninvoiced open POs',
        'Sending RFQs to pre-qualified vendors',
        'Recording GS1 barcodes at receiving',
      ],
      answer: 0,
      refresher: 'Commitment accounting encumbers funds as soon as a PO is raised — not weeks later when the invoice arrives.',
    },
  ],
  negotiation: [
    {
      q: 'When does a positive Zone of Possible Agreement (ZOPA) exist in distributive bargaining?',
      options: [
        'When the Buyer’s Maximum Willingness to Pay is greater than or equal to the Seller’s Minimum Acceptable Price',
        'Whenever the buyer opens with a very low anchor',
        'Only when both sides have zero BATNA',
      ],
      answer: 0,
      refresher: 'ZOPA = [Seller Reservation Price, Buyer Reservation Price]. If Seller Min > Buyer Max, walk away to your BATNA.',
    },
    {
      q: 'How do integrative negotiators create value beyond splitting price?',
      options: [
        'By concealing all priorities until contract signature',
        'By trading issues of asymmetric value (e.g., longer term or faster payment for lower unit price)',
        'By refusing all concessions',
      ],
      answer: 1,
      refresher: 'Pareto-efficient deals exploit differing priorities across multiple issues to expand the joint pie.',
    },
    {
      q: 'What is the purpose of a Should-Cost model before meeting a supplier?',
      options: [
        'To replace competitive tendering completely',
        'To benchmark raw material, labor, overhead, and fair margin so negotiations stay fact-based',
        'To guarantee zero supplier profit',
      ],
      answer: 1,
      refresher: 'Should-Cost models anchor negotiations in verifiable cost drivers rather than arbitrary percentage discounts.',
    },
  ],
  tqm: [
    {
      q: 'In Statistical Process Control (SPC), what does a sample point above the Upper Control Limit (UCL) signify?',
      options: [
        'Normal random common-cause variation',
        'A special-cause out-of-control signal requiring immediate root-cause investigation',
        'That Cpk is automatically above 1.33',
      ],
      answer: 1,
      refresher: 'Points outside ±3σ limits indicate assignable/special-cause variation, not routine noise.',
    },
    {
      q: 'According to the Modern Cost of Quality (PAF) model, increasing Prevention spend typically:',
      options: [
        'Sharply reduces Internal and External Failure costs, lowering Total Cost of Quality',
        'Always raises total quality cost linearly',
        'Has no effect on customer warranty returns',
      ],
      answer: 0,
      refresher: 'Every cedi invested in defect prevention prevents multiples in scrap, rework, and lost customer goodwill.',
    },
    {
      q: 'Which quality tool is specifically designed to separate the "vital few" defect causes from the "trivial many"?',
      options: ['Scatter Diagram', 'Pareto Chart (80/20)', 'Process Flowchart'],
      answer: 1,
      refresher: 'Pareto analysis ranks failure modes by frequency/cost alongside a cumulative percentage curve.',
    },
  ],
  scm: [
    {
      q: 'In the EOQ model, total annual inventory cost is minimized where:',
      options: [
        'Annual Ordering Cost equals Annual Holding Cost',
        'Safety stock is set to zero',
        'Unit purchase price is ignored completely',
      ],
      answer: 0,
      refresher: 'At Q* = sqrt(2DS / H), the rising holding-cost line intersects the falling ordering-cost curve.',
    },
    {
      q: 'Under Incoterms 2020, which rule places maximum responsibility (including import customs clearance) on the seller?',
      options: ['EXW (Ex Works)', 'FOB (Free on Board)', 'DDP (Delivered Duty Paid)'],
      answer: 2,
      refresher: 'EXW is minimum seller obligation; DDP is maximum seller obligation all the way to buyer premises.',
    },
    {
      q: 'In cross-functional supply chain turnarounds, why can aggressive sales promotions harm ROI?',
      options: [
        'They create demand volatility that triggers stockouts, emergency freight, or excess obsolescence',
        'They always lower gross unit sales',
        'They eliminate the need for safety stock',
      ],
      answer: 0,
      refresher: 'Commercial promotions must be synchronized with purchasing lead times and production capacity.',
    },
  ],
};

export function evaluateMasteryGate(gate, studentQuizzes = [], passedLocalChecks = {}) {
  if (!gate || !gate.enabled) return { unlocked: true, reason: 'Open' };
  const minPct = Number(gate.minPct || 60);
  if (gate.mode === 'quiz' && gate.prereqQuizId) {
    const q = (studentQuizzes || []).find((x) => x.id === gate.prereqQuizId);
    const bestPct = q?.best && Number(q.best.max_score) > 0
      ? Math.round((Number(q.best.score) / Number(q.best.max_score)) * 100)
      : null;
    if (bestPct !== null && bestPct >= minPct) {
      return { unlocked: true, scorePct: bestPct, reason: `Mastery met (${bestPct}% ≥ ${minPct}%)` };
    }
    return {
      unlocked: false,
      scorePct: bestPct,
      requiredPct: minPct,
      prereqTitle: q?.title || 'Prerequisite Quiz',
      reason: bestPct === null
        ? `Complete "${q?.title || 'Prerequisite Quiz'}" with at least ${minPct}% to unlock.`
        : `Your best score is ${bestPct}%. Reach ${minPct}% on "${q?.title || 'Prerequisite Quiz'}" (or complete the quick readiness check) to unlock.`,
    };
  }
  if (gate.mode === 'readiness') {
    const passed = Boolean(passedLocalChecks[gate.targetLabId]);
    return {
      unlocked: passed,
      requiredPct: minPct,
      reason: passed ? 'Pre-Lab Readiness Check passed' : `Pass the quick 3-question Pre-Lab Readiness Check (≥ ${minPct}%) to unlock.`,
    };
  }
  return { unlocked: true, reason: 'Open' };
}

// ----------------------------------------------------------------------------
// 4. LIVE LECTURE DEBRIEF WALL & CLASS SCATTERPLOT ENGINE
// ----------------------------------------------------------------------------
export function buildDebriefDataset(submissions = [], maxMarks = 100) {
  const maxM = Math.max(1, Number(maxMarks || 100));
  const points = [];

  for (let i = 0; i < (submissions || []).length; i++) {
    const s = submissions[i];
    const body = String(s.text_response || s.typed_response || s.notes || '');
    const wordCount = body ? body.trim().split(/\s+/).filter(Boolean).length : 0;
    const score = s.marks !== null && s.marks !== undefined ? Number(s.marks) : null;
    const pctScore = score !== null ? Math.round((score / maxM) * 100) : null;

    // Extract optional lab KPI metrics if present (e.g. "ROI: 14.2%", "Service Level: 96.4%", "Resilience: 84/100")
    const svcMatch = body.match(/service\s*(?:level)?\s*[:=]\s*(\d+(?:\.\d+)?)\s*%/i);
    const roiMatch = body.match(/roi\s*[:=]\s*(-?\d+(?:\.\d+)?)\s*%/i);

    points.push({
      id: s.id || `sub_${i}`,
      name: s.profiles?.full_name || s.student_name || `Student ${i + 1}`,
      indexNo: s.profiles?.index_no || s.index_no || '',
      anonLabel: `Team / Student #${String(i + 1).padStart(2, '0')}`,
      score,
      pctScore,
      wordCount,
      servicePct: svcMatch ? Number(svcMatch[1]) : null,
      roiPct: roiMatch ? Number(roiMatch[1]) : null,
      submittedAt: s.submitted_at || s.created_at || null,
      excerpt: body.slice(0, 260),
    });
  }

  const graded = points.filter((p) => p.pctScore !== null);
  const avgPct = graded.length ? Math.round(graded.reduce((a, b) => a + b.pctScore, 0) / graded.length) : null;
  const sortedByScore = [...graded].sort((a, b) => b.pctScore - a.pctScore);
  const topExemplars = sortedByScore.slice(0, 3);
  const discussionOutliers = sortedByScore.length >= 4 ? sortedByScore.slice(-2).reverse() : [];

  const bins = [
    { label: '0–49%', count: graded.filter((p) => p.pctScore < 50).length },
    { label: '50–59%', count: graded.filter((p) => p.pctScore >= 50 && p.pctScore < 60).length },
    { label: '60–69%', count: graded.filter((p) => p.pctScore >= 60 && p.pctScore < 70).length },
    { label: '70–79%', count: graded.filter((p) => p.pctScore >= 70 && p.pctScore < 80).length },
    { label: '80–100%', count: graded.filter((p) => p.pctScore >= 80).length },
  ];

  return {
    points,
    totalSubmissions: points.length,
    gradedCount: graded.length,
    avgPct,
    avgWords: points.length ? Math.round(points.reduce((a, b) => a + b.wordCount, 0) / points.length) : 0,
    topExemplars,
    discussionOutliers,
    bins,
  };
}

// ----------------------------------------------------------------------------
// 5. CIPS / GTEC ACCREDITATION & PROGRAMME OUTCOME EVIDENCE ENGINE
// ----------------------------------------------------------------------------
export const CIPS_PLO_FRAMEWORK = [
  { code: 'PLO-1', cipsTheme: 'CIPS L4M1 / L5M1', title: 'Procurement Governance, Ethics & Public Compliance', keywords: ['ethics', 'governance', 'compliance', 'tender', 'audit', 'sod', 'public', 'contract', 'sla'] },
  { code: 'PLO-2', cipsTheme: 'CIPS L4M4 / L5M2', title: 'Strategic Sourcing, Spend Analytics & Supplier Evaluation', keywords: ['spend', 'sourcing', 'supplier', 'scorecard', 'category', 'rfq', 'vendor', 'abc', 'landed'] },
  { code: 'PLO-3', cipsTheme: 'CIPS L4M5 / L5M5', title: 'Commercial Negotiation, Costing & Contract Value', keywords: ['negotiat', 'zopa', 'batna', 'pareto', 'should', 'cost', 'concession', 'bargain', 'price'] },
  { code: 'PLO-4', cipsTheme: 'CIPS L4M7 / L5M7', title: 'Inventory Control, Warehousing & Supply Chain Network Design', keywords: ['eoq', 'inventory', 'wms', 'warehouse', 'bullwhip', 'whip', 'network', 'logistics', 'safety', 'turnaround'] },
  { code: 'PLO-5', cipsTheme: 'CIPS L4M2 / L5M9', title: 'Procurement Information Systems, ERP & Master Data', keywords: ['erp', 'psis', 'match', 'barcode', 'gs1', 'scan', 'requisition', 'master', 'seven names', 'system'] },
  { code: 'PLO-6', cipsTheme: 'CIPS L4M8 / L6M3', title: 'Total Quality Management, Sustainability & Green Supply Chains', keywords: ['quality', 'tqm', 'spc', 'pareto', 'coq', 'green', 'sustainab', 'esg', 'carbon', 'iso'] },
];

export function mapAssessmentToPlo(title = '', explicitPlo = '') {
  if (explicitPlo && CIPS_PLO_FRAMEWORK.some((p) => p.code === explicitPlo)) return explicitPlo;
  const t = String(title || '').toLowerCase();
  for (const plo of CIPS_PLO_FRAMEWORK) {
    if (plo.keywords.some((kw) => t.includes(kw))) return plo.code;
  }
  return 'PLO-2';
}

export function computeAccreditationEvidence({ course = {}, assessments = [], targetThresholdPct = 60 }) {
  // Each assessment: { id, kind: 'quiz'|'assignment'|'lab', title, ploCode?, maxMarks, scores: number[] }
  const byPlo = new Map(
    CIPS_PLO_FRAMEWORK.map((p) => [
      p.code,
      { ...p, instruments: [], totalScores: 0, meetingThreshold: 0, pctSum: 0, distinctionCount: 0 },
    ]),
  );

  for (const a of assessments || []) {
    const code = mapAssessmentToPlo(a.title, a.ploCode);
    const bucket = byPlo.get(code);
    const maxM = Math.max(1, Number(a.maxMarks || 100));
    const validScores = (a.scores || []).filter((x) => x !== null && x !== undefined && !Number.isNaN(Number(x)));
    const avgPct = validScores.length
      ? Math.round((validScores.reduce((s, x) => s + (Number(x) / maxM) * 100, 0) / validScores.length))
      : null;

    bucket.instruments.push({
      id: a.id,
      kind: a.kind || 'assignment',
      title: a.title,
      sampleSize: validScores.length,
      avgPct,
    });

    for (const sc of validScores) {
      const p = (Number(sc) / maxM) * 100;
      bucket.totalScores += 1;
      bucket.pctSum += p;
      if (p >= targetThresholdPct) bucket.meetingThreshold += 1;
      if (p >= 80) bucket.distinctionCount += 1;
    }
  }

  const outcomes = [...byPlo.values()].map((b) => {
    const avgPct = b.totalScores > 0 ? Math.round(b.pctSum / b.totalScores) : null;
    const attainmentPct = b.totalScores > 0 ? Math.round((b.meetingThreshold / b.totalScores) * 100) : null;
    const status =
      attainmentPct === null
        ? 'Not Yet Assessed'
        : attainmentPct >= 80
          ? 'Exceeds Standard'
          : attainmentPct >= 65
            ? 'Meets Standard'
            : 'Action Plan Required';
    return {
      code: b.code,
      cipsTheme: b.cipsTheme,
      title: b.title,
      instrumentCount: b.instruments.length,
      instruments: b.instruments,
      sampleSize: b.totalScores,
      avgPct,
      attainmentPct,
      distinctionPct: b.totalScores > 0 ? Math.round((b.distinctionCount / b.totalScores) * 100) : null,
      status,
    };
  });

  const assessed = outcomes.filter((o) => o.attainmentPct !== null);
  const overallAttainmentPct = assessed.length
    ? Math.round(assessed.reduce((s, o) => s + o.attainmentPct, 0) / assessed.length)
    : null;

  return {
    courseCode: course.code || '',
    courseTitle: course.title || '',
    targetThresholdPct,
    assessedCount: assessed.length,
    overallAttainmentPct,
    outcomes,
  };
}

export function buildAccreditationExcelSheets(evidence) {
  const summaryRows = [
    ['PLO Code', 'CIPS Alignment', 'Programme Learning Outcome', 'Mapped Instruments', 'Scripts Evaluated', 'Cohort Mean %', `Attainment ≥${evidence.targetThresholdPct}%`, 'Distinction (≥80%)', 'Assurance Status'],
    ...evidence.outcomes.map((o) => [
      sanitizeSpreadsheetCell(o.code),
      sanitizeSpreadsheetCell(o.cipsTheme),
      sanitizeSpreadsheetCell(o.title),
      o.instrumentCount,
      o.sampleSize,
      o.avgPct !== null ? `${o.avgPct}%` : '—',
      o.attainmentPct !== null ? `${o.attainmentPct}%` : '—',
      o.distinctionPct !== null ? `${o.distinctionPct}%` : '—',
      sanitizeSpreadsheetCell(o.status),
    ]),
  ];

  const detailRows = [
    ['PLO Code', 'Assessment Type', 'Instrument Title', 'Scripts Evaluated', 'Mean Score %'],
    ...evidence.outcomes.flatMap((o) =>
      o.instruments.map((inst) => [
        sanitizeSpreadsheetCell(o.code),
        sanitizeSpreadsheetCell(inst.kind.toUpperCase()),
        sanitizeSpreadsheetCell(inst.title),
        inst.sampleSize,
        inst.avgPct !== null ? `${inst.avgPct}%` : '—',
      ]),
    ),
  ];

  return [
    { name: 'PLO Attainment Summary', rows: summaryRows },
    { name: 'Mapped Instruments', rows: detailRows },
  ];
}

export function buildAccreditationPdfLines(evidence, lecturerName = 'Course Lecturer') {
  const lines = [
    'DEPARTMENTAL ACCREDITATION & CIPS OUTCOME EVIDENCE REPORT',
    `Course:              ${evidence.courseCode} — ${evidence.courseTitle}`,
    `Prepared By:         ${lecturerName}`,
    `Benchmark Threshold: ≥ ${evidence.targetThresholdPct}% per student script`,
    `Overall Attainment:  ${evidence.overallAttainmentPct !== null ? `${evidence.overallAttainmentPct}%` : 'Pending assessments'} (${evidence.assessedCount}/6 PLOs evidenced)`,
    `Generated:           ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    '========================================================================',
  ];
  for (const o of evidence.outcomes) {
    lines.push(
      '',
      `${o.code} [${o.cipsTheme}] — ${o.title}`,
      `  Status: ${o.status} | Mean: ${o.avgPct !== null ? `${o.avgPct}%` : '—'} | Attainment: ${o.attainmentPct !== null ? `${o.attainmentPct}%` : '—'} | Scripts: ${o.sampleSize}`,
    );
    for (const inst of o.instruments) {
      lines.push(`    • (${inst.kind.toUpperCase()}) ${inst.title}: ${inst.avgPct !== null ? `${inst.avgPct}% avg` : 'no marks yet'} (n=${inst.sampleSize})`);
    }
  }
  return lines;
}

// ----------------------------------------------------------------------------
// 6. OFFICE-HOURS SLOT GENERATOR & AI-USAGE DISCLOSURE STANDARDS
// ----------------------------------------------------------------------------
export function generateOfficeHourSlots({
  slotDate,
  date,
  startTime = '14:00',
  endTime = '16:00',
  durationMins,
  durationMinutes,
  mode = 'in_person',
  locationOrLink = '',
  topicScope = 'thesis',
}) {
  const effectiveDate = slotDate || date;
  const toMins = (t) => {
    const [h, m] = String(t || '14:00').split(':').map((x) => parseInt(x, 10) || 0);
    return h * 60 + m;
  };
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0') }:${String(m % 60).padStart(2, '0')}`;
  const dur = Math.max(10, Math.min(90, Number(durationMins ?? durationMinutes ?? 20) || 20));
  const start = toMins(startTime);
  const end = toMins(endTime);
  const slots = [];
  for (let cursor = start; cursor + dur <= end && slots.length < 20; cursor += dur) {
    slots.push({
      slot_date: effectiveDate,
      start_time: fmt(cursor),
      end_time: fmt(cursor + dur),
      mode,
      location_or_link: String(locationOrLink || '').trim(),
      topic_scope: topicScope,
      status: 'open',
    });
  }
  return slots;
}

export const AI_DISCLOSURE_OPTIONS = [
  { id: 'none', label: 'No AI tools used — 100% original student drafting & editing' },
  { id: 'grammar', label: 'Grammar & spell-checking only (e.g., Grammarly / Word Editor)' },
  { id: 'brainstorm', label: 'Permitted brainstorming / outline structuring (no AI-generated prose)' },
  { id: 'code_stats', label: 'Data analysis / SPSS / Excel formula assistance (verified by student)' },
];

export const EXTERNAL_RECOMMENDATIONS = [
  'Pass with Distinction (No Corrections)',
  'Pass Subject to Minor Editorial Corrections (2 Weeks)',
  'Pass Subject to Moderate Revisions (Supervisor Sign-off)',
  'Major Revisions Required & Re-examination',
  'Not Recommended for Award',
];
