const path = require('path');
const fs = require('fs');
const PDFDocument = require('pdfkit');
const nodemailer = require('nodemailer');

const LOGO_PATH = path.join(__dirname, 'logo.png');

const DEFAULT_CALENDAR_URL =
  process.env.CALENDAR_LINK ||
  'https://api.leadconnectorhq.com/widget/booking/PzUH7nCMJVUjd8qqiLJ6';

const BRAND_PHONE = '(301) 872-1151';
const BRAND_EMAIL = 'brightpathlegacywealthllc@gmail.com';

const BENCHMARKS = [
  { cost: 110000, label: 'In-State 4-Year Public University ($110,000 total)' },
  { cost: 180000, label: 'Out-of-State 4-Year Public University ($180,000 total)' },
  { cost: 240000, label: 'Private 4-Year Non-Profit College ($240,000 total)' },
  { cost: 350000, label: 'Elite Private / Healthcare Pre-Med ($350,000 total)' }
];

const CONCERN_LABELS = {
  market_risk: 'Losing savings right before college (market volatility)',
  fafsa_penalty: 'Losing Financial Aid / FAFSA eligibility due to 529 & college plans',
  tuition_inflation: 'Tuition Inflation (Costs rising faster than savings)',
  restricted_use: 'Restricted Funds (10% penalty if child does not attend college)'
};

function resolveConcern(rawConcern) {
  if (!isUsable(rawConcern)) {
    return 'Market volatility wiping out savings right before college';
  }
  const str = String(rawConcern).trim();
  const slug = str.toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(CONCERN_LABELS, slug)) {
    return CONCERN_LABELS[slug];
  }
  if (/^[a-z0-9_]+$/.test(str) && str.includes('_')) {
    return str
      .split('_')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return str;
}

function isUsable(val) {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '' || /^\{\{.*\}\}$/.test(trimmed)) return false;
  }
  return true;
}

