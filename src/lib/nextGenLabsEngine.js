// ============================================================================
// PSCM E-Class — Next-Gen Interactive Simulation Engines (Labs #19 & #20)
//   Lab #19: Cross-Functional "Company Turnaround" Boardroom Sim (Inchainge-style)
//   Lab #20: Visual Supply Chain Network Designer (SCM Globe-style 30-Day Sim)
// Pure deterministic ES modules (zero external dependencies, 100% Node-testable).
// ============================================================================

// ----------------------------------------------------------------------------
// LAB #19: CROSS-FUNCTIONAL "COMPANY TURNAROUND" BOARDROOM SIM
// ----------------------------------------------------------------------------
export const BOARDROOM_PRESETS = [
  {
    id: 'akoma_beverages',
    name: 'Akoma Natural Juices (Tema) — Bleeding −6.2% ROI',
    summary: 'A struggling bottled beverage firm facing frequent stockouts, high supplier rejects, and angry retail chains.',
    baseRevenue: 4800000, // GHS / quarter
    startingRoiPct: -6.2,
    initialDecisions: {
      // VP Purchasing
      supplierReliability: 78, // 70 - 98 %
      paymentTermsDays: 60, // 15 - 90 days
      dualSourcing: false,
      // VP Supply Chain
      safetyStockWeeks: 1.5, // 0.5 - 6 weeks
      reviewCycleDays: 14, // 3 - 30 days
      // VP Operations
      lotSizeUnits: 12000, // 2000 - 25000
      preventiveMaintPct: 3, // 1 - 12 % of ops budget
      // VP Sales
      promisedServicePct: 97, // 85 - 99 %
      shelfLifePromisePct: 80, // 55 - 90 %
      promoIntensityPct: 18, // 0 - 30 %
    },
  },
  {
    id: 'korle_med_supply',
    name: 'GoldCoast Medical Consumables — Turnaround Crisis',
    summary: 'Hospital supply distributor hit by cold-chain delays, emergency air-freight penalties, and over-promised SLAs.',
    baseRevenue: 6200000,
    startingRoiPct: -4.8,
    initialDecisions: {
      supplierReliability: 82,
      paymentTermsDays: 75,
      dualSourcing: false,
      safetyStockWeeks: 1.0,
      reviewCycleDays: 14,
      lotSizeUnits: 16000,
      preventiveMaintPct: 2,
      promisedServicePct: 98,
      shelfLifePromisePct: 82,
      promoIntensityPct: 12,
    },
  },
];

export const BOARDROOM_SEATS = [
  {
    id: 'purchasing',
    title: 'VP Purchasing',
    accent: '#0f766e',
    objective: 'Balance supplier reliability, dual-sourcing resilience, and working-capital payment terms.',
  },
  {
    id: 'supply_chain',
    title: 'VP Supply Chain',
    accent: '#1d4ed8',
    objective: 'Right-size safety stock & inventory review cadence without causing obsolescence or cash lock-up.',
  },
  {
    id: 'operations',
    title: 'VP Operations',
    accent: '#b45309',
    objective: 'Align production lot sizes and preventive maintenance to cut breakdowns & changeovers.',
  },
  {
    id: 'sales',
    title: 'VP Sales',
    accent: '#7c3aed',
    objective: 'Set realistic service-level and shelf-life promises that operations and sourcing can actually fulfill.',
  },
];

