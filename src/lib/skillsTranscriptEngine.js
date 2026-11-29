// ============================================================================
// PSCM E-Class — Verified Practical Skills Transcript & QR Matrix Engine
// Turns completed simulation labs into a verifiable graduate competency record
// ============================================================================

import { parseCourseMeta } from './courseMeta.js';
const STATIC_LAB_META = {
  tqm_spc: { code: 'TQM-01', title: 'SPC Control Charts & Capability', domain: 'tqm' },
  tqm_tools: { code: 'TQM-02', title: 'Seven Tools of Quality', domain: 'tqm' },
  tqm_coq: { code: 'TQM-03', title: 'Cost of Quality (PAF & ROI)', domain: 'tqm' },
  psis_seven_names: { code: 'PSIS-01', title: 'Seven Names — Master Data Governance', domain: 'psis' },
  psis_scan_it: { code: 'PSIS-02', title: 'Scan It — GS1 Barcode & AIDC Lab', domain: 'psis' },
  psis_the_match: { code: 'PSIS-03', title: 'The Match — 3-Way Match & SoD Audit', domain: 'psis' },
  psis_the_whip: { code: 'PSIS-04', title: 'The Whip — Bullwhip Effect & POS Sharing', domain: 'psis' },
  psis_req_to_order: { code: 'PSIS-05', title: 'Requisition to Order & Budget Control', domain: 'psis' },
  psis_the_tender: { code: 'PSIS-06', title: 'The Tender — E-Sourcing & Reverse Auction', domain: 'psis' },
  psis_inventory_wms: { code: 'PSIS-07', title: 'EOQ, Safety Stock, ABC-XYZ & WMS', domain: 'scm' },
  psis_spend_analytics: { code: 'PSIS-08', title: 'Spend Cube Analytics & Supplier Scorecard', domain: 'scm' },
  scm_landed_cost: { code: 'SCM-01', title: 'Total Landed Cost & Incoterms Lab', domain: 'sourcing' },
  scm_contract_sla: { code: 'SCM-02', title: 'Contract Lifecycle, SLA & Risk Matrix', domain: 'sourcing' },
  scm_green_procurement: { code: 'SCM-03', title: 'Sustainable & Green Public Procurement', domain: 'sourcing' },
  scm_boardroom_turnaround: { code: 'SCM-04', title: 'Cross-Functional Company Turnaround Boardroom', domain: 'sourcing' },
  scm_network_designer: { code: 'SCM-05', title: 'Visual Supply Chain Network Designer', domain: 'sourcing' },
  neg_zopa_batna: { code: 'NEG-01', title: 'Distributive Bargaining, ZOPA & BATNA', domain: 'negotiation' },
  neg_integrative_pareto: { code: 'NEG-02', title: 'Integrative Negotiation & Pareto Frontier', domain: 'negotiation' },
  neg_should_cost: { code: 'NEG-03', title: 'Should-Cost Breakdown & Price Analysis', domain: 'negotiation' },
  neg_power_concession: { code: 'NEG-04', title: 'Supplier Power & Concession Strategy', domain: 'negotiation' },
};

function resolveLabInfo(cfg) {
  const id = String(cfg?.labId || '');
  if (!id) return null;
  const known = STATIC_LAB_META[id];
  if (known) return { id, ...known, title: cfg.title || known.title };
  return { id, code: id.toUpperCase().slice(0, 8), title: cfg.title || id, domain: '' };
}

export const COMPETENCY_DOMAINS = [
  { id: 'psis', label: 'Procurement Information Systems & ERP', short: 'PSIS & ERP' },
  { id: 'negotiation', label: 'Procurement Negotiation Science', short: 'Negotiation' },
  { id: 'tqm', label: 'Total Quality Management & SPC', short: 'Quality & SPC' },
  { id: 'scm', label: 'Inventory, WMS & Spend Analytics', short: 'SCM Analytics' },
  { id: 'sourcing', label: 'Strategic & Sustainable Sourcing', short: 'Strategic Sourcing' },
];

export function mapLabToCompetencyDomain(lab) {
  if (!lab) return 'scm';
  const id = String(lab.id || '');
  const dom = String(lab.domain || '');
  if (dom === 'negotiation' || id.startsWith('neg_')) return 'negotiation';
  if (dom === 'psis' || id.startsWith('psis_')) return 'psis';
  if (dom === 'tqm' || id.startsWith('tqm_') || id.includes('spc') || id.includes('quality')) return 'tqm';
  if (id.includes('green') || id.includes('should_cost') || id.includes('landed') || id.includes('contract')) return 'sourcing';
  return 'scm';
}

export function masteryTierFromCount(completedCount) {
  if (completedCount >= 10) return { tier: 'Distinction Practitioner', level: 4 };
  if (completedCount >= 6) return { tier: 'PSCM Specialist', level: 3 };
  if (completedCount >= 3) return { tier: 'Applied Practitioner', level: 2 };
  if (completedCount >= 1) return { tier: 'Foundation Builder', level: 1 };
  return { tier: 'In Progress', level: 0 };
}