function normalizeKey(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildNormalizedMap(obj) {
  const map = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return map;
  for (const [k, v] of Object.entries(obj)) {
    if (isUsable(v)) {
      const nk = normalizeKey(k);
      if (nk && !(nk in map)) {
        map[nk] = v;
      }
    }
  }
  return map;
}

function findBenchmarkByCost(cost) {
  const num = Number(cost);
  if (!Number.isFinite(num) || num <= 0) return null;
  let best = null;
  let bestRatioDiff = Infinity;
  for (const b of BENCHMARKS) {
    const ratioDiff = Math.abs(num - b.cost) / b.cost;
    if (ratioDiff <= 0.05 && ratioDiff < bestRatioDiff) {
      best = b.label;
      bestRatioDiff = ratioDiff;
    }
  }
  return best;
}

function resolveBenchmark(rawBenchmark, benchmarkCost, targetCost, yearsToCollege) {
  if (isUsable(rawBenchmark)) {
    const str = String(rawBenchmark).trim();
    if (/^\$?\s*[\d,]+(?:\.\d+)?\s*$/.test(str)) {
      const byCost = findBenchmarkByCost(parseNum(str, 0));
      if (byCost) return byCost;
    } else {
      return str;
    }
  }
  if (benchmarkCost > 0) {
    const byCost = findBenchmarkByCost(benchmarkCost);
    if (byCost) return byCost;
  }
  if (targetCost > 0 && yearsToCollege > 0) {
    const inferredBase = targetCost / Math.pow(1.035, yearsToCollege);
    const byInferred = findBenchmarkByCost(inferredBase);
    if (byInferred) return byInferred;
  }
  return BENCHMARKS[0].label;
}

function parseNum(val, fallback = 0) {
  if (!isUsable(val)) return fallback;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  if (cleaned === '') return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function formatMoney(n) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  return '$' + num.toLocaleString('en-US');
}

function getScoreMeta(score) {
  if (score >= 85) {
    return {
      label: 'Excellent Readiness — College Savings Fully Shielded',
      color: '#10b981',
      zoneIndex: 3
    };
  }
  if (score >= 70) {
    return {
      label: 'On Track — Opportunity to Shield Against Market Risk',
      color: '#00b8d4',
      zoneIndex: 2
    };
  }
  if (score >= 50) {
    return {
      label: 'Action Needed — Projected Funding Shortfall Ahead',
      color: '#f59e0b',
      zoneIndex: 1
    };
  }
  return {
    label: 'Critical Gap — Immediate Strategy Adjustment Recommended',
    color: '#ef4444',
    zoneIndex: 0
  };
}

function extractLeadData(body = {}) {
  const safeBody = body && typeof body === 'object' ? body : {};
  const cd = safeBody.customData && typeof safeBody.customData === 'object' ? safeBody.customData : {};
  const contact = safeBody.contact && typeof safeBody.contact === 'object' ? safeBody.contact : {};
  const sources = [
    { raw: cd, norm: buildNormalizedMap(cd) },
    { raw: safeBody, norm: buildNormalizedMap(safeBody) },
    { raw: contact, norm: buildNormalizedMap(contact) }
  ];

  const pick = (...keys) => {
    for (const src of sources) {
      for (const k of keys) {
        if (Object.prototype.hasOwnProperty.call(src.raw, k) && isUsable(src.raw[k])) {
          return src.raw[k];
        }
      }
      for (const k of keys) {
        const nk = normalizeKey(k);
        if (nk && Object.prototype.hasOwnProperty.call(src.norm, nk)) {
          return src.norm[nk];
        }
      }
    }
    return '';
  };

  const firstName = String(pick('first_name', 'firstName', 'name', 'full_name', 'fullName') || 'Valued Parent')
    .trim()
    .split(/\s+/)[0];
  const lastName = String(pick('last_name', 'lastName') || '').trim();
  const explicitFullName = pick('full_name', 'fullName', 'name');
  const fullName = String(isUsable(explicitFullName) ? explicitFullName : `${firstName} ${lastName}`).trim();
  const email = String(pick('email', 'contact_email') || '').trim();

  const childAge = parseNum(pick('child_age', 'childAge', 'childs_age'), 5);
  const currentYear = new Date().getFullYear();
  const rawYears = pick('years_to_college', 'yearsToCollege', 'years_left');
  const rawStartYear = pick('college_start_year', 'collegeStartYear', 'start_year', 'startYear');
  const parsedYears = parseNum(rawYears, -1);
  const parsedStartYear = parseNum(rawStartYear, 0);

  let yearsToCollege;
  let startYear;
  if (isUsable(rawYears) && parsedYears >= 1) {
    yearsToCollege = Math.max(1, Math.round(parsedYears));
    startYear = isUsable(rawStartYear) && parsedStartYear > currentYear
      ? Math.round(parsedStartYear)
      : currentYear + yearsToCollege;
  } else if (isUsable(rawStartYear) && parsedStartYear > currentYear) {
    startYear = Math.round(parsedStartYear);
    yearsToCollege = Math.max(1, startYear - currentYear);
  } else {
    yearsToCollege = Math.max(1, 18 - childAge);
    startYear = currentYear + yearsToCollege;
  }

  const currentSavings = parseNum(pick('current_savings', 'currentSavings'), 15000);
  const monthlySavings = parseNum(pick('monthly_savings', 'monthlySavings', 'monthly_contribution', 'monthlyContribution'), 350);
  const benchmarkCost = parseNum(pick('benchmark_cost', 'benchmarkCost', 'base_cost', 'baseCost'), 0);

  let targetCost = parseNum(pick('target_cost', 'targetCost', 'estimated_4_year_cost'), -1);
  let projectedSavings = parseNum(pick('projected_savings', 'projectedSavings', 'est_savings'), -1);
  let fundingGap = parseNum(pick('funding_gap', 'fundingGap', 'savings_gap', 'savingsGap', 'gap'), -1);
  let score = parseNum(pick('funding_score', 'fundingScore', 'score', 'readiness_score'), -1);

  // Fallback calculation if GHL didn't pass pre-computed totals
  if (targetCost <= 0) {
    const baseCost = benchmarkCost > 0 ? benchmarkCost : 110000;
    targetCost = Math.round(baseCost * Math.pow(1.035, yearsToCollege));
  }
  if (projectedSavings < 0) {
    const fvCurrent = currentSavings * Math.pow(1 + 0.06, yearsToCollege);
    const r = 0.06 / 12;
    const n = yearsToCollege * 12;
    const fvMonthly = monthlySavings * ((Math.pow(1 + r, n) - 1) / r);
    projectedSavings = Math.round(fvCurrent + fvMonthly);
  }
  if (fundingGap < 0) {
    fundingGap = Math.max(0, targetCost - projectedSavings);
  }
  if (score < 0) {
    const fundedRatio = Math.min(1.2, projectedSavings / Math.max(1, targetCost));
    score = Math.max(
      20,
      Math.min(96, Math.round(fundedRatio * 75 + Math.min(20, (monthlySavings / 500) * 15) + Math.min(10, yearsToCollege)))
    );
  }

  const benchmark = resolveBenchmark(
    pick('college_benchmark', 'collegeBenchmark', 'school_type', 'schoolType', 'benchmark', 'target_school', 'targetSchool'),
    benchmarkCost,
    targetCost,
    yearsToCollege
  );
  const concern = resolveConcern(pick('biggest_concern', 'biggestConcern', 'concern'));
  const calendarUrl = String(pick('calendar_link', 'calendarLink', 'calendarUrl') || DEFAULT_CALENDAR_URL).trim();

  return {
    firstName,
    fullName,
    email,
    childAge,
    yearsToCollege,
    startYear,
    currentSavings,
    monthlySavings,
    targetCost,
    projectedSavings,
    fundingGap,
    score,
    benchmark,
    concern,
    calendarUrl,
    dateStr: new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  };
}

function generateReportPDF(lead) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margin: 0,
      info: {
        Title: 'Your College Funding Showdown Report',
        Author: 'BrightPath Legacy Wealth Corporation'
      }
    });

    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = 612;
    const H = 792;
    const M = 42;
    const CW = W - M * 2;
    const meta = getScoreMeta(lead.score);

    const drawFooter = (pageNum) => {
      doc
        .moveTo(M, H - 36)
        .lineTo(W - M, H - 36)
        .lineWidth(0.75)
        .strokeColor('#e1e7f0')
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#64748b')
        .text(
          `© ${new Date().getFullYear()} BrightPath Legacy Wealth Corporation  •  ${BRAND_PHONE}  •  ${BRAND_EMAIL}`,
          M,
          H - 28,
          { width: CW - 80, align: 'left' }
        );
      doc.text(`Page ${pageNum} of 3`, W - M - 80, H - 28, { width: 80, align: 'right' });
    };

    const drawSubHeader = () => {
      doc.rect(0, 0, W, 38).fill('#041426');
      doc.rect(0, 38, W, 2.5).fill('#d4a034');
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff').text('BRIGHT', M, 13, { continued: true });
      doc.fillColor('#00c6ea').text('PATH ', { continued: true });
      doc.fillColor('#d4a034').fontSize(9.5).text('LEGACY WEALTH');
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#cbd5e1')
        .text(`College Funding Showdown Report  •  ${lead.fullName}`, W - M - 260, 14, {
          width: 260,
          align: 'right'
        });
    };

    // ==================== PAGE 1 ====================
    doc.rect(0, 0, W, 142).fill('#041426');
    doc.rect(0, 142, W, 3).fill('#d4a034');

    // Centered Logo Emblem in Header
    if (fs.existsSync(LOGO_PATH)) {
      const logoW = 84;
      const logoH = 68;
      const logoX = W / 2 - logoW / 2;
      const logoY = 14;
      doc.save();
      doc.roundedRect(logoX, logoY, logoW, logoH, 10).clip();
      doc.image(LOGO_PATH, logoX, logoY, { width: logoW, height: logoH });
      doc.restore();
      doc.roundedRect(logoX, logoY, logoW, logoH, 10).lineWidth(1.2).strokeColor('#d4a034').stroke();
    }

    const titleX = W / 2 - 115;
    doc.font('Helvetica-Bold').fontSize(17).fillColor('#ffffff').text('BRIGHT', titleX, 92, { continued: true });
    doc.fillColor('#00c6ea').text('PATH  ', { continued: true });
    doc.fillColor('#d4a034').fontSize(12).text('LEGACY WEALTH');

    doc
      .font('Helvetica-Oblique')
      .fontSize(9.5)
      .fillColor('#cbd5e1')
      .text("Empowering Every Child's Financial Future from Birth and Beyond", 0, 116, {
        width: W,
        align: 'center'
      });

    // Title block
    doc.font('Helvetica-Bold').fontSize(19).fillColor('#062a4d').text('Your College Funding Showdown Report', M, 158);
    const prepLabel = 'Prepared for: ';
    const prepName = String(lead.fullName || 'Valued Family').replace(/\s+/g, ' ').trim();
    const prepDate = `  •  ${lead.dateStr}`;
    let prepX = M;
    doc.font('Helvetica').fontSize(9.5).fillColor('#475569');
    doc.text(prepLabel, prepX, 184, { lineBreak: false });
    prepX += doc.widthOfString(prepLabel);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#062a4d');
    doc.text(prepName, prepX, 184, { lineBreak: false });
    prepX += doc.widthOfString(prepName);
    doc.font('Helvetica').fontSize(9.5).fillColor('#475569');
    doc.text(prepDate, prepX, 184, { lineBreak: false });

    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#475569')
      .text(
        'Thank you for completing the College Funding Showdown analysis. Below is your personalized trajectory breakdown and 3-way showdown comparison.',
        M,
        202,
        { width: CW, lineGap: 2 }
      );

    // Trajectory Scorecard Dark Card
    const cardY = 238;
    const cardH = 224;
    doc.roundedRect(M, cardY, CW, cardH, 12).fillAndStroke('#062a4d', '#d4a034');

    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#f3c04a')
      .text('YOUR TRAJECTORY SCORECARD', M, cardY + 16, { width: CW, align: 'center', characterSpacing: 1.5 });

    doc
      .font('Helvetica-Bold')
      .fontSize(19)
      .fillColor('#ffffff')
      .text(`Readiness Score: `, M + 150, cardY + 35, { continued: true })
      .fillColor('#f3c04a')
      .text(`${lead.score} / 100`);

    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(meta.color)
      .text(meta.label, M + 20, cardY + 62, { width: CW - 40, align: 'center' });

    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#cbd5e1')
      .text(
        'Your current trajectory leaves you exposed to market drops and tuition inflation shortfalls.',
        M + 20,
        cardY + 79,
        { width: CW - 40, align: 'center' }
      );

    // 4-Segment Score Bar with Rounded Corners
    const barX = M + 24;
    const barW = CW - 48;
    const barY = cardY + 118;
    const barH = 26;
    const segs = [
      { w: barW * 0.49, color: '#dc2626', range: '0 - 49', name: 'Critical Gap' },
      { w: barW * 0.20, color: '#d97706', range: '50 - 69', name: 'Action Needed' },
      { w: barW * 0.15, color: '#0284c7', range: '70 - 84', name: 'On Track' },
      { w: barW * 0.16, color: '#10b981', range: '85 - 100', name: 'Fully Shielded' }
    ];

    doc.save();
    doc.roundedRect(barX, barY, barW, barH, 8).clip();
    let curX = barX;
    segs.forEach((s) => {
      doc.rect(curX, barY, s.w, barH).fill(s.color);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#ffffff').text(s.range, curX, barY + 4, {
        width: s.w,
        align: 'center'
      });
      doc.font('Helvetica').fontSize(6.8).fillColor('#ffffff').text(s.name, curX, barY + 14, {
        width: s.w,
        align: 'center'
      });
      curX += s.w;
    });
    doc.restore();

    // Dynamic Score Pointer Pill + Downward Triangle
    const clampedScore = Math.max(4, Math.min(96, lead.score));
    const ptrX = barX + (clampedScore / 100) * barW;
    const pillW = 68;
    const pillX = Math.max(barX, Math.min(barX + barW - pillW, ptrX - pillW / 2));
    doc.roundedRect(pillX, barY - 24, pillW, 17, 8).fill('#f3c04a');
    doc
      .moveTo(ptrX - 4, barY - 7)
      .lineTo(ptrX + 4, barY - 7)
      .lineTo(ptrX, barY - 2)
      .closePath()
      .fill('#f3c04a');
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor('#041426')
      .text(`My Score: ${lead.score}`, pillX, barY - 19, { width: pillW, align: 'center' });

    // 3 Stat Boxes
    const boxY = cardY + 156;
    const boxGap = 12;
    const boxW = (barW - boxGap * 2) / 3;
    const boxH = 50;
    const stats = [
      { label: 'TARGET COST', val: formatMoney(lead.targetCost), color: '#ffffff', bg: '#0a355f', border: '#1e4e7e' },
      { label: 'EST. SAVINGS', val: formatMoney(lead.projectedSavings), color: '#00c6ea', bg: '#0a355f', border: '#1e4e7e' },
      {
        label: 'FUNDING GAP',
        val: formatMoney(lead.fundingGap),
        color: lead.fundingGap === 0 ? '#10b981' : '#f87171',
        bg: lead.fundingGap === 0 ? '#064e3b' : '#450a0a',
        border: lead.fundingGap === 0 ? '#10b981' : '#ef4444'
      }
    ];

    stats.forEach((st, i) => {
      const bx = barX + i * (boxW + boxGap);
      doc.roundedRect(bx, boxY, boxW, boxH, 8).fillAndStroke(st.bg, st.border);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#cbd5e1').text(st.label, bx, boxY + 9, {
        width: boxW,
        align: 'center'
      });
      doc.font('Helvetica-Bold').fontSize(16).fillColor(st.color).text(st.val, bx, boxY + 23, {
        width: boxW,
        align: 'center'
      });
    });

    // Calculator Inputs Card with Gold Left Accent Bar
    const inpY = cardY + cardH + 16;
    const inpH = 120;
    doc.roundedRect(M, inpY, CW, inpH, 10).fillAndStroke('#f5f8fc', '#e1e7f0');
    doc.rect(M, inpY + 6, 3.5, inpH - 12).fill('#d4a034');
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#062a4d')
      .text('YOUR CALCULATOR INPUTS', M + 16, inpY + 12, { characterSpacing: 1 });

    const col2X = M + CW / 2 + 6;
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text("Child's Age: ", M + 16, inpY + 31, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(`${lead.childAge} years old`);

    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('College Start Year: ', col2X, inpY + 31, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(`${lead.startYear} (${lead.yearsToCollege} years away)`);

    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Current Savings: ', M + 16, inpY + 49, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(formatMoney(lead.currentSavings));

    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Monthly Contribution: ', col2X, inpY + 49, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(`${formatMoney(lead.monthlySavings)}/mo`);

    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('College Benchmark: ', M + 16, inpY + 67, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(lead.benchmark);

    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Biggest Concern: ', M + 16, inpY + 85, { continued: true });
    doc.font('Helvetica-Bold').fillColor('#062a4d').text(lead.concern);

    doc
      .font('Helvetica-Oblique')
      .fontSize(7.5)
      .fillColor('#64748b')
      .text(
        '*This is a hypothetical illustration based on an assumed 6.0% illustrative annual rate of return (compounded monthly) and 3.5% yearly college-cost inflation. It is not a guarantee of future performance. Actual values will vary.',
        M + 16,
        inpY + 100,
        { width: CW - 32 }
      );

    // Analysis Summary Box
    const sumY = inpY + inpH + 14;
    doc.roundedRect(M, sumY, CW, 76, 10).fillAndStroke('#fcf7ed', '#e8c97d');
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#062a4d')
      .text('Analysis Summary: ', M + 16, sumY + 13, { width: CW - 32, continued: true })
      .font('Helvetica')
      .fillColor('#334155')
      .text(
        `For your child starting college in ${lead.startYear}, projected 4-year tuition benchmark is ${formatMoney(
          lead.targetCost
        )}. At your planned savings rate, you are projected to accumulate ${formatMoney(
          lead.projectedSavings
        )}, leaving a projected funding gap of ${formatMoney(
          lead.fundingGap
        )}. Below is your complete side-by-side evaluation of how Traditional 529s and other savings plans, Trump Accounts, and the Flexible Life Insurance Option address this gap.`,
        { lineGap: 2.5 }
      );

    drawFooter(1);

    // ==================== PAGE 2 ====================
    doc.addPage({ size: 'LETTER', margin: 0 });
    drawSubHeader();

    doc.font('Helvetica-Bold').fontSize(17).fillColor('#062a4d').text('The 3-Way Showdown Evaluation', M, 58);
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#64748b')
      .text('Traditional 529 & Other Savings Plans vs. Trump Account vs. Flexible Life Insurance Option', M, 80);

    const tableY = 104;
    const cols = [104, 138, 134, 152];
    const headers = [
      'Decision Criteria',
      '1. Traditional 529 & Other Plans',
      '2. Trump Account',
      '3. Flexible Life Insurance Option'
    ];

    // Header Row
    let tx = M;
    headers.forEach((h, idx) => {
      doc.rect(tx, tableY, cols[idx], 26).fill(idx === 3 ? '#041426' : '#062a4d');
      if (idx === 3) {
        doc.rect(tx, tableY, cols[idx], 3).fill('#00c6ea');
      }
      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor(idx === 3 ? '#5fe5fc' : '#ffffff')
        .text(h, tx + 6, tableY + 8, { width: cols[idx] - 12 });
      tx += cols[idx];
    });

    const rows = [
      [
        'Contribution Limits',
        'High state maximums ($300k-$500k aggregate), subject to federal gift tax limits.',
        'Strict government annual statutory cap ($5,000/yr). Strict eligibility rules.',
        'Flexible funding structured to parent\'s cash flow & capacity.'
      ],
      [
        'Tax-Deferred Growth & Distributions',
        'Tax-free only for IRS-qualified education expenses.',
        'Tax-advantaged for authorized educational/training uses only.',
        'Tax-free cash-value growth & tax-free distributions via policy loans.'
      ],
      [
        'FAFSA Financial Aid Impact',
        'Counted as parental asset (assessed up to 5.64%/yr against student aid).',
        'Expected to be counted as student/parent asset, potentially reducing aid.',
        '100% EXEMPT from FAFSA formula. Does not reduce financial aid.'
      ],
      [
        'Market Downside Protection',
        'No downside protection. Market crashes right before college can severely cut savings.',
        'Exposed to underlying federal investment portfolio risks.',
        'Zero Downside Risk. Guaranteed annual floor protects all principal & gains.'
      ],
      [
        'Withdrawal Restrictions',
        'Strict. 10% federal penalty + income tax on earnings if used for non-college purposes.',
        'Rigid rules on qualifying expenses and approved institutions.',
        'Unrestricted. Use for college, first home, business launch, emergencies, and Life Events.'
      ],
      [
        'Non-College Flexibility',
        'Rigid. Can roll up to $35k to Roth IRA (after 15 yrs) or change beneficiary to family.',
        'Locked into statutory career/education program rules.',
        'Full Ownership. Parent owns and has control at all times. Lifetime financial asset.'
      ],
      [
        'Family Protection & Death Benefit',
        'None. Account balance only. If parent passes, funding ceases.',
        'None. No life insurance protection component.',
        'Self-Completing. Substantial tax-free death benefit ensures college is funded.'
      ],
      [
        'Creditor & Asset Protection',
        'Varies widely by state statute; limited federal bankruptcy protection.',
        'Subject to statutory federal limits.',
        'High statutory protection in most states for life insurance cash value.'
      ],
      [
        'Tax-Free Policy Loans & Liquidity',
        'Not permitted. Cannot borrow against a 529 account.',
        'Not permitted. Funds locked until distribution eligibility.',
        'Access cash value anytime via policy loans without IRS qualification triggers.'
      ],
      [
        'Generational Wealth Transfer',
        'Limited to changing account beneficiary across generations.',
        'Strict beneficiary distribution rules upon maturity.',
        'Transfers wealth income-tax-free to heirs via death benefit.'
      ]
    ];

    let ry = tableY + 26;
    const rowH = 59;
    rows.forEach((r, rIdx) => {
      const bg = rIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
      let cx = M;
      r.forEach((cell, cIdx) => {
        doc.rect(cx, ry, cols[cIdx], rowH).fill(cIdx === 3 ? '#eef9fc' : bg);
        doc
          .moveTo(cx, ry + rowH)
          .lineTo(cx + cols[cIdx], ry + rowH)
          .lineWidth(0.5)
          .strokeColor('#e2e8f0')
          .stroke();

        if (cIdx === 3) {
          // Crisp cyan vector checkmark matching original
          doc
            .save()
            .moveTo(cx + 6, ry + 11)
            .lineTo(cx + 8.5, ry + 13.5)
            .lineTo(cx + 13, ry + 8)
            .lineWidth(1.5)
            .strokeColor('#029bbb')
            .stroke()
            .restore();
          doc
            .font('Helvetica-Bold')
            .fontSize(7.8)
            .fillColor('#062a4d')
            .text(cell, cx + 17, ry + 7, {
              width: cols[cIdx] - 22,
              lineGap: 1.5
            });
        } else {
          doc
            .font(cIdx === 0 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(7.8)
            .fillColor(cIdx === 0 ? '#062a4d' : '#475569')
            .text(cell, cx + 6, ry + 7, {
              width: cols[cIdx] - 12,
              lineGap: 1.5
            });
        }
        cx += cols[cIdx];
      });
      ry += rowH;
    });

    drawFooter(2);

    // ==================== PAGE 3 ====================
    doc.addPage({ size: 'LETTER', margin: 0 });
    drawSubHeader();

    // Curiosity Insight
    const ciY = 64;
    doc.roundedRect(M, ciY, CW, 62, 8).fill('#edf9fc');
    doc.rect(M, ciY, 4, 62).fill('#029bbb');
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#062a4d')
      .text('Curiosity Insight: ', M + 16, ciY + 14, { width: CW - 32, continued: true })
      .font('Helvetica')
      .fillColor('#1e293b')
      .text(
        'Did you know cash-value life insurance is completely exempt from the FAFSA financial aid formula, while 529s and other college saving plans, including Trump Accounts, are counted as parental assets (assessed up to 5.64%/yr against student aid)?',
        { lineGap: 2 }
      );

    // Specialist CTA Card
    const ctaY = 148;
    const ctaH = 148;
    doc.roundedRect(M, ctaY, CW, ctaH, 12).fillAndStroke('#062a4d', '#d4a034');
    doc
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor('#ffffff')
      .text('Review Your Score with a Licensed Specialist', M + 20, ctaY + 22, { width: CW - 40, align: 'center' });
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#cbd5e1')
      .text(
        'Discover how to eliminate your projected funding shortfall while safeguarding your financial aid eligibility and shielding your assets from stock market losses.',
        M + 40,
        ctaY + 48,
        { width: CW - 80, align: 'center', lineGap: 2 }
      );

    // Gold CTA Button (clickable link in PDF!)
    const btnW = 228;
    const btnH = 34;
    const btnX = W / 2 - btnW / 2;
    const btnY = ctaY + 86;
    doc.roundedRect(btnX, btnY, btnW, btnH, 17).fill('#d4a034');
    doc.link(btnX, btnY, btnW, btnH, lead.calendarUrl);
    const btnLabel = 'Schedule My Strategy Review';
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#041426');
    const textW = doc.widthOfString(btnLabel);
    const arrowGap = 8;
    const arrowLen = 10;
    const contentW = textW + arrowGap + arrowLen;
    const textX = btnX + (btnW - contentW) / 2;
    const textY = btnY + 11;
    doc.text(btnLabel, textX, textY, { lineBreak: false });
    // Crisp vector right arrow (WinAnsi Helvetica lacks Unicode arrow glyph)
    const ax = textX + textW + arrowGap;
    const ay = btnY + btnH / 2;
    doc
      .save()
      .moveTo(ax, ay)
      .lineTo(ax + arrowLen, ay)
      .moveTo(ax + arrowLen - 3.5, ay - 3.5)
      .lineTo(ax + arrowLen, ay)
      .lineTo(ax + arrowLen - 3.5, ay + 3.5)
      .lineWidth(1.6)
      .lineCap('round')
      .lineJoin('round')
      .strokeColor('#041426')
      .stroke()
      .restore();

    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#94a3b8')
      .text('100% Free Consultation  •  Zero Obligation  •  Licensed Professionals', M, ctaY + 128, {
        width: CW,
        align: 'center'
      });

    // Direct contact line
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#334155')
      .text('Have questions or need immediate guidance? Call us directly at ', M, 316, { continued: true })
      .font('Helvetica-Bold')
      .fillColor('#062a4d')
      .text(BRAND_PHONE, { continued: true })
      .font('Helvetica')
      .fillColor('#334155')
      .text(' or email ')
      .font('Helvetica-Bold')
      .fillColor('#062a4d')
      .text(BRAND_EMAIL + '.');

    // Divider line above Disclosures
    doc
      .moveTo(M, 348)
      .lineTo(W - M, 348)
      .lineWidth(0.75)
      .strokeColor('#e2e8f0')
      .stroke();

    // Disclosures
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor('#062a4d')
      .text('REQUIRED COMPLIANCE & ILLUSTRATIVE DISCLOSURES', M, 362, { characterSpacing: 0.8 });

    const discY = 380;
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor('#334155')
      .text('Hypothetical Illustration Notice: ', M, discY, { width: CW, continued: true })
      .font('Helvetica')
      .fillColor('#475569')
      .text(
        "This comparison and calculator tool provide hypothetical illustrations based on an assumed 6.0% illustrative annual rate of return. It is not a guarantee of future performance. Actual policy values and growth will vary based on premiums paid, policy charges, cost of insurance, and actual (non-guaranteed) performance. See your carrier's official policy illustration for guaranteed and non-guaranteed values.",
        { lineGap: 2 }
      );

    doc.moveDown(0.7);
    doc
      .font('Helvetica-Bold')
      .fillColor('#334155')
      .text('Non-Guaranteed Features & Advice Limitation: ', { width: CW, continued: true })
      .font('Helvetica')
      .fillColor('#475569')
      .text(
        'BrightPath Legacy Wealth Corporation professionals hold insurance licenses. This campaign and report are governed by state insurance advertising rules (following NAIC Life Insurance Illustrations and Advertisements Regulations) and evaluate general structural features — flexibility, access, control, and tax treatment — rather than investment performance. This material does not constitute securities, investment, tax, or legal advice.',
        { lineGap: 2 }
      );

    doc.moveDown(0.7);
    doc
      .font('Helvetica-Bold')
      .fillColor('#334155')
      .text('Tax Law & State Specificity: ', { width: CW, continued: true })
      .font('Helvetica')
      .fillColor('#475569')
      .text(
        'Federal and state tax laws, Trump Account statutory frameworks, 529 plan rules, and FAFSA guidelines are subject to legislative change. Tax-free distributions from life insurance assume the policy remains in force and is not a Modified Endowment Contract (MEC). Consult your qualified tax professional and licensed advisor for personalized guidance.',
        { lineGap: 2 }
      );

    doc.moveDown(0.7);
    doc
      .font('Helvetica')
      .fillColor('#475569')
      .text(
        'This material is for informational and educational purposes only and does not constitute tax, investment, or legal advice. BrightPath Legacy Wealth Corporation professionals hold state insurance licenses.',
        { width: CW, lineGap: 2 }
      );

    drawFooter(3);
    doc.end();
  });
}

function buildEmailHtml(lead) {
  const meta = getScoreMeta(lead.score);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Your College Funding Showdown Report is Ready</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#eef2f7;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 8px 28px rgba(4,20,38,0.12);">
          <!-- Header -->
          <tr>
            <td align="center" style="background-color:#041426;padding:28px 24px;border-bottom:3px solid #d4a034;">
              <div style="font-size:22px;font-weight:900;letter-spacing:1.2px;margin-bottom:6px;">
                <span style="color:#ffffff;">BRIGHT</span><span style="color:#00c6ea;">PATH</span>
                <span style="color:#d4a034;font-size:15px;margin-left:6px;">LEGACY WEALTH</span>
              </div>
              <div style="font-size:12px;color:#cbd5e1;font-style:italic;">
                Empowering Every Child&rsquo;s Financial Future from Birth and Beyond
              </div>
            </td>
          </tr>

          <!-- Intro -->
          <tr>
            <td style="padding:30px 28px 16px;">
              <h1 style="margin:0 0 14px;font-size:22px;color:#062a4d;line-height:1.3;">
                Your College Funding Showdown Report is Ready
              </h1>
              <p style="margin:0 0 14px;font-size:15px;color:#334155;line-height:1.65;">
                Hi <strong>${lead.firstName}</strong>, this is Kimberly. I&rsquo;ve completed your requested report and am sending it over for your review. Take a look when you have a moment. I&rsquo;ll check back with you to see if you have any questions. Thank you!
              </p>
              <p style="margin:0 0 18px;font-size:14.5px;color:#475569;line-height:1.6;">
                Your complete personalized report is attached to this email as a PDF. Here is a quick look at your results:
              </p>

              <!-- Scorecard -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#062a4d;border:2px solid #d4a034;border-radius:12px;margin-bottom:20px;">
                <tr>
                  <td align="center" style="padding:22px 18px;">
                    <div style="font-size:11px;font-weight:800;letter-spacing:1.5px;color:#f3c04a;text-transform:uppercase;margin-bottom:8px;">
                      YOUR TRAJECTORY SCORECARD
                    </div>
                    <div style="font-size:22px;font-weight:900;color:#ffffff;margin-bottom:6px;">
                      Readiness Score: <span style="color:#f3c04a;">${lead.score} / 100</span>
                    </div>
                    <div style="font-size:13px;font-weight:700;color:${meta.color};margin-bottom:18px;">
                      ${meta.label}
                    </div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="6">
                      <tr>
                        <td width="33%" align="center" style="background:#0a355f;border-radius:8px;padding:12px 6px;">
                          <div style="font-size:10px;color:#cbd5e1;font-weight:700;letter-spacing:0.5px;">TARGET COST</div>
                          <div style="font-size:18px;color:#ffffff;font-weight:900;margin-top:4px;">${formatMoney(lead.targetCost)}</div>
                        </td>
                        <td width="33%" align="center" style="background:#0a355f;border-radius:8px;padding:12px 6px;">
                          <div style="font-size:10px;color:#cbd5e1;font-weight:700;letter-spacing:0.5px;">EST. SAVINGS</div>
                          <div style="font-size:18px;color:#00c6ea;font-weight:900;margin-top:4px;">${formatMoney(lead.projectedSavings)}</div>
                        </td>
                        <td width="33%" align="center" style="background:${lead.fundingGap === 0 ? '#064e3b' : '#450a0a'};border-radius:8px;padding:12px 6px;">
                          <div style="font-size:10px;color:#cbd5e1;font-weight:700;letter-spacing:0.5px;">FUNDING GAP</div>
                          <div style="font-size:18px;color:${lead.fundingGap === 0 ? '#10b981' : '#f87171'};font-weight:900;margin-top:4px;">${formatMoney(lead.fundingGap)}</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 20px;font-size:14.5px;color:#334155;line-height:1.6;">
                Open the attached PDF for your full trajectory breakdown and the complete 3-way showdown comparison of Traditional 529s, Trump Accounts, and the Flexible Life Insurance Option.
              </p>

              <!-- CTA Card -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#062a4d;border:2px solid #d4a034;border-radius:12px;margin-bottom:22px;">
                <tr>
                  <td align="center" style="padding:24px 20px;">
                    <div style="font-size:18px;font-weight:800;color:#ffffff;margin-bottom:8px;">
                      Review Your Score with a Licensed Specialist
                    </div>
                    <div style="font-size:13.5px;color:#cbd5e1;line-height:1.5;margin-bottom:18px;">
                      Discover how to eliminate your projected funding shortfall while safeguarding your financial aid eligibility and shielding your assets from stock market losses.
                    </div>
                    <a href="${lead.calendarUrl}" style="display:inline-block;background-color:#f3c04a;color:#041426;font-size:14px;font-weight:800;text-decoration:none;padding:12px 26px;border-radius:50px;">
                      Schedule My Strategy Review &rarr;
                    </a>
                    <div style="font-size:11px;color:#94a3b8;margin-top:12px;">
                      100% Free Consultation &bull; Zero Obligation &bull; Licensed Professionals
                    </div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 14px;font-size:14px;color:#334155;line-height:1.6;">
                Have questions or need immediate guidance? Call us directly at <a href="tel:3018721151" style="color:#062a4d;font-weight:700;text-decoration:none;">${BRAND_PHONE}</a> or reply directly to this email.
              </p>
              <p style="margin:0;font-size:14px;color:#334155;line-height:1.6;">
                Warm regards,<br />
                <strong style="color:#062a4d;">Kimberly Dawkins</strong><br />
                <span style="color:#475569;font-size:13px;">BrightPath Legacy Wealth Corporation</span>
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td align="center" style="background-color:#041426;padding:20px 24px;font-size:11px;color:#94a3b8;line-height:1.55;">
              <p style="margin:0 0 8px;">
                *This is a hypothetical illustration based on an assumed 6.0% illustrative annual rate of return. It is not a guarantee of future performance. Actual values will vary.
              </p>
              <p style="margin:0 0 10px;">
                This material is for informational and educational purposes only and does not constitute tax, investment, or legal advice. BrightPath Legacy Wealth Corporation professionals hold state insurance licenses.
              </p>
              <p style="margin:0;color:#cbd5e1;">
                &copy; ${new Date().getFullYear()} BrightPath Legacy Wealth Corporation &bull;
                <a href="tel:3018721151" style="color:#00c6ea;text-decoration:none;">${BRAND_PHONE}</a> &bull;
                <a href="mailto:${BRAND_EMAIL}" style="color:#00c6ea;text-decoration:none;">${BRAND_EMAIL}</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

module.exports = async function handler(req, res) {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Optional browser preview: GET /api/send-report?preview=pdf
  if (req.method === 'GET' && req.query && req.query.preview === 'pdf') {
    const sampleLead = extractLeadData({
      first_name: 'Khalid',
      last_name: 'Mehmood',
      email: 'preview@example.com',
      child_age: 5,
      current_savings: 15000,
      monthly_savings: 875
    });
    const pdfBuffer = await generateReportPDF(sampleLead);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="BrightPath-College-Funding-Showdown-Report.pdf"');
    return res.status(200).send(pdfBuffer);
  }

  if (req.method !== 'POST') {
    return res.status(200).json({ ok: true, service: 'BrightPath Report API', status: 'ready' });
  }

  try {
    const lead = extractLeadData(req.body || {});
    if (!lead.email) {
      return res.status(400).json({ ok: false, error: 'Missing recipient email address' });
    }

    const gmailUser = process.env.GMAIL_USER;
    const gmailPass = process.env.GMAIL_APP_PASSWORD;

    if (!gmailUser || !gmailPass) {
      return res.status(500).json({
        ok: false,
        error: 'GMAIL_USER or GMAIL_APP_PASSWORD environment variables are not configured in Vercel.'
      });
    }

    const pdfBuffer = await generateReportPDF(lead);
    const htmlBody = buildEmailHtml(lead);

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: gmailUser,
        pass: gmailPass
      }
    });

    const info = await transporter.sendMail({
      from: `"Kimberly Dawkins | BrightPath Legacy Wealth" <${gmailUser}>`,
      to: lead.email,
      replyTo: gmailUser,
      subject: 'Your College Funding Showdown Report is Ready',
      html: htmlBody,
      attachments: [
        {
          filename: 'BrightPath-College-Funding-Showdown-Report.pdf',
          content: pdfBuffer,
          contentType: 'application/pdf'
        }
      ]
    });

    return res.status(200).json({
      ok: true,
      to: lead.email,
      score: lead.score,
      targetCost: lead.targetCost,
      projectedSavings: lead.projectedSavings,
      fundingGap: lead.fundingGap,
      messageId: info.messageId
    });
  } catch (err) {
    console.error('send-report error:', err);
    return res.status(500).json({
      ok: false,
      error: err.message || 'Failed to generate or send report'
    });
  }
};

module.exports._extractLeadData = extractLeadData;
module.exports._generateReportPDF = generateReportPDF;
