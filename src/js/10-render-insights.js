function applyThemeSurface(theme) {
  const dark = theme === 'dark';
  const nextVal = dark ? 'dark' : 'light';
  if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  byId('meta-theme-color')?.setAttribute('content', dark ? '#131514' : '#F6F5F1');
  byId('meta-apple-bar')?.setAttribute('content', dark ? 'black' : 'default');
  if (lsGet(THEME_HINT_KEY) !== nextVal) lsSet(THEME_HINT_KEY, nextVal);
}

function setWorkspaceView(nextView) {
  const v = nextView === 'insights' ? 'insights' : 'focus';
  viewUi.activeView = v;
  const isIns = v === 'insights';
  if (isIns && viewUi.focusMode) viewUi.focusMode = false;
  byId('main-view-focus').hidden = isIns;
  byId('main-view-insights').hidden = !isIns;
  setActiveTab('nav-tab-focus', !isIns);
  setActiveTab('nav-tab-insights', isIns);
  renderFocusMode();
  if (isIns) renderInsightsView();
  renderClockTick();
}

function formatHeatDaySummary(d) {
  const napText = d.napFree === null ? 'No log' : (d.napFree ? 'Nap-Free' : 'Nap Logged');
  const recText = d.recoveryWins > 0 ? ` · ${d.recoveryWins} recovery` : '';
  const rateText = d.avgRating !== null ? ` · Focus ${d.avgRating}/5` : '';
  const floorText = d.floorMet ? 'Floor met' : (d.blocks > 0 ? 'In progress' : 'No blocks');
  return `${formatDateNice(d.key, true)} · ${d.blocks}/${d.floor} blocks (${formatDurationCompact(d.minutes)}) · ${floorText} · ${napText}${recText}${rateText}`;
}

function formatBaselineDaySummary(d) {
  const st = d.floorMet ? 'Floor met' : (d.blocks > 0 ? 'Below floor' : 'No blocks');
  return `${formatDateNice(d.key, true)} · ${formatDurationCompact(d.minutes)} · ${d.blocks}/${d.floor} blocks (${st})`;
}

const formatHourBucketReadout = (b) => `${b.span} · ${b.focus} focus, ${b.recovery} recovery (${formatDurationCompact(b.minutes)})${b.avgRating !== null ? ` · avg ${b.avgRating}/5` : ''}`;
const formatWeekdayReadout = (w) => `${w.name} · avg ${formatDurationCompact(w.avgMinutes)} (${w.avgBlocks} blk/d) · floor ${w.configuredFloor} · ${w.days}d logged`;

let lastHeatmapMap = new Map();
let lastBaselineMap = new Map();
let lastHourMap = new Map();
let lastWeekdayMap = new Map();
let lastRecentReviews = [];
let defaultBaselineReadout = '';
let defaultRhythmReadout = '';

function renderDayInspector(selectedKey) {
  const isRef = viewUi.inspTab === 'reflections';
  setActiveTab('ins-insp-tab-day', !isRef, 'aria-pressed');
  setActiveTab('ins-insp-tab-ref', isRef, 'aria-pressed');

  const body = byId('ins-inspector-body');
  const titleEl = byId('ins-inspector-title');

  if (isRef) {
    titleEl.textContent = `Recent Reflections (${lastRecentReviews.length})`;
    if (lastRecentReviews.length === 0) {
      body.replaceChildren(
        el('div', { className: 'ins-empty' }, 'No 1-line Day Reviews written yet. Add one at the bottom of Today\'s Session Log in Focus.')
      );
      return;
    }
    body.replaceChildren(...lastRecentReviews.map((r) =>
      el('button', {
        type: 'button',
        className: 'ref-row col',
        dataset: { inspJumpKey: r.key },
        title: `Inspect ${formatDateNice(r.key, true)}`
      },
        el('div', { className: 'between' },
          el('span', { className: 'mono txt-xs fw-600' }, formatDateNice(r.key, true)),
          el('span', { className: 'mono txt-xs ' + (r.floorMet ? 'txt-sage fw-600' : 'muted') },
            `${r.blocks}/${r.floor}b · ${formatDurationCompact(r.minutes)}${r.avgRating !== null ? ` · ${r.avgRating}/5` : ''}`)
        ),
        el('span', { className: 'ref-text' }, r.review)
      )
    ));
    return;
  }

  const key = (selectedKey && (lastHeatmapMap.has(selectedKey) || Boolean(state.days[selectedKey]))) ? selectedKey : activeDateKey;
  const rec = state.days[key] || null;
  const fallbackFloor = getDayFloor(state, key, rec);
  const fallbackBlocks = rec ? (rec.blocks || 0) : 0;
  const sessions = Array.isArray(rec?.sessions) ? rec.sessions : [];
  const d = lastHeatmapMap.get(key) || {
    key, blocks: fallbackBlocks, floor: fallbackFloor, minutes: rec ? (rec.focusMinutes || 0) : 0,
    floorMet: Boolean(rec && fallbackFloor > 0 && fallbackBlocks >= fallbackFloor),
    napFree: rec ? rec.napFree !== false : null,
    recoveryWins: rec ? (rec.recoveryWins || 0) : 0,
    avgRating: avgSessionRating(sessions),
    review: rec ? (rec.review || '') : ''
  };
  titleEl.textContent = formatDateNice(d.key, true);
  const napBadge = d.napFree === null ? null : el('span', { className: 'tag-pill' + (d.napFree ? ' tag-domain' : '') }, d.napFree ? 'Nap-Free' : 'Nap Taken');

  const metaRow = el('div', { className: 'row-wrap gap-xs insp-head-meta' },
    el('span', { className: 'count-pill' + (d.floorMet ? ' count-pill-sage' : '') }, `${d.blocks}/${d.floor} floor`),
    el('span', { className: 'mono fw-600' }, formatDurationCompact(d.minutes)),
    d.avgRating !== null && el('span', { className: 'tag-pill tag-domain' }, `Focus ${d.avgRating}/5`),
    napBadge
  );

  const parts = [metaRow];
  if (d.review) {
    parts.push(el('p', { className: 'insp-review' }, `“${d.review}”`));
  }
  if (sessions.length === 0) {
    parts.push(el('div', { className: 'ins-empty' }, 'No focus sessions recorded on this day.'));
  } else {
    parts.push(el('div', { className: 'insp-sess-list col' }, ...sessions.map((s) => {
      const labels = resolveSessionLabels(s);
      const dName = labels.domainName;
      const gName = labels.goalName;
      const isTrack = labels.liveGoal?.kind === 'track';
      const title = s.intent || dName;
      return el('div', { className: 'insp-sess-row between' },
        el('div', { className: 'min-w-0 flex-1' },
          el('div', { className: 'log-task', title }, title),
          el('div', { className: 'row-wrap gap-xs txt-xs muted' },
            s.time && el('span', { className: 'mono' }, s.time),
            s.time && el('span', null, '·'),
            el('span', { className: (isTrack ? 'txt-track' : 'txt-sage') + ' fw-600' }, gName),
            s.intent && el('span', null, `· ${dName}`),
            s.isManual && el('span', { className: 'tag-pill tag-manual' }, 'Manual'),
            s.isRecovery && el('span', { className: 'tag-pill tag-recovery' }, 'Recovery')
          )
        ),
        el('div', { className: 'row gap-xs' },
          isValidRating(s.rating) && el('span', { className: 'tag-pill tag-domain' }, `${s.rating}/5`),
          el('span', { className: 'mono fw-600' }, `${s.minutes}m`)
        )
      );
    })));
  }
  body.replaceChildren(...parts);
}