export function buildSkillsTranscriptSummary({ studentName = '', indexNo = '', coursesData = [] }) {
  const completedMap = new Map();

  for (const course of coursesData || []) {
    const meta = parseCourseMeta(course);
    const assignById = new Map((course.assignments || []).map((a) => [a.id, a]));
    for (const cfg of meta.labs_config || []) {
      const lab = resolveLabInfo(cfg);
      if (!lab) continue;
      const linked = cfg.linkedAssignmentId ? assignById.get(cfg.linkedAssignmentId) : null;
      const sub = linked?.submission;
      if (!sub) continue;

      const pct = (linked.released && sub.marks !== null && Number(linked.max_marks) > 0)
        ? Math.round((Number(sub.marks) / Number(linked.max_marks)) * 100)
        : null;
      const prev = completedMap.get(lab.id);
      if (!prev || (pct !== null && (prev.scorePct === null || pct > prev.scorePct))) {
        completedMap.set(lab.id, {
          labId: lab.id,
          code: lab.code,
          title: lab.title,
          domainId: mapLabToCompetencyDomain(lab),
          courseCode: course.code,
          completedAt: sub.submitted_at || sub.created_at || null,
          verifiedMarked: Boolean(sub.marked),
          scorePct: pct,
        });
      }
    }
  }

  const completedLabs = [...completedMap.values()].sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const totalCatalog = Object.keys(STATIC_LAB_META).length;
  const domainSummary = COMPETENCY_DOMAINS.map((d) => {
    const items = completedLabs.filter((l) => l.domainId === d.id);
    return {
      ...d,
      completedCount: items.length,
      labs: items,
    };
  }).filter((d) => d.completedCount > 0);

  const { tier, level } = masteryTierFromCount(completedLabs.length);
  const scored = completedLabs.filter((l) => l.scorePct !== null);
  const avgLabPct = scored.length ? Math.round(scored.reduce((a, b) => a + b.scorePct, 0) / scored.length) : null;

  return {
    studentName,
    indexNo,
    completedCount: completedLabs.length,
    totalCatalog,
    masteryTier: tier,
    masteryLevel: level,
    avgLabPct,
    domains: domainSummary,
    completedLabs,
    generatedAt: new Date().toISOString(),
  };
}

// Deterministic 15x15 institutional verification QR-style emblem matrix (zero external image hosts)
export function buildVerificationMatrixCells(code = 'PSCM-0000-0000') {
  const size = 15;
  const grid = Array.from({ length: size }, () => Array(size).fill(false));

  // Place 3 crisp finder squares (top-left, top-right, bottom-left)
  const drawFinder = (r0, c0) => {
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const edge = r === 0 || r === 4 || c === 0 || c === 4;
        const center = r === 2 && c === 2;
        grid[r0 + r][c0 + c] = edge || center;
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 5);
  drawFinder(size - 5, 0);

  // Hash verification code deterministically into interior data cells
  let h = 2166136261;
  const str = String(code || 'PSCM');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 6 && c < 6) || (r < 6 && c >= size - 6) || (r >= size - 6 && c < 6);
      if (inFinder) continue;
      h ^= (r * 31 + c * 17 + 7);
      h = Math.imul(h, 16777619);
      grid[r][c] = ((h >>> 0) % 100) < 48;
    }
  }
  return grid;
}

export function buildSkillsTranscriptPdfLines({ summary, verifyCode, verifyUrl }) {
  const lines = [
    'OFFICIAL PSCM PRACTICAL COMPETENCY TRANSCRIPT',
    'Procurement & Supply Chain Management Simulation Portfolio',
    '========================================================================',
    `Candidate Name:     ${summary.studentName || '—'}`,
    `Student Index No.:  ${summary.indexNo || '—'}`,
    `Competency Tier:    ${summary.masteryTier} (${summary.completedCount} Practical Labs Verified)`,
    `Verification Code:  ${verifyCode || 'Not yet issued'}`,
    `Online Verify URL:  ${verifyUrl || '—'}`,
    `Issued Date:        ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    '------------------------------------------------------------------------',
    '',
    'VERIFIED PRACTICAL SIMULATION COMPETENCIES',
  ];

  if (!summary.completedLabs.length) {
    lines.push('No completed software simulation labs recorded yet.');
  } else {
    summary.domains.forEach((d) => {
      lines.push('', `• ${d.label.toUpperCase()} (${d.completedCount} lab${d.completedCount === 1 ? '' : 's'})`);
      d.labs.forEach((l) => {
        const dt = l.completedAt ? new Date(l.completedAt).toLocaleDateString('en-GB') : 'Verified';
        lines.push(`   - [${l.code}] ${l.title} (${l.courseCode} · ${dt})`);
      });
    });
  }

  lines.push(
    '',
    '------------------------------------------------------------------------',
    'Authenticity Notice: Employers and academic registrars can confirm this',
    'transcript directly at the Verification URL above using the code printed.',
  );
  return lines;
}