export function evaluateBoardroomTurnaround(decisions = {}, preset = BOARDROOM_PRESETS[0]) {
  const d = { ...preset.initialDecisions, ...decisions };
  const baseRev = Number(preset.baseRevenue || 4800000);

  const rel = Math.max(70, Math.min(99, Number(d.supplierReliability) || 80));
  const payDays = Math.max(15, Math.min(90, Number(d.paymentTermsDays) || 45));
  const dual = Boolean(d.dualSourcing);
  const ssWeeks = Math.max(0.5, Math.min(6, Number(d.safetyStockWeeks) || 2));
  const reviewDays = Math.max(3, Math.min(30, Number(d.reviewCycleDays) || 14));
  const lotSize = Math.max(2000, Math.min(25000, Number(d.lotSizeUnits) || 10000));
  const maintPct = Math.max(1, Math.min(12, Number(d.preventiveMaintPct) || 4));
  const promisedSvc = Math.max(85, Math.min(99.5, Number(d.promisedServicePct) || 95));
  const shelfPromise = Math.max(55, Math.min(90, Number(d.shelfLifePromisePct) || 75));
  const promoPct = Math.max(0, Math.min(30, Number(d.promoIntensityPct) || 10));

  // Effective supplier delivery reliability (harsh payment terms hurt supplier priority)
  const termFriction = Math.max(0, (payDays - 45) * 0.14);
  const effectiveSupplierRel = Math.min(99.5, rel + (dual ? 4.2 : 0) - termFriction);

  // Machine uptime & manufacturing adherence
  const uptimePct = Math.min(98.5, 81 + maintPct * 2.1 - Math.max(0, (25000 - lotSize) / 25000) * 3.5);

  // Demand volatility created by aggressive promotions
  const demandBoost = 1 + (promoPct / 100) * 0.35;
  const promoVolatility = promoPct * 0.18;

  // Achieved service level depends on alignment of Purchasing + Supply Chain + Ops vs Sales volatility
  const bufferScore = ssWeeks * 4.4 - (reviewDays - 7) * 0.25;
  const rawService =
    66 +
    (effectiveSupplierRel - 75) * 0.55 +
    (uptimePct - 80) * 0.45 +
    bufferScore -
    promoVolatility;
  const achievedServicePct = Number(Math.max(68, Math.min(99.5, rawService)).toFixed(1));

  // Shelf-life obsolescence risk: big lot sizes + high safety stock + strict shelf-life promise = heavy scrap
  const avgAgeWeeks = ssWeeks * 1.15 + (lotSize / 12000) * 1.3 + (reviewDays / 14) * 0.6;
  const maxAllowedAgeWeeks = Math.max(1.2, ((100 - shelfPromise) / 100) * 14);
  const obsolescencePct = Number(Math.max(0.4, Math.min(24, Math.max(0, avgAgeWeeks - maxAllowedAgeWeeks) * 3.8 + 0.6)).toFixed(1));

  // Cross-functional conflicts diagnostics
  const conflicts = [];
  const slaGap = Number((promisedSvc - achievedServicePct).toFixed(1));
  if (slaGap > 1.5) {
    conflicts.push({
      pair: 'Sales vs. Supply Chain',
      severity: 'high',
      message: `Sales promised ${promisedSvc}% service but network only delivered ${achievedServicePct}% (−${slaGap}% SLA breach penalty).`,
    });
  }
  if (obsolescencePct >= 6.5) {
    conflicts.push({
      pair: 'Operations / SC vs. Sales',
      severity: 'high',
      message: `Large lot size (${lotSize.toLocaleString()}) + ${ssWeeks}w safety stock breached the ${shelfPromise}% shelf-life promise (${obsolescencePct}% scrap).`,
    });
  }
  if (payDays >= 65 && rel >= 90) {
    conflicts.push({
      pair: 'Purchasing Squeeze',
      severity: 'medium',
      message: `Demanding ${payDays}-day payment terms from premium suppliers degraded delivery priority by −${termFriction.toFixed(1)}%.`,
    });
  }
  if (promoPct >= 20 && ssWeeks < 2.2) {
    conflicts.push({
      pair: 'Sales Promotions vs. Inventory',
      severity: 'medium',
      message: `High ${promoPct}% promotion intensity triggered demand spikes with only ${ssWeeks}w safety stock.`,
    });
  }

  // Financial P&L (GHS per quarter)
  const grossRevenue = baseRev * demandBoost * (0.85 + (achievedServicePct / 100) * 0.17);
  const slaPenalty = slaGap > 0 ? grossRevenue * (slaGap * 0.011) : 0;
  const promoDiscount = grossRevenue * (promoPct / 100) * 0.16;
  const netRevenue = grossRevenue - slaPenalty - promoDiscount;

  const purchaseUnitFactor = 0.48 + ((rel - 75) / 100) * 0.24 + (dual ? 0.022 : 0) - Math.min(0.018, (payDays - 30) * 0.00025);
  const purchasingCost = grossRevenue * purchaseUnitFactor;
  const obsolescenceCost = grossRevenue * (obsolescencePct / 100) * 0.62;
  const holdingCost = grossRevenue * (ssWeeks * 0.012 + (lotSize / 25000) * 0.014);
  const opsCost = grossRevenue * (0.14 + (maintPct / 100) * 0.42 + (100 - uptimePct) * 0.0048 + (25000 - lotSize) / 25000 * 0.032);
  const emergencyFreight = slaGap > 0 ? grossRevenue * (slaGap * 0.0065) : 0;
  const overhead = baseRev * 0.125;

  const totalCost = purchasingCost + obsolescenceCost + holdingCost + opsCost + emergencyFreight + overhead;
  const operatingProfit = netRevenue - totalCost;

  // Capital employed (working capital + plant)
  const inventoryValue = baseRev * 0.16 * (ssWeeks / 2) * (0.7 + lotSize / 20000);
  const payablesCredit = (purchasingCost / 90) * payDays;
  const investedCapital = Math.max(baseRev * 0.45, baseRev * 0.72 + inventoryValue - payablesCredit * 0.35);
  const roiPct = Number(((operatingProfit * 4 / investedCapital) * 100).toFixed(1));

  // Simulate 4-quarter trajectory from starting ROI to achieved steady-state ROI
  const startRoi = Number(preset.startingRoiPct ?? -6.0);
  const quarters = [1, 2, 3, 4].map((q) => {
    const progress = q / 4;
    const shock = q === 3 ? (dual ? -0.6 : -2.4) : 0; // Q3 port congestion stress test
    const qRoi = Number((startRoi + (roiPct - startRoi) * Math.pow(progress, 0.85) + shock).toFixed(1));
    return { quarter: `Q${q}`, roiPct: qRoi, servicePct: Number(Math.max(68, achievedServicePct + shock * 0.7).toFixed(1)) };
  });

  // Alignment Index (0 - 100)
  const alignmentScore = Math.max(
    10,
    Math.min(100, Math.round(92 - conflicts.filter((c) => c.severity === 'high').length * 18 - conflicts.filter((c) => c.severity === 'medium').length * 9 - Math.max(0, slaGap) * 2.2)),
  );

  const verdict =
    roiPct >= 10 && alignmentScore >= 75
      ? 'Turnaround Achieved'
      : roiPct >= 2
        ? 'Stabilizing — Alignment Gaps Remain'
        : 'Still Loss-Making — Cross-Functional Misalignment';

  return {
    decisions: d,
    roiPct,
    roiDeltaPct: Number((roiPct - startRoi).toFixed(1)),
    operatingProfit: Math.round(operatingProfit),
    netRevenue: Math.round(netRevenue),
    totalCost: Math.round(totalCost),
    achievedServicePct,
    promisedServicePct: promisedSvc,
    slaGap: Math.max(0, slaGap),
    obsolescencePct,
    uptimePct: Number(uptimePct.toFixed(1)),
    effectiveSupplierRel: Number(effectiveSupplierRel.toFixed(1)),
    alignmentScore,
    conflicts,
    quarters,
    verdict,
    costBreakdown: {
      purchasing: Math.round(purchasingCost),
      operations: Math.round(opsCost),
      holding: Math.round(holdingCost),
      obsolescence: Math.round(obsolescenceCost),
      penaltiesAndFreight: Math.round(slaPenalty + emergencyFreight),
    },
  };
}