function updateHeatmapSelection(key) {
  const d = lastHeatmapMap.get(key);
  if (!d) return;
  byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  const wrap = byId('ins-heatmap-wrap');
  wrap.querySelectorAll('.heat-selected').forEach((n) => {
    n.classList.remove('heat-selected');
    n.setAttribute('aria-pressed', 'false');
  });
  const cells = Array.from(wrap.querySelectorAll('[data-heat-key]'));
  const selIdx = cells.findIndex((n) => n.dataset.heatKey === key);
  if (selIdx >= 0) {
    const selCell = cells[selIdx];
    selCell.classList.add('heat-selected');
    selCell.setAttribute('aria-pressed', 'true');
    setRovingFocus(cells, selIdx, false);
  }
  renderDayInspector(key);
}

function renderHeatmapSvg(data) {
  const wrap = byId('ins-heatmap-wrap');
  const readout = byId('ins-heat-readout');
  const days = data.heatmapDays;
  const prevScroll = wrap.scrollLeft;
  const hadSvg = wrap.childElementCount > 0;
  lastHeatmapMap = new Map(days.map((d) => [d.key, d]));
  lastRecentReviews = data.recentReviews;
  if (viewUi.selectedHeatKey && !lastHeatmapMap.has(viewUi.selectedHeatKey)) {
    viewUi.selectedHeatKey = null;
  }

  const cell = 14;
  const gap = 3;
  const step = cell + gap;
  const padL = 32;
  const padT = 18;

  const firstDow = days[0].dow;
  const totalSlots = firstDow + days.length;
  const cols = Math.ceil(totalSlots / 7);
  const width = padL + cols * step + 18;
  const height = padT + 7 * step + 4;

  const svg = svgEl('svg', {
    class: 'ins-heatmap-svg',
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `${data.heatSpan}-day consistency heatmap, ${data.heatFloorsMet} of ${data.heatSpan} daily floors met`
  });

  for (const [rowIdx, lbl] of [[0, 'Mon'], [2, 'Wed'], [4, 'Fri']]) {
    svg.append(svgEl('text', {
      x: 0,
      y: padT + rowIdx * step + 11,
      class: 'svg-lbl-heat'
    }, lbl));
  }

  const focusHeatKey = (viewUi.selectedHeatKey && lastHeatmapMap.has(viewUi.selectedHeatKey))
    ? viewUi.selectedHeatKey
    : days[days.length - 1].key;

  // Month labels: only mark a month as labeled once rendered (prevents dropping adjacent months like Oct)
  let lastLabeledMonth = '';
  let lastLabelCol = -3;
  days.forEach((d, idx) => {
    const slot = firstDow + idx;
    const col = Math.floor(slot / 7);
    const row = slot % 7;
    const minColGap = d.monthShort.length > 3 ? 3 : 2;
    if (d.monthShort !== lastLabeledMonth && (col - lastLabelCol) >= minColGap) {
      svg.append(svgEl('text', { x: padL + col * step, y: 12, class: 'svg-lbl-heat' }, d.monthShort));
      lastLabeledMonth = d.monthShort;
      lastLabelCol = col;
    }

    const isSelected = viewUi.selectedHeatKey === d.key;
    const summary = formatHeatDaySummary(d);
    const cls = `heat-cell heat-l${d.level}${d.isToday ? ' heat-today' : ''}${isSelected ? ' heat-selected' : ''}`;
    const rect = svgEl('rect', {
      x: padL + col * step,
      y: padT + row * step,
      width: cell,
      height: cell,
      rx: 2.5,
      ry: 2.5,
      role: 'button',
      tabindex: d.key === focusHeatKey ? '0' : '-1',
      'aria-label': summary,
      'aria-pressed': String(isSelected),
      class: cls,
      'data-heat-key': d.key
    }, svgEl('title', null, summary));
    svg.append(rect);
  });

  wrap.replaceChildren(svg);
  wrap.scrollLeft = hadSvg ? prevScroll : wrap.scrollWidth;
  const picked = (viewUi.selectedHeatKey && lastHeatmapMap.get(viewUi.selectedHeatKey)) || days[days.length - 1];
  readout.textContent = formatHeatDaySummary(picked);
  renderDayInspector(picked.key);
}