export function buildBoardroomReportLines(evalResult, preset, judgement = '') {
  return [
    'PSCM BOARDROOM TURNAROUND SIMULATION REPORT',
    `Scenario: ${preset?.name || 'Turnaround Case'}`,
    `Turnaround Verdict: ${evalResult.verdict}`,
    `Annualized ROI: ${evalResult.roiPct}% (Change vs. Baseline: ${evalResult.roiDeltaPct >= 0 ? '+' : ''}${evalResult.roiDeltaPct}%)`,
    `Cross-Functional Alignment Score: ${evalResult.alignmentScore}/100`,
    `Achieved Service Level: ${evalResult.achievedServicePct}% vs. Promised ${evalResult.promisedServicePct}%`,
    `Obsolescence / Scrap: ${evalResult.obsolescencePct}% | Machine Uptime: ${evalResult.uptimePct}%`,
    `Quarterly Operating Profit: GHS ${evalResult.operatingProfit.toLocaleString()}`,
    `Active Cross-Departmental Conflicts: ${evalResult.conflicts.length}`,
    ...evalResult.conflicts.map((c) => `  - [${c.pair}] ${c.message}`),
    '',
    'EXECUTIVE BOARDROOM JUDGEMENT:',
    judgement || '(Not entered)',
  ];
}