function renderKpiVisuals(data) {
  // 1. Focused Time: 7-day mini bar sparkline
  const sparkDays = data.last14Days.slice(-7);
  const maxSpark = Math.max(1, ...sparkDays.map((d) => d.minutes));
  const sparkSvg = svgEl('svg', { class: 'kpi-spark', viewBox: '0 0 54 18', 'aria-hidden': 'true' });
  sparkDays.forEach((d, i) => {
    const h = d.minutes > 0 ? Math.max(3, Math.round((d.minutes / maxSpark) * 16)) : 2;
    sparkSvg.append(svgEl('rect', {
      x: i * 8, y: 18 - h, width: 5, height: h, rx: 1.5,
      class: d.floorMet ? 'svg-bar-focus' : (d.minutes > 0 ? 'svg-bar-partial' : 'heat-l0')
    }));
  });
  byId('ins-kpi-spark').replaceChildren(sparkSvg);

  // 2. Completed Blocks: avg block depth badge + source mix subtext
  const depthEl = byId('ins-stat-depth');
  depthEl.hidden = data.totalBlocks === 0;
  if (data.totalBlocks > 0) depthEl.textContent = `${data.avgBlockMin}m avg`;

  // 3. Daily Floor Hit Rate: crisp 24x24 mini ring
  const pct = data.floorHitPct ?? 0;
  const r = 9;
  const circ = 2 * Math.PI * r;
  const dash = ((pct / 100) * circ).toFixed(2);
  const ringSvg = svgEl('svg', { class: 'kpi-ring', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svgEl('circle', { cx: 12, cy: 12, r, class: 'kpi-ring-bg' }),
    pct > 0 && svgEl('circle', {
      cx: 12, cy: 12, r, class: 'kpi-ring-arc',
      transform: 'rotate(-90 12 12)',
      'stroke-dasharray': `${dash} ${circ.toFixed(2)}`
    })
  );
  byId('ins-kpi-ring').replaceChildren(ringSvg);

  // 4. Floor Streak: 7-day cadence dots
  byId('ins-kpi-dots').replaceChildren(...sparkDays.map((d) =>
    el('span', {
      className: 'kpi-dot' + (d.floorMet ? ' is-met' : (d.blocks > 0 ? ' is-partial' : '')),
      title: `${formatDateNice(d.key, true)}: ${d.blocks}/${d.floor} blocks`
    })
  ));
}

function renderTimeOfDaySvg(data) {
  const wrap = byId('ins-tod-wrap');
  const peakPill = byId('ins-peak-pill');
  const callout = byId('ins-tod-callout');
  const readout = byId('ins-tod-readout');
  const buckets = data.hourBuckets;
  lastHourMap = new Map(buckets.map((b) => [String(b.idx), b]));
  const maxTotal = buckets.reduce((m, b) => Math.max(m, b.focus + b.recovery), 0);

  if (maxTotal === 0) {
    peakPill.textContent = 'No data';
    callout.hidden = true;
    readout.hidden = true;
    wrap.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'Complete a focus block to see your natural energy rhythm across the day.'));
    return;
  }

  const width = 460;
  const height = 166;
  const padL = 26;
  const padR = 8;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const slotW = plotW / buckets.length;
  const barW = Math.max(10, Math.floor(slotW * 0.62));
  const yMax = Math.max(2, maxTotal);

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Time of day distribution of focus blocks and recovery sprints'
  },
    svgEl('defs', null,
      svgEl('pattern', { id: 'pat-recovery', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
        svgEl('rect', { width: 6, height: 6, class: 'svg-pat-bg' }),
        svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'svg-pat-stripe' })
      )
    )
  );

  const ticks = [0, Math.ceil(yMax / 2), yMax];
  const seenY = new Set();
  for (const val of ticks) {
    if (seenY.has(val)) continue;
    seenY.add(val);
    const y = padT + plotH - (val / yMax) * plotH;
    svg.append(svgEl('line', {
      x1: padL, y1: y.toFixed(1), x2: width - padR, y2: y.toFixed(1),
      class: val === 0 ? 'svg-axis' : 'svg-grid'
    }));
    svg.append(svgEl('text', { x: 0, y: (y + 3).toFixed(1), class: 'svg-lbl' }, String(val)));
  }

  let peakFocus = null;
  let peakRecovery = null;

  buckets.forEach((b, i) => {
    if (b.focus > 0 && (!peakFocus || b.focus > peakFocus.focus)) peakFocus = b;
    if (b.recovery > 0 && (!peakRecovery || b.recovery > peakRecovery.recovery)) peakRecovery = b;

    const x = padL + i * slotW + (slotW - barW) / 2;
    const drawnFocusH = b.focus > 0 ? Math.max(3, (b.focus / yMax) * plotH) : 0;
    const drawnRecH = b.recovery > 0 ? Math.max(3, (b.recovery / yMax) * plotH) : 0;

    if (b.focus > 0) {
      const yF = Math.max(padT, padT + plotH - drawnFocusH);
      const focusLbl = `${b.span}: ${b.focus} steady focus block(s)${b.avgRating !== null ? ` · avg focus ${b.avgRating}/5` : ''}`;
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: yF.toFixed(1), width: barW, height: Math.min(plotH, drawnFocusH).toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': focusLbl,
        class: 'svg-bar-focus svg-hit', 'data-tod-idx': String(b.idx)
      }, svgEl('title', null, focusLbl)));
    }
    if (b.recovery > 0) {
      const topOfFocus = padT + plotH - drawnFocusH;
      const yR = Math.max(padT, topOfFocus - drawnRecH);
      const hR = Math.max(2, topOfFocus - yR);
      const recLbl = `${b.span}: ${b.recovery} recovery sprint(s)`;
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: yR.toFixed(1), width: barW, height: hR.toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': recLbl,
        class: 'svg-bar-recovery svg-hit', 'data-tod-idx': String(b.idx)
      }, svgEl('title', null, recLbl)));
    }
    if (i % 2 === 0) {
      svg.append(svgEl('text', {
        x: (x + barW / 2).toFixed(1), y: height - 6, 'text-anchor': 'middle', class: 'svg-lbl'
      }, b.label));
    }
  });

  wrap.replaceChildren(svg);
  peakPill.textContent = peakFocus ? `Peak ${peakFocus.span}` : 'Recovery only';
  readout.hidden = false;
  const defBucket = peakFocus || peakRecovery;
  defaultRhythmReadout = formatHourBucketReadout(defBucket);
  const pinnedH = viewUi.pinnedRhythmKey ? lastHourMap.get(viewUi.pinnedRhythmKey) : null;
  readout.textContent = pinnedH ? formatHourBucketReadout(pinnedH) : defaultRhythmReadout;
  const todBars = Array.from(svg.querySelectorAll('[data-tod-idx]'));
  const activeTodKey = pinnedH ? String(pinnedH.idx) : String(defBucket.idx);
  const todIdx = todBars.findIndex((n) => n.dataset.todIdx === activeTodKey);
  setRovingFocus(todBars, todIdx >= 0 ? todIdx : todBars.length - 1, false);

  const notes = [];
  if (peakFocus) notes.push(`Strongest focus window: ${peakFocus.span} (${peakFocus.focus} ${peakFocus.focus === 1 ? 'block' : 'blocks'}).`);
  if (peakRecovery) notes.push(`Most urges/recoveries hit around ${peakRecovery.span} (${peakRecovery.recovery}).`);
  callout.hidden = notes.length === 0;
  callout.className = 'ins-callout' + (peakRecovery ? '' : ' is-sage');
  callout.textContent = notes.join(' ');
}