// ----------------------------------------------------------------------------
// LAB #20: VISUAL SUPPLY CHAIN NETWORK DESIGNER (30-DAY CORRIDOR SIMULATOR)
// ----------------------------------------------------------------------------
export const FLEET_MODES = {
  standard_truck: {
    id: 'standard_truck',
    label: 'Standard 15T Truck',
    speedFactor: 1.0,
    capacityUnits: 1200,
    costPerKm: 8.5, // GHS
    co2PerKm: 0.92, // kg CO2
    spoilageRiskPct: 4.5,
  },
  cold_chain: {
    id: 'cold_chain',
    label: 'Refrigerated Cold-Chain Van',
    speedFactor: 1.15,
    capacityUnits: 850,
    costPerKm: 13.8,
    co2PerKm: 1.24,
    spoilageRiskPct: 0.6,
  },
  rail_intermodal: {
    id: 'rail_intermodal',
    label: 'Rail + Last-Mile Intermodal',
    speedFactor: 0.78,
    capacityUnits: 2600,
    costPerKm: 5.4,
    co2PerKm: 0.36,
    spoilageRiskPct: 2.2,
  },
};

export const NETWORK_CORRIDOR_PRESETS = [
  {
    id: 'ghana_health_corridor',
    name: 'Ghana Essential Medicines Corridor (Tema → Clinics)',
    description: 'Design a resilient 30-day national distribution network from Tema Port across regional hubs to coastal and northern clinics.',
    horizonDays: 30,
    nodes: [
      { id: 'tema', name: 'Tema Port Entry', role: 'port', x: 350, y: 245, dailyDemand: 0, fixedCostDay: 1400, defaultActive: true, lockActive: true },
      { id: 'accra_hub', name: 'Accra Central Depot', role: 'hub', x: 292, y: 258, dailyDemand: 320, fixedCostDay: 1850, defaultActive: true, lockActive: false },
      { id: 'kumasi_hub', name: 'Kumasi Regional Hub', role: 'hub', x: 225, y: 158, dailyDemand: 280, fixedCostDay: 1600, defaultActive: true, lockActive: false },
      { id: 'takoradi', name: 'Takoradi Western Clinic', role: 'clinic', x: 118, y: 274, dailyDemand: 190, fixedCostDay: 0, defaultActive: true, lockActive: true },
      { id: 'ho', name: 'Ho Volta Hospital', role: 'clinic', x: 432, y: 188, dailyDemand: 150, fixedCostDay: 0, defaultActive: true, lockActive: true },
      { id: 'tamale', name: 'Tamale Northern Teaching', role: 'clinic', x: 268, y: 48, dailyDemand: 240, fixedCostDay: 0, defaultActive: true, lockActive: true },
    ],
    routes: [
      { id: 'r1', from: 'tema', to: 'accra_hub', km: 35, baseLeadDays: 1 },
      { id: 'r2', from: 'tema', to: 'ho', km: 148, baseLeadDays: 2 },
      { id: 'r3', from: 'accra_hub', to: 'takoradi', km: 228, baseLeadDays: 2 },
      { id: 'r4', from: 'accra_hub', to: 'kumasi_hub', km: 250, baseLeadDays: 2 },
      { id: 'r5', from: 'kumasi_hub', to: 'tamale', km: 385, baseLeadDays: 3 },
      { id: 'r6', from: 'tema', to: 'tamale', km: 645, baseLeadDays: 5, directFallback: true },
      { id: 'r7', from: 'tema', to: 'takoradi', km: 265, baseLeadDays: 3, directFallback: true },
    ],
  },
];