function renderWeekdayRhythmSvg(data) {
  const wrap = byId('ins-tod-wrap');
  const peakPill = byId('ins-peak-pill');
  const callout = byId('ins-tod-callout');
  const readout = byId('ins-tod-readout');
  const prof = data.weekdayProfile;
  lastWeekdayMap = new Map(prof.map((w) => [w.key, w]));
  const activeWds = prof.filter((w) => w.days > 0);
  const maxMin = prof.reduce((m, w) => Math.max(m, w.avgMinutes), 0);

  if (maxMin === 0) {
    peakPill.textContent = 'No data';
    callout.hidden = true;
    readout.hidden = true;
    wrap.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'Log blocks across a few weekdays to compare Mon–Sun energy and tune your By Day floor templates.'));
    return;
  }

  const width = 460;
  const height = 166;
  const padL = 36;
  const padR = 10;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yMax = Math.max(60, Math.ceil(maxMin / 30) * 30);
  const slotW = plotW / prof.length;
  const barW = Math.min(34, Math.floor(slotW * 0.56));
  const yOf = (m) => padT + plotH - (m / yMax) * plotH;
  const overallAvg = activeWds.length > 0 ? activeWds.reduce((a, w) => a + w.avgMinutes, 0) / activeWds.length : 0;

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Mon through Sun average daily focused minutes'
  });

  for (const val of [0, Math.round(yMax / 2), yMax]) {
    const y = yOf(val);
    svg.append(svgEl('line', {
      x1: padL, y1: y.toFixed(1), x2: width - padR, y2: y.toFixed(1),
      class: val === 0 ? 'svg-axis' : 'svg-grid'
    }));
    svg.append(svgEl('text', { x: 0, y: (y + 3).toFixed(1), class: 'svg-lbl' }, formatDurationCompact(val)));
  }

  let bestWd = null;
  let dipWd = null;
  prof.forEach((w, i) => {
    if (w.days > 0) {
      if (!bestWd || w.avgMinutes > bestWd.avgMinutes) bestWd = w;
      if (!dipWd || w.avgMinutes < dipWd.avgMinutes) dipWd = w;
    }
    const x = padL + i * slotW + (slotW - barW) / 2;
    if (w.avgMinutes > 0) {
      const h = Math.max(3, (w.avgMinutes / yMax) * plotH);
      const y = Math.max(padT, padT + plotH - h);
      const cls = (w.avgMinutes >= overallAvg ? 'svg-bar-focus' : 'svg-bar-partial') + ' svg-hit';
      const wdLbl = `${w.name}: avg ${formatDurationCompact(w.avgMinutes)}/d · ${w.avgBlocks} blk/d (floor ${w.configuredFloor})`;
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: y.toFixed(1), width: barW, height: Math.min(plotH, h).toFixed(1),
        rx: 3, role: 'button', tabindex: '-1', 'aria-label': wdLbl,
        class: cls, 'data-wd-key': w.key
      }, svgEl('title', null, wdLbl)));
    }
    if (w.isCustomFloor) {
      svg.append(svgEl('circle', { cx: (x + barW / 2).toFixed(1), cy: (padT + 4).toFixed(1), r: 3.2, class: 'svg-tpl-dot' },
        svgEl('title', null, `Custom ${w.name} floor template: ${w.configuredFloor} blocks`)));
    }
    svg.append(svgEl('text', {
      x: (x + barW / 2).toFixed(1), y: height - 6, 'text-anchor': 'middle', class: 'svg-lbl'
    }, w.name));
  });

  wrap.replaceChildren(svg);
  peakPill.textContent = bestWd ? `Best ${bestWd.name}` : 'No data';
  readout.hidden = false;
  defaultRhythmReadout = formatWeekdayReadout(bestWd);
  const pinnedW = viewUi.pinnedRhythmKey ? lastWeekdayMap.get(viewUi.pinnedRhythmKey) : null;
  readout.textContent = pinnedW ? formatWeekdayReadout(pinnedW) : defaultRhythmReadout;
  const wdBars = Array.from(svg.querySelectorAll('[data-wd-key]'));
  const activeWdKey = pinnedW ? pinnedW.key : bestWd.key;
  const wdIdx = wdBars.findIndex((n) => n.dataset.wdKey === activeWdKey);
  setRovingFocus(wdBars, wdIdx >= 0 ? wdIdx : wdBars.length - 1, false);

  callout.hidden = !bestWd;
  if (bestWd && dipWd && bestWd.key !== dipWd.key && activeWds.length >= 2) {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Strongest on ${bestWd.name} (${formatDurationCompact(bestWd.avgMinutes)}/d) and lightest on ${dipWd.name} (${formatDurationCompact(dipWd.avgMinutes)}/d) — adjust By Day floor templates in Focus if needed.`;
  } else if (bestWd) {
    callout.className = 'ins-callout';
    callout.textContent = `${bestWd.name} averages ${formatDurationCompact(bestWd.avgMinutes)} (${bestWd.avgBlocks} blk/d). Log more weekdays to see your full Mon–Sun curve.`;
  }
}

function renderRhythmCard(data) {
  const isWeek = viewUi.rhythmTab === 'weekday';
  setActiveTab('ins-rhy-hour', !isWeek, 'aria-pressed');
  setActiveTab('ins-rhy-week', isWeek, 'aria-pressed');
  byId('ins-rhy-legend-hour').hidden = isWeek;
  byId('ins-rhy-legend-week').hidden = !isWeek;
  byId('ins-rhy-sub').textContent = isWeek
    ? 'Average daily minutes by weekday — tune your By Day floor templates from real data.'
    : 'Steady focus hours vs. slip-recovery sprint hours.';
  if (isWeek) renderWeekdayRhythmSvg(data);
  else renderTimeOfDaySvg(data);
}

function formatSignedDelta(mins) {
  if (mins === 0) return 'Same as prior 7d';
  return `${mins > 0 ? '+' : '−'}${formatDurationCompact(Math.abs(mins))} vs prior 7d`;
}

function renderWeeklyBaseline(data) {
  const { weeklyRecap, usualBand, last14Days } = data;
  const { thisWeek, prevWeek, deltaMinutes, deltaFloors } = weeklyRecap;
  lastBaselineMap = new Map(last14Days.map((d) => [d.key, d]));

  const pill = byId('ins-week-pill');
  const deltaShort = prevWeek.minutes > 0
    ? ` · ${deltaMinutes >= 0 ? '+' : '−'}${formatDurationCompact(Math.abs(deltaMinutes))}`
    : '';
  pill.textContent = `${thisWeek.floorsMet}/7 floors${deltaShort}`;
  pill.className = 'count-pill' + (thisWeek.floorsMet >= 5 ? ' count-pill-sage' : '');

  const floorSub = prevWeek.activeDays > 0
    ? (deltaFloors === 0 ? 'Even vs prior 7d' : `${deltaFloors > 0 ? '+' : ''}${deltaFloors} vs prior 7d`)
    : `${thisWeek.activeDays} active ${thisWeek.activeDays === 1 ? 'day' : 'days'}`;

  const bandVal = usualBand.ready
    ? `${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}`
    : 'Building';
  const bandSub = usualBand.ready
    ? `Median ${formatDurationCompact(usualBand.p50)} · ${usualBand.sampleDays}d`
    : `${usualBand.sampleDays}/3 active days`;

  byId('ins-week-strip').replaceChildren(
    el('div', { className: 'recap-box col' },
      el('span', { className: 'corr-box-k' }, 'Last 7 Days'),
      el('span', { className: 'corr-box-v' }, formatDurationCompact(thisWeek.minutes)),
      el('span', { className: 'corr-box-s' }, prevWeek.minutes > 0 ? formatSignedDelta(deltaMinutes) : `${thisWeek.blocks} ${thisWeek.blocks === 1 ? 'block' : 'blocks'}`)
    ),
    el('div', { className: 'recap-box col' + (thisWeek.floorsMet >= 5 ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, '7d Floors'),
      el('span', { className: 'corr-box-v' }, `${thisWeek.floorsMet}/7`),
      el('span', { className: 'corr-box-s' }, floorSub)
    ),
    el('div', { className: 'recap-box col' },
      el('span', { className: 'corr-box-k' }, '14d Usual'),
      el('span', { className: 'corr-box-v' }, bandVal),
      el('span', { className: 'corr-box-s' }, bandSub)
    )
  );

  byId('ins-band-legend').hidden = !usualBand.ready;
  const wrap = byId('ins-baseline-wrap');
  const readout = byId('ins-baseline-readout');
  const callout = byId('ins-baseline-callout');
  const maxDayMin = last14Days.reduce((m, d) => Math.max(m, d.minutes), 0);

  if (maxDayMin === 0) {
    wrap.replaceChildren(el('div', { className: 'ins-empty' }, 'Log focus blocks across 3+ days to draw your 14-day usual range band.'));
    readout.hidden = true;
    callout.hidden = true;
    return;
  }

  const width = 460;
  const height = 158;
  const padL = 36;
  const padR = 8;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const yMax = Math.max(60, Math.ceil(Math.max(maxDayMin, usualBand.p75 || 0) / 30) * 30);
  const slotW = plotW / last14Days.length;
  const barW = Math.max(10, Math.floor(slotW * 0.62));
  const yOf = (mins) => padT + plotH - (mins / yMax) * plotH;

  const svg = svgEl('svg', {
    class: 'ins-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `14-day daily focused minutes chart${usualBand.ready ? ` with usual range band from ${formatDurationCompact(usualBand.p25)} to ${formatDurationCompact(usualBand.p75)}` : ''}`
  });

  for (const val of [0, Math.round(yMax / 2), yMax]) {
    const y = yOf(val);
    svg.append(svgEl('line', {
      x1: padL, y1: y.toFixed(1), x2: width - padR, y2: y.toFixed(1),
      class: val === 0 ? 'svg-axis' : 'svg-grid'
    }));
    svg.append(svgEl('text', { x: 0, y: (y + 3).toFixed(1), class: 'svg-lbl' }, formatDurationCompact(val)));
  }

  if (usualBand.ready) {
    const yTop = yOf(usualBand.p75);
    const yBot = yOf(usualBand.p25);
    const bandH = Math.max(2, yBot - yTop);
    svg.append(svgEl('rect', {
      x: padL, y: yTop.toFixed(1), width: plotW, height: bandH.toFixed(1),
      class: 'svg-band-fill'
    }, svgEl('title', null, `14-day usual range (25th–75th pct): ${formatDurationCompact(usualBand.p25)} – ${formatDurationCompact(usualBand.p75)}`)));
    svg.append(svgEl('line', { x1: padL, y1: yTop.toFixed(1), x2: width - padR, y2: yTop.toFixed(1), class: 'svg-band-edge' }));
    svg.append(svgEl('line', { x1: padL, y1: yBot.toFixed(1), x2: width - padR, y2: yBot.toFixed(1), class: 'svg-band-edge' }));
    const yMed = yOf(usualBand.p50);
    svg.append(svgEl('line', { x1: padL, y1: yMed.toFixed(1), x2: width - padR, y2: yMed.toFixed(1), class: 'svg-band-med' }));
  }

  let labeledMonth = '';
  last14Days.forEach((d, idx) => {
    const x = padL + idx * slotW + (slotW - barW) / 2;
    if (d.minutes > 0) {
      const h = Math.max(3, (d.minutes / yMax) * plotH);
      const y = Math.max(padT, padT + plotH - h);
      const cls = (d.floorMet ? 'svg-bar-focus' : 'svg-bar-partial') + (d.isToday ? ' svg-bar-today' : '') + ' svg-hit';
      const baseLbl = formatBaselineDaySummary(d);
      svg.append(svgEl('rect', {
        x: x.toFixed(1), y: y.toFixed(1), width: barW, height: Math.min(plotH, h).toFixed(1),
        rx: 2.5, role: 'button', tabindex: '-1', 'aria-label': baseLbl,
        class: cls, 'data-base-key': d.key
      }, svgEl('title', null, baseLbl)));
    }
    if (idx % 2 === 1 || d.isToday) {
      let tickTxt = d.isToday ? 'Now' : String(d.dayNum);
      if (!d.isToday && d.monthShort && d.monthShort !== labeledMonth) {
        tickTxt = `${d.monthShort} ${d.dayNum}`;
        labeledMonth = d.monthShort;
      }
      svg.append(svgEl('text', {
        x: (x + barW / 2).toFixed(1), y: height - 6, 'text-anchor': 'middle', class: 'svg-lbl'
      }, tickTxt));
    }
  });

  wrap.replaceChildren(svg);
  readout.hidden = false;
  defaultBaselineReadout = formatBaselineDaySummary(last14Days[last14Days.length - 1]);
  const pinnedB = viewUi.pinnedBaseKey ? lastBaselineMap.get(viewUi.pinnedBaseKey) : null;
  readout.textContent = pinnedB ? formatBaselineDaySummary(pinnedB) : defaultBaselineReadout;
  const baseBars = Array.from(svg.querySelectorAll('[data-base-key]'));
  const baseIdx = pinnedB ? baseBars.findIndex((n) => n.dataset.baseKey === pinnedB.key) : baseBars.length - 1;
  setRovingFocus(baseBars, baseIdx >= 0 ? baseIdx : baseBars.length - 1, false);

  callout.hidden = false;
  if (!usualBand.ready) {
    callout.className = 'ins-callout';
    callout.textContent = `Usual range unlocks after 3 active days in the last 14 days (${usualBand.sampleDays}/3 logged).`;
  } else if (usualBand.status === 'above') {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `This week's active-day average (${formatDurationCompact(usualBand.weekAvgMin)}) sits above your 14-day usual range (${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}).`;
  } else if (usualBand.status === 'inside') {
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Steady cadence: active-day average (${formatDurationCompact(usualBand.weekAvgMin)}) sits cleanly inside your 14-day usual range (${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}).`;
  } else if (usualBand.status === 'idle') {
    callout.className = 'ins-callout';
    callout.textContent = `No blocks logged yet this week (14-day usual: ${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}/active day). Start with a 10/5 Ignition block.`;
  } else {
    callout.className = 'ins-callout';
    callout.textContent = `Lighter week (${formatDurationCompact(usualBand.weekAvgMin)}/active day vs. usual ${formatDurationCompact(usualBand.p25)}–${formatDurationCompact(usualBand.p75)}). Protect your daily floor first.`;
  }
}

function renderFocusQuality(data) {
  const fq = data.focusQuality;
  const pill = byId('ins-qual-pill');
  const distWrap = byId('ins-qual-dist');
  const pairsWrap = byId('ins-qual-pairs');
  const domWrap = byId('ins-qual-domains');
  const callout = byId('ins-qual-callout');

  if (fq.ratedCount === 0) {
    pill.textContent = 'Unrated';
    pill.className = 'count-pill';
    const ghostWidths = ['76%', '58%', '40%', '22%', '12%'];
    const ghostLabels = ['5 · Deep', '4 · Solid', '3 · Steady', '2 · Scattered', '1 · Tough'];
    distWrap.replaceChildren(
      el('div', { className: 'ins-empty ins-empty-fill' },
        el('div', { className: 'fw-600' }, 'No session quality ratings yet'),
        el('div', null, "Rate any block 1–5 in Active Rest or Today's Session Log to unlock posture, domain, and best-hour focus quality patterns."),
        el('div', { className: 'qual-ghost col', 'aria-hidden': 'true' },
          ...ghostLabels.map((lbl, i) => {
            const bar = el('div', { className: 'qual-ghost-bar' });
            bar.style.width = ghostWidths[i];
            return el('div', { className: 'qual-row' },
              el('span', { className: 'qual-lbl' }, lbl),
              el('div', { className: 'ins-bar-track flex-1' }, bar)
            );
          })
        )
      )
    );
    pairsWrap.replaceChildren();
    pairsWrap.hidden = true;
    domWrap.replaceChildren();
    domWrap.hidden = true;
    callout.hidden = true;
    return;
  }

  pill.textContent = `Avg ${fq.avgRating.toFixed(1)}/5 · ${fq.ratedCount} rated`;
  pill.className = 'count-pill' + (fq.avgRating >= 3.8 ? ' count-pill-sage' : '');

  const maxBucket = Math.max(1, ...fq.dist);
  const tierLabels = ['5 · Deep', '4 · Solid', '3 · Steady', '2 · Scattered', '1 · Tough'];
  distWrap.replaceChildren(...[5, 4, 3, 2, 1].map((score, i) => {
    const count = fq.dist[score - 1];
    const pct = Math.round((count / fq.ratedCount) * 100);
    const barW = count > 0 ? Math.max(4, Math.round((count / maxBucket) * 100)) : 0;
    const fill = el('div', { className: 'ins-bar-fill' + (score <= 2 ? ' is-muted' : '') });
    fill.style.width = `${barW}%`;
    return el('div', { className: 'qual-row' },
      el('span', { className: 'qual-lbl' }, tierLabels[i]),
      el('div', { className: 'ins-bar-track flex-1', 'aria-hidden': 'true' }, fill),
      el('span', { className: 'ins-bar-val' }, `${count} (${pct}%)`)
    );
  }));

  const fmtQ = (b) => b.avg !== null ? `${b.avg.toFixed(1)}/5` : '—';
  const fmtSub = (b) => b.count > 0 ? `${b.count} ${b.count === 1 ? 'block' : 'blocks'}` : 'No ratings';
  pairsWrap.hidden = false;
  pairsWrap.replaceChildren(
    el('div', { className: 'corr-box col' + ((fq.byPosture.standing.avg || 0) >= (fq.byPosture.seated.avg || 0) && fq.byPosture.standing.count > 0 ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, 'Standing Focus'),
      el('span', { className: 'corr-box-v' }, fmtQ(fq.byPosture.standing)),
      el('span', { className: 'corr-box-s' }, fmtSub(fq.byPosture.standing))
    ),
    el('div', { className: 'corr-box col' + ((fq.byPosture.seated.avg || 0) > (fq.byPosture.standing.avg || 0) ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, 'Seated Focus'),
      el('span', { className: 'corr-box-v' }, fmtQ(fq.byPosture.seated)),
      el('span', { className: 'corr-box-s' }, fmtSub(fq.byPosture.seated))
    ),
    el('div', { className: 'corr-box col' + (fq.byNap.napFree.count > 0 ? ' is-sage' : '') },
      el('span', { className: 'corr-box-k' }, 'Nap-Free Days'),
      el('span', { className: 'corr-box-v' }, fmtQ(fq.byNap.napFree)),
      el('span', { className: 'corr-box-s' }, fmtSub(fq.byNap.napFree))
    ),
    el('div', { className: 'corr-box col' },
      el('span', { className: 'corr-box-k' }, fq.byNap.napTaken.count > 0 ? 'Nap Days' : 'Timed vs Manual'),
      el('span', { className: 'corr-box-v' }, fq.byNap.napTaken.count > 0 ? fmtQ(fq.byNap.napTaken) : fmtQ(fq.bySource.timer)),
      el('span', { className: 'corr-box-s' }, fq.byNap.napTaken.count > 0
        ? fmtSub(fq.byNap.napTaken)
        : (fq.bySource.manual.count > 0 ? `Manual ${fmtQ(fq.bySource.manual)} (${fq.bySource.manual.count})` : `${fq.bySource.timer.count} timed`))
    )
  );

  if (fq.byDomain.length > 0) {
    domWrap.hidden = false;
    domWrap.replaceChildren(
      el('span', { className: 'kicker' }, 'Focus Quality by Domain'),
      el('div', { className: 'qual-dom-list row-wrap' }, ...fq.byDomain.slice(0, 6).map((d) =>
        el('span', { className: 'qual-dom-pill row', title: `${d.goalName} · ${d.name} (${d.ratingCount} rated)` },
          el('span', { className: 'fw-600' }, d.name),
          el('span', { className: 'mono txt-sage fw-600' }, `${d.avgRating.toFixed(1)}/5`),
          el('span', { className: 'muted txt-xs' }, `(${d.ratingCount})`)
        )
      ))
    );
  } else {
    domWrap.hidden = true;
    domWrap.replaceChildren();
  }

  if (fq.bestHour) {
    callout.hidden = false;
    callout.className = 'ins-callout is-sage';
    callout.textContent = `Sharpest focus window: ${fq.bestHour.span} (avg ${fq.bestHour.avgRating.toFixed(1)}/5 across ${fq.bestHour.ratingCount} rated ${fq.bestHour.ratingCount === 1 ? 'block' : 'blocks'}).`;
  } else {
    callout.hidden = true;
  }
}

function buildCorrCard(title, left, right, note, extra = null) {
  const box = (b, sage) => el('div', { className: 'corr-box col' + (sage ? ' is-sage' : '') },
    el('span', { className: 'corr-box-k' }, b.k),
    el('span', { className: 'corr-box-v' },
      b.v,
      b.u && el('span', { className: 'corr-unit' }, b.u)
    ),
    el('span', { className: 'corr-box-s' }, b.s)
  );
  return el('div', { className: 'corr-card col' },
    el('h3', { className: 'corr-head' }, title),
    el('div', { className: 'corr-pair' }, box(left, true), box(right, false)),
    extra,
    el('p', { className: 'corr-note' }, note)
  );
}

function renderCorrelations(data) {
  byId('ins-corr-pill').textContent = `${data.engagedDays} active ${data.engagedDays === 1 ? 'day' : 'days'}`;
  const { napFree, napTaken, highFric, lowFric } = data.correlations;
  const fmtAvg = (st) => st.days > 0 ? (st.blocks / st.days).toFixed(1) : '—';
  const fmtUnit = (st) => st.days > 0 ? 'blk/d' : '';
  const fmtSub = (st, emptyLbl) => st.days > 0 ? `${formatDurationCompact(st.minutes / st.days)}/d · ${st.days}d` : emptyLbl;

  let napNote = 'Log a few days to measure how staying upright affects your output.';
  if (napFree.days > 0 && napTaken.days > 0) {
    const diff = (napFree.blocks / napFree.days) - (napTaken.blocks / napTaken.days);
    napNote = diff >= 0.2
      ? `Nap-free days average +${diff.toFixed(1)} more blocks/day than nap days.`
      : (diff <= -0.2
          ? `Nap days averaged ${Math.abs(diff).toFixed(1)} more blocks/day — check night sleep duration.`
          : 'Output is similar across nap-free and nap days so far.');
  } else if (napFree.days > 0) {
    napNote = `100% nap-free across ${napFree.days} active ${napFree.days === 1 ? 'day' : 'days'} in this window.`;
  }

  let fricNote = `Check off at least ${HIGH_FRICTION_MIN}/7 Bed-Rule items to compare high- vs. low-friction days.`;
  if (highFric.days > 0 && lowFric.days > 0) {
    const diff = (highFric.blocks / highFric.days) - (lowFric.blocks / lowFric.days);
    fricNote = diff >= 0.2
      ? `High Bed-Rule compliance (≥${HIGH_FRICTION_MIN}/7) yields +${diff.toFixed(1)} blocks/day.`
      : (diff <= -0.2
          ? `Lower-checklist days averaged ${Math.abs(diff).toFixed(1)} more blocks — keep logging checks daily.`
          : 'Steady output across both checklist tiers so far.');
  } else if (highFric.days > 0) {
    fricNote = `Strong environment discipline: all ${highFric.days} active ${highFric.days === 1 ? 'day' : 'days'} met ≥${HIGH_FRICTION_MIN}/7 rules.`;
  }

  const totalPos = data.totalStanding + data.seatedBlocks;
  const standPct = totalPos > 0 ? Math.round((data.totalStanding / totalPos) * 100) : 0;
  const seatPct = totalPos > 0 ? (100 - standPct) : 0;
  const standSeg = el('div', { className: 'split-seg-stand' });
  standSeg.style.width = `${standPct}%`;
  const seatSeg = el('div', { className: 'split-seg-seat' });
  seatSeg.style.width = `${seatPct}%`;
  const splitBar = el('div', { className: 'split-bar', 'aria-hidden': 'true' }, standSeg, seatSeg);
  const posNote = totalPos === 0
    ? 'No posture data yet — alternate Seated pen-and-paper with Standing reading.'
    : (standPct === 0
        ? 'All blocks seated so far. Try Standing for reading/notes to prevent afternoon grogginess.'
        : `${standPct}% Standing (${formatDurationCompact(data.standingMinutes)}) · ${seatPct}% Seated (${formatDurationCompact(data.seatedMinutes)}).`);

  byId('ins-corr-grid').replaceChildren(
    buildCorrCard('Anti-Nap Guard vs. Output',
      { k: 'Nap-Free', v: fmtAvg(napFree), u: fmtUnit(napFree), s: fmtSub(napFree, 'No days yet') },
      { k: 'Nap Taken', v: fmtAvg(napTaken), u: fmtUnit(napTaken), s: fmtSub(napTaken, 'None logged') },
      napNote),
    buildCorrCard(`Bed-Rule Friction (≥${HIGH_FRICTION_MIN}/7)`,
      { k: `High (≥${HIGH_FRICTION_MIN})`, v: fmtAvg(highFric), u: fmtUnit(highFric), s: fmtSub(highFric, 'No days yet') },
      { k: `Lower (<${HIGH_FRICTION_MIN})`, v: fmtAvg(lowFric), u: fmtUnit(lowFric), s: fmtSub(lowFric, 'No days yet') },
      fricNote),
    buildCorrCard('Posture Lock Split',
      { k: 'Standing', v: totalPos > 0 ? `${standPct}%` : '—', u: '', s: `${data.totalStanding} ${data.totalStanding === 1 ? 'block' : 'blocks'}` },
      { k: 'Seated', v: totalPos > 0 ? `${seatPct}%` : '—', u: '', s: `${data.seatedBlocks} ${data.seatedBlocks === 1 ? 'block' : 'blocks'}` },
      posNote, splitBar)
  );
}

function renderInsightsView() {
  if (viewUi.activeView !== 'insights') return;
  const data = computeInsights(state, viewUi.range, activeDateKey, viewUi.heatSpan);

  // Timeframe tabs & caption
  byId('ins-range-tabs').querySelectorAll('[data-ins-range]').forEach((btn) => setActiveTab(btn, btn.dataset.insRange === viewUi.range, 'aria-pressed'));
  const rangeLabel = viewUi.range === 'all'
    ? `All recorded history (${formatDateNice(data.startKey, false)} – Today)`
    : `Last ${data.spanDays} days (${formatDateNice(data.startKey, false)} – Today)`;
  byId('ins-range-caption').textContent = rangeLabel;

  // 0. 1-Line Period Synthesis
  const syn = byId('ins-synthesis');
  syn.textContent = data.synthesis.text;
  syn.className = 'ins-synthesis' + (data.synthesis.tone === 'sage' ? ' is-sage' : (data.synthesis.tone === 'terra' ? ' is-terra' : ''));

  // 1. Overview Stats + Micro-Visuals
  byId('ins-stat-time').textContent = formatDurationCompact(data.totalMinutes);
  byId('ins-stat-time-sub').textContent = data.engagedDays > 0
    ? `Avg ${formatDurationCompact(data.totalMinutes / data.engagedDays)} / active day`
    : 'Start your first block in Focus';
  byId('ins-stat-blocks').textContent = String(data.totalBlocks);
  const mixParts = [];
  if (data.sourceMix.timer.count > 0) mixParts.push(`${data.sourceMix.timer.count} timed`);
  if (data.sourceMix.manual.count > 0) mixParts.push(`${data.sourceMix.manual.count} manual`);
  if (data.sourceMix.recovery.count > 0) mixParts.push(`${data.sourceMix.recovery.count} rec`);
  byId('ins-stat-blocks-sub').textContent = mixParts.length > 0
    ? mixParts.join(' · ') + (data.totalRecoveryWins > 0 ? ` · ${data.totalRecoveryWins} win${data.totalRecoveryWins === 1 ? '' : 's'}` : '')
    : `${data.totalRecoveryWins} recovery ${data.totalRecoveryWins === 1 ? 'win' : 'wins'}`;
  byId('ins-stat-floor').textContent = data.floorHitPct !== null ? `${data.floorHitPct}%` : '—';
  byId('ins-stat-floor-sub').textContent = `${data.floorMetDays}/${data.engagedDays} active ${data.engagedDays === 1 ? 'day' : 'days'}`;
  byId('ins-stat-streak').textContent = `${data.currentStreak}d`;
  byId('ins-stat-streak-sub').textContent = `Best floor streak: ${data.bestStreak}d`;
  renderKpiVisuals(data);

  // 1B. Weekly Floor/Minutes Recap + 14-Day Usual Baseline Band + Focus Quality Breakdown
  renderWeeklyBaseline(data);
  renderFocusQuality(data);

  // 2A & 2B. Allocation Breakdown (Goal/Track + Focus Domain via shared bar builder)
  const renderBars = (container, rows, denom, labelFn, toneFn, valFn) => {
    container.replaceChildren(...rows.map((r) => {
      const pct = Math.round((r.minutes / denom) * 100);
      const lbl = labelFn(r);
      const tone = toneFn(r);
      const fill = el('div', { className: 'ins-bar-fill' + (tone ? ` ${tone}` : '') });
      fill.style.width = `${Math.max(pct, r.minutes > 0 ? 3 : 0)}%`;
      return el('div', { className: 'ins-bar-item col' },
        el('div', { className: 'between' },
          el('span', { className: 'ins-bar-label', title: lbl }, lbl),
          el('span', { className: 'ins-bar-val' }, valFn(r, pct))
        ),
        el('div', { className: 'ins-bar-track', 'aria-hidden': 'true' }, fill)
      );
    }));
  };

  const goalBars = byId('ins-goal-bars');
  const goalCallout = byId('ins-goal-callout');
  byId('ins-goal-pill').textContent = `${data.goalAlloc.length} ${data.goalAlloc.length === 1 ? 'target' : 'targets'}`;
  if (data.goalAlloc.length === 0) {
    goalBars.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'No focus blocks logged in this timeframe yet.'));
    goalCallout.hidden = true;
  } else {
    const denom = Math.max(1, data.sessionMinsTotal);
    renderBars(
      goalBars, data.goalAlloc, denom,
      (g) => `${g.name}${g.id === data.activeGoal.id ? ' (Active)' : ''}`,
      (g) => g.id !== data.activeGoal.id ? 'is-muted' : (g.kind === 'track' ? 'is-track' : ''),
      (g, pct) => `${formatDurationCompact(g.minutes)} · ${g.blocks}b (${pct}%)`
    );
    const activeRow = data.goalAlloc.find((g) => g.id === data.activeGoal.id);
    const activePct = activeRow ? Math.round((activeRow.minutes / denom) * 100) : 0;
    if (activePct < 55) {
      goalCallout.hidden = false;
      goalCallout.className = 'ins-callout is-terra';
      goalCallout.textContent = activePct === 0
        ? `Strategy drift check: 0% of logged time went to your active target (${data.activeGoal.name}) — all ${formatDurationCompact(data.sessionMinsTotal)} went to parked items.`
        : `Strategy drift check: ${data.activeGoal.name} holds ${activePct}% of logged time in this window.`;
    } else if (activeRow) {
      goalCallout.hidden = false;
      goalCallout.className = data.activeGoal.kind === 'track' ? 'ins-callout is-track' : 'ins-callout is-sage';
      goalCallout.textContent = `${data.activeGoal.name} accounts for ${activePct}% of your logged focus time.`;
    } else {
      goalCallout.hidden = true;
    }
  }

  const activeScope = viewUi.domainScope === 'active';
  setActiveTab('ins-dom-scope-active', activeScope, 'aria-pressed');
  setActiveTab('ins-dom-scope-all', !activeScope, 'aria-pressed');

  const domList = activeScope ? data.domainAlloc.filter((d) => d.goalId === data.activeGoal.id) : data.domainAlloc;
  const domBars = byId('ins-domain-bars');
  const domCallout = byId('ins-domain-callout');
  if (domList.length === 0) {
    const hasOtherDomains = activeScope && data.domainAlloc.length > 0;
    domBars.replaceChildren(
      el('div', { className: 'ins-empty ins-empty-fill' },
        el('div', null, activeScope
          ? `No blocks logged for ${data.activeGoal.name} in this timeframe yet.`
          : 'No domain sessions logged in this timeframe yet.'),
        hasOtherDomains && el('button', {
          type: 'button',
          className: 'btn-sage-soft btn-xs ins-empty-cta',
          dataset: { insSwitchAll: '1' }
        }, `Show All Goals (${formatDurationCompact(data.sessionMinsTotal)} logged)`)
      )
    );
    domCallout.hidden = true;
  } else {
    const denom = Math.max(1, domList.reduce((acc, d) => acc + d.minutes, 0));
    renderBars(
      domBars, domList.slice(0, 10), denom,
      (d) => activeScope ? d.name : `${d.name} · ${d.goalName}`,
      () => (activeScope && data.activeGoal.kind === 'track') ? 'is-track' : '',
      (d, pct) => `${formatDurationCompact(d.minutes)} · ${d.blocks}b (${pct}%)${d.avgRating !== null ? ` · ${d.avgRating}/5` : ''}`
    );
    const topDom = domList[0];
    const topPct = Math.round((topDom.minutes / denom) * 100);
    const domListBlocks = domList.reduce((acc, d) => acc + d.blocks, 0);
    if (activeScope && getActiveDomains(data.activeGoal).length >= 2 && topPct >= 65 && domListBlocks >= 4) {
      domCallout.hidden = false;
      domCallout.className = 'ins-callout is-terra';
      domCallout.textContent = `${topDom.name} represents ${topPct}% of ${data.activeGoal.name} time — consider rotating other domains.`;
    } else {
      domCallout.hidden = true;
    }
  }

  // 3. 30/90-Day Consistency Heatmap + Day Inspector
  byId('ins-heat-title').textContent = `${data.heatSpan}-Day Consistency Heatmap`;
  setActiveTab('ins-heat-30', data.heatSpan === 30, 'aria-pressed');
  setActiveTab('ins-heat-90', data.heatSpan === 90, 'aria-pressed');
  byId('ins-heat-summary').textContent = `${data.heatFloorsMet}/${data.heatSpan} floors`;
  renderHeatmapSvg(data);

  // 4A. Focus Rhythm (By Hour | Mon-Sun)
  renderRhythmCard(data);

  // 4B. Domain Staleness Radar (Calm New vs. Stale separation)
  byId('ins-stale-sub').textContent = `${data.activeGoal.name} domains untouched for ${STALE_THRESHOLD_DAYS}+ days.`;
  const staleCount = data.staleness.filter((d) => d.isStale).length;
  const unstartedCount = data.staleness.filter((d) => d.isUnstarted).length;
  const stalePill = byId('ins-stale-pill');
  if (staleCount > 0) {
    stalePill.textContent = `${staleCount} stale`;
    stalePill.className = 'count-pill count-pill-terra';
  } else if (unstartedCount > 0) {
    stalePill.textContent = `${unstartedCount} new`;
    stalePill.className = 'count-pill';
  } else {
    stalePill.textContent = 'All fresh';
    stalePill.className = 'count-pill count-pill-sage';
  }

  byId('ins-stale-list').replaceChildren(...data.staleness.map((d) => {
    const recency = d.isUnstarted
      ? 'Not started yet'
      : (d.daysAgo === 0 ? 'Focused today' : (d.daysAgo === 1 ? 'Yesterday' : `${d.daysAgo}d ago · ${formatDateNice(d.lastKey, false)}`));
    return el('div', { className: 'stale-row between' + (d.isStale ? ' is-stale' : '') },
      el('div', { className: 'min-w-0 flex-1' },
        el('div', { className: 'row gap-xs' },
          el('span', { className: 'stale-name', title: d.name }, d.name),
          d.isUnstarted && el('span', { className: 'tag-pill tag-new' }, 'New')
        ),
        el('div', { className: 'stale-meta' }, `${recency} · ${d.defaultPosture === 'standing' ? 'Standing' : 'Seated'}`)
      ),
      el('button', {
        type: 'button',
        className: d.isStale ? 'btn-terra-soft btn-xs' : 'btn-xs',
        dataset: { insFocusDomain: d.id }
      }, 'Focus')
    );
  }));

  // 5. Habit-to-Output Correlations
  renderCorrelations(data);
}

function renderHeaderControls() {
  const dark = state.theme === 'dark';
  applyThemeSurface(state.theme);
  const tBtn = byId('btn-theme');
  const tText = dark ? 'Theme: Night (switch to Day)' : 'Theme: Day (switch to Night)';
  tBtn.setAttribute('aria-pressed', String(dark));
  tBtn.setAttribute('aria-label', tText);
  tBtn.title = tText;
  tBtn.classList.toggle('is-on', dark);
  byId('icon-theme-day').hidden = dark;
  byId('icon-theme-night').hidden = !dark;

  document.documentElement.classList.toggle('grayscale-mode', state.grayscale);
  const gText = `Grayscale: ${state.grayscale ? 'On' : 'Off'}`;
  const gBtn = byId('btn-grayscale');
  gBtn.setAttribute('aria-pressed', String(state.grayscale));
  gBtn.setAttribute('aria-label', gText);
  gBtn.title = gText;
  gBtn.classList.toggle('is-on', state.grayscale);

  const sText = `Chime: ${state.chime ? 'On' : 'Off'}`;
  const sBtn = byId('btn-sound');
  sBtn.setAttribute('aria-pressed', String(state.chime));
  sBtn.setAttribute('aria-label', sText);
  sBtn.title = sText;
  sBtn.classList.toggle('is-on', state.chime);
  byId('icon-sound-on').hidden = !state.chime;
  byId('icon-sound-off').hidden = state.chime;
}

function renderAll() {
  renderHeaderControls();
  renderFocusMode();
  renderGoalStrip();
  renderStageChrome();
  renderClockTick();
  renderDurations();
  renderRestView();
  renderDomainAndIntent();
  renderFloorAndStats();
  renderGuardrails();
  renderSessionLog();
  renderLedger();
  renderGoalManager();
  renderNotesDrawer();
  renderInsightsView();
}