export function simulateSupplyNetwork30Days({
  preset = NETWORK_CORRIDOR_PRESETS[0],
  activeHubs = { accra_hub: true, kumasi_hub: true },
  fleetMode = 'standard_truck',
  reorderDaysCover = 5,
  orderBatchUnits = 2400,
  disruptionDay = 14, // 0 = no disruption; >0 = 3-day highway/port delay
} = {}) {
  const fleet = FLEET_MODES[fleetMode] || FLEET_MODES.standard_truck;
  const horizon = Number(preset.horizonDays || 30);
  const coverDays = Math.max(1, Math.min(12, Number(reorderDaysCover) || 5));
  const batch = Math.max(800, Math.min(6000, Number(orderBatchUnits) || 2400));

  const accraOn = activeHubs.accra_hub !== false;
  const kumasiOn = activeHubs.kumasi_hub !== false;

  // Determine effective route distance & lead time to each demand node
  const demandNodes = preset.nodes.filter((n) => n.dailyDemand > 0);
  const nodeConfigs = demandNodes.map((n) => {
    let km = 35;
    let baseLead = 1;
    let parentHub = 'tema';
    if (n.id === 'accra_hub') {
      km = 35; baseLead = 1; parentHub = 'tema';
    } else if (n.id === 'ho') {
      km = 148; baseLead = 2; parentHub = 'tema';
    } else if (n.id === 'takoradi') {
      if (accraOn) { km = 228; baseLead = 2; parentHub = 'accra_hub'; }
      else { km = 265; baseLead = 3; parentHub = 'tema'; }
    } else if (n.id === 'kumasi_hub') {
      if (accraOn) { km = 250; baseLead = 2; parentHub = 'accra_hub'; }
      else { km = 278; baseLead = 3; parentHub = 'tema'; }
    } else if (n.id === 'tamale') {
      if (kumasiOn) { km = 385; baseLead = 3; parentHub = 'kumasi_hub'; }
      else { km = 645; baseLead = 5; parentHub = 'tema'; }
    }
    const leadDays = Math.max(1, Math.round(baseLead / fleet.speedFactor));
    return { ...n, km, leadDays, parentHub };
  });

  // Deterministic 30-day inventory simulation per demand node
  const state = {};
  for (const nc of nodeConfigs) {
    state[nc.id] = {
      inventory: Math.round(nc.dailyDemand * (coverDays + 2)),
      pipeline: [], // { arriveDay, qty }
      stockoutDays: 0,
      unmetUnits: 0,
      totalDemand: 0,
      trips: 0,
      freightCost: 0,
      co2Kg: 0,
      holdingCost: 0,
      spoilageUnits: 0,
    };
  }

  const dailyTimeline = [];
  const hubFixedDaily = (accraOn ? 1850 : 0) + (kumasiOn ? 1600 : 0) + 1400;

  for (let day = 1; day <= horizon; day++) {
    const isDisrupted = disruptionDay > 0 && day >= disruptionDay && day < disruptionDay + 3;
    const daySnapshot = { day, disrupted: isDisrupted, totalStock: 0, stockoutNodes: [], nodes: {} };

    for (const nc of nodeConfigs) {
      const st = state[nc.id];
      // Receive arriving shipments
      const arriving = st.pipeline.filter((p) => p.arriveDay <= day);
      st.pipeline = st.pipeline.filter((p) => p.arriveDay > day);
      for (const arr of arriving) {
        const spoiled = Math.round(arr.qty * (fleet.spoilageRiskPct / 100));
        st.spoilageUnits += spoiled;
        st.inventory += Math.max(0, arr.qty - spoiled);
      }

      // Deterministic seasonal + weekday demand wave
      const wave = 1 + Math.sin((day + nc.km * 0.05) * 0.65) * 0.14;
      const demand = Math.round(nc.dailyDemand * wave);
      st.totalDemand += demand;

      if (st.inventory >= demand) {
        st.inventory -= demand;
      } else {
        st.unmetUnits += demand - st.inventory;
        st.inventory = 0;
        st.stockoutDays += 1;
        daySnapshot.stockoutNodes.push(nc.id);
      }

      // Holding cost (GHS 0.45 per unit per day)
      st.holdingCost += st.inventory * 0.45;

      // Reorder policy check (Inventory Position <= Reorder Point)
      const onOrder = st.pipeline.reduce((s, p) => s + p.qty, 0);
      const rop = nc.dailyDemand * (nc.leadDays + coverDays * 0.65);
      if (st.inventory + onOrder <= rop) {
        const orderQty = Math.max(nc.dailyDemand * 3, Math.round(batch * (nc.dailyDemand / 250)));
        const trucksNeeded = Math.max(1, Math.ceil(orderQty / fleet.capacityUnits));
        const extraDelay = isDisrupted ? 2 : 0;
        st.pipeline.push({ arriveDay: day + nc.leadDays + extraDelay, qty: orderQty });
        st.trips += trucksNeeded;
        st.freightCost += trucksNeeded * nc.km * fleet.costPerKm * 1.4; // round-trip factor
        st.co2Kg += trucksNeeded * nc.km * fleet.co2PerKm * 1.3;
      }

      daySnapshot.totalStock += st.inventory;
      daySnapshot.nodes[nc.id] = {
        inventory: st.inventory,
        stockout: st.inventory === 0,
        inTransit: st.pipeline.reduce((s, p) => s + p.qty, 0),
      };
    }

    dailyTimeline.push(daySnapshot);
  }

  let totalDemand = 0;
  let totalUnmet = 0;
  let totalFreight = 0;
  let totalHolding = 0;
  let totalCo2 = 0;
  let totalStockoutDays = 0;
  let totalSpoilage = 0;

  const nodeSummaries = nodeConfigs.map((nc) => {
    const st = state[nc.id];
    totalDemand += st.totalDemand;
    totalUnmet += st.unmetUnits;
    totalFreight += st.freightCost;
    totalHolding += st.holdingCost;
    totalCo2 += st.co2Kg;
    totalStockoutDays += st.stockoutDays;
    totalSpoilage += st.spoilageUnits;
    const fillRatePct = st.totalDemand > 0 ? Number((((st.totalDemand - st.unmetUnits) / st.totalDemand) * 100).toFixed(1)) : 100;
    return {
      id: nc.id,
      name: nc.name,
      parentHub: nc.parentHub,
      km: nc.km,
      leadDays: nc.leadDays,
      fillRatePct,
      stockoutDays: st.stockoutDays,
      trips: st.trips,
      endingInventory: st.inventory,
      freightCost: Math.round(st.freightCost),
      co2Kg: Math.round(st.co2Kg),
    };
  });

  const fixedHubCost = hubFixedDaily * horizon;
  const stockoutPenalty = totalUnmet * 18;
  const totalNetworkCost = Math.round(totalFreight + totalHolding + fixedHubCost + stockoutPenalty);
  const serviceLevelPct = totalDemand > 0 ? Number((((totalDemand - totalUnmet) / totalDemand) * 100).toFixed(1)) : 100;
  const costPerUnitDelivered = Number((totalNetworkCost / Math.max(1, totalDemand - totalUnmet)).toFixed(2));

  return {
    fleet,
    activeHubs: { accra_hub: accraOn, kumasi_hub: kumasiOn },
    horizonDays: horizon,
    serviceLevelPct,
    totalNetworkCost,
    costPerUnitDelivered,
    totalFreight: Math.round(totalFreight),
    totalHolding: Math.round(totalHolding),
    fixedHubCost: Math.round(fixedHubCost),
    stockoutPenalty: Math.round(stockoutPenalty),
    totalCo2Kg: Math.round(totalCo2),
    totalStockoutDays,
    totalSpoilage,
    nodeSummaries,
    dailyTimeline,
  };
}

export function buildNetworkDesignerReportLines(sim, judgement = '') {
  return [
    'PSCM VISUAL SUPPLY CHAIN NETWORK DESIGNER — 30-DAY SIMULATION REPORT',
    `Fleet Mode: ${sim.fleet.label} | Active Hubs: ${sim.activeHubs.accra_hub ? 'Accra' : 'No Accra'} / ${sim.activeHubs.kumasi_hub ? 'Kumasi' : 'No Kumasi'}`,
    `Network Fill Rate (Service Level): ${sim.serviceLevelPct}% (${sim.totalStockoutDays} node-days of stockout)`,
    `Total 30-Day Network Cost: GHS ${sim.totalNetworkCost.toLocaleString()} (GHS ${sim.costPerUnitDelivered}/unit delivered)`,
    `Cost Breakdown: Freight GHS ${sim.totalFreight.toLocaleString()} | Hubs GHS ${sim.fixedHubCost.toLocaleString()} | Holding GHS ${sim.totalHolding.toLocaleString()} | Stockout Penalty GHS ${sim.stockoutPenalty.toLocaleString()}`,
    `Carbon Footprint: ${sim.totalCo2Kg.toLocaleString()} kg CO2e | Transit Spoilage: ${sim.totalSpoilage} units`,
    '',
    'NODE PERFORMANCE:',
    ...sim.nodeSummaries.map(
      (n) => `  - ${n.name}: ${n.fillRatePct}% fill rate | ${n.leadDays}d lead (${n.km} km) | ${n.stockoutDays} stockout days | ${n.trips} trips`,
    ),
    '',
    'MANAGERIAL NETWORK STRATEGY:',
    judgement || '(Not entered)',
  ];
}
