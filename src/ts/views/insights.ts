/* =========================================================================
 * 5C-2. INSIGHTS VIEW ORCHESTRATOR, RECENT REFLECTIONS & CARDS
 * ========================================================================= */
import {
  STALE_THRESHOLD_DAYS,
  getVoiceCopy
} from '../core/constants';
import {
  formatDateNice,
  formatDurationCompact,
  formatFloorRatio
} from '../core/utils';
import {
  byId,
  el,
  getData,
  setActiveTab,
  setData,
  setRovingFocus
} from '../core/dom';
import {
  getRailModules,
  sanitizeAccentToken
} from '../core/schema';
import {
  activeDateKey,
  findGoalById,
  state
} from '../core/store';
import {
  getActiveDomains,
  getActiveFocusGoalIds
} from '../core/selectors';
import { computeInsights } from '../core/analytics';
import { storage } from '../storage/engine';
import {
  clearViewDirty,
  insightsUi,
  shellUi
} from '../runtime/state';
import {
  formatHeatDaySummary,
  insightsChartCache,
  renderCorrelations,
  renderFocusQuality,
  renderHeatmapSvg,
  renderKpiVisuals,
  renderPlannedActualCard,
  renderTimeOfDaySvg,
  renderWeekdayRhythmSvg,
  renderWeeklyBaseline
} from './insights-charts';
import type { GoalAllocKey, AccentToken, InsightsResult, IsoDateKey } from '../types/index';

function renderRecentReflections(): void {
  const body = byId('ins-reflections-body');
  const titleEl = byId('ins-reflections-title');
  titleEl.textContent = `Recent Reflections (${insightsChartCache.recentHeadlines.length})`;
  if (insightsChartCache.recentHeadlines.length === 0) {
    body.replaceChildren(
      el('div', { className: 'ins-empty' }, "No 1-line Day Headlines written yet. Add one at the bottom of Today's Dayline in Focus or on any day in Plan.")
    );
    return;
  }
  body.replaceChildren(...insightsChartCache.recentHeadlines.map((r) =>
    el('button', {
      type: 'button',
      className: 'ref-row col',
      dataset: { openPlanDate: r.key },
      title: `Open ${formatDateNice(r.key, true)} in Plan`
    },
      el('div', { className: 'between' },
        el('span', { className: 'mono txt-xs fw-600' }, formatDateNice(r.key, true)),
        el('span', { className: 'mono txt-xs ' + (r.floorMet ? 'txt-sage fw-600' : 'muted') },
          `${r.isRestDay ? 'Rest Day' : (r.floorUnit === 'minutes' ? formatFloorRatio(r.done, r.floor, 'minutes') : `${r.blocks}/${r.floor}b`)}${r.floorUnit === 'minutes' ? '' : ` · ${formatDurationCompact(r.minutes)}`}${r.avgRating !== null ? ` · ${r.avgRating}/5` : ''}`)
      ),
      el('span', { className: 'ref-text' }, r.headline)
    )
  ));
}

export function updateHeatmapSelection(key: IsoDateKey): void {
  const d = insightsChartCache.heatmapMap.get(key);
  if (!d) return;
  byId('ins-heat-readout').textContent = formatHeatDaySummary(d);
  setData(byId('btn-ins-open-plan'), 'openPlanDate', key);
  const wrap = byId('ins-heatmap-wrap');
  wrap.querySelectorAll('.heat-selected').forEach((n) => {
    n.classList.remove('heat-selected');
    n.setAttribute('aria-pressed', 'false');
  });
  const cells = Array.from(wrap.querySelectorAll<HTMLElement>('[data-heat-key]'));
  const selIdx = cells.findIndex((n) => getData(n, 'heatKey') === key);
  if (selIdx >= 0) {
    const selCell = cells[selIdx];
    if (selCell) {
      selCell.classList.add('heat-selected');
      selCell.setAttribute('aria-pressed', 'true');
      setRovingFocus(cells, selIdx, false);
    }
  }
}

function renderInsBars<T extends { minutes: number }>(
  container: HTMLElement,
  rows: readonly T[],
  denom: number,
  labelFn: (r: T) => string,
  toneFn: (r: T) => string,
  valFn: (r: T, pct: number) => string,
  accentFn: ((r: T) => AccentToken | null) | null = null
): void {
  container.replaceChildren(...rows.map((r) => {
    const pct = Math.round((r.minutes / denom) * 100);
    const lbl = labelFn(r);
    const tone = toneFn(r);
    const acc = accentFn ? accentFn(r) : null;
    const fill = el('div', { className: 'ins-bar-fill' + (tone ? ` ${tone}` : '') });
    fill.style.width = `${Math.max(pct, r.minutes > 0 ? 3 : 0)}%`;
    return el('div', { className: 'ins-bar-item col', dataset: acc ? { accent: acc } : null },
      el('div', { className: 'between' },
        el('span', { className: 'ins-bar-label', title: lbl }, lbl),
        el('span', { className: 'ins-bar-val' }, valFn(r, pct))
      ),
      el('div', { className: 'ins-bar-track', 'aria-hidden': 'true' }, fill)
    );
  }));
}

export function renderDomainAllocCard(data: InsightsResult): void {
  const activeScope = insightsUi.domainScope === 'active';
  setActiveTab('ins-dom-scope-active', activeScope, 'aria-pressed');
  setActiveTab('ins-dom-scope-all', !activeScope, 'aria-pressed');

  const domList = activeScope ? data.domainAlloc.filter((d) => d.goalId === data.activeGoal.id) : data.domainAlloc;
  const domBars = byId('ins-domain-bars');
  const domCallout = byId('ins-domain-callout');
  const topDom = domList[0];
  if (!topDom) {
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
    return;
  }
  const denom = Math.max(1, domList.reduce((acc, d) => acc + d.minutes, 0));
  const activeAccent = sanitizeAccentToken(data.activeGoal.accentToken, data.activeGoal.kind);
  renderInsBars(
    domBars, domList.slice(0, 10), denom,
    (d) => activeScope ? d.name : `${d.name} · ${d.goalName}`,
    () => 'is-accent',
    (d, pct) => `${formatDurationCompact(d.minutes)} · ${d.blocks > 0 ? `${d.blocks}b` : 'partial'} (${pct}%)${d.avgRating !== null ? ` · ${d.avgRating}/5` : ''}`,
    (d) => {
      if (activeScope) return activeAccent;
      const g = d.goalId ? findGoalById(d.goalId, state) : null;
      return g ? sanitizeAccentToken(g.accentToken, g.kind) : 'sage';
    }
  );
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

export function renderHeatmapCard(data: InsightsResult): void {
  byId('ins-heat-title').textContent = `${data.heatSpan}-Day Consistency Heatmap`;
  setActiveTab('ins-heat-30', data.heatSpan === 30, 'aria-pressed');
  setActiveTab('ins-heat-90', data.heatSpan === 90, 'aria-pressed');
  byId('ins-heat-summary').textContent = `${data.heatFloorsMet}/${data.heatSpan} floors`;
  renderHeatmapSvg(data);
  renderRecentReflections();
}

export function renderRhythmCard(data: InsightsResult): void {
  const isWeek = insightsUi.rhythmTab === 'weekday';
  setActiveTab('ins-rhy-hour', !isWeek, 'aria-pressed');
  setActiveTab('ins-rhy-week', isWeek, 'aria-pressed');
  byId('ins-rhy-legend-hour').hidden = isWeek;
  byId('ins-rhy-legend-week').hidden = !isWeek;
  byId('ins-rhy-sub').textContent = isWeek
    ? 'Average daily minutes by weekday — tune your Weekly Rhythm in Settings from real data.'
    : getVoiceCopy(state.config.voice).insRhyHourSub;
  if (isWeek) renderWeekdayRhythmSvg(data);
  else renderTimeOfDaySvg(data);
}

export function renderInsightsView(): void {
  if (shellUi.activeView !== 'insights') return;
  clearViewDirty('insights');
  if (storage.getMode() === 'idb' && !storage.isAllDaysHydrated()) {
    void storage.ensureAllDaysHydrated();
  }
  const data = computeInsights(state, insightsUi.range, activeDateKey, insightsUi.heatSpan);

  // Timeframe tabs & caption
  byId('ins-range-tabs').querySelectorAll<HTMLButtonElement>('[data-ins-range]').forEach((btn) => setActiveTab(btn, getData(btn, 'insRange') === insightsUi.range, 'aria-pressed'));
  const rangeLabel = insightsUi.range === 'all'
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
  const mixParts: string[] = [];
  if (data.sourceMix.timer.count > 0) mixParts.push(`${data.sourceMix.timer.count} timed`);
  if (data.sourceMix.manual.count > 0) mixParts.push(`${data.sourceMix.manual.count} manual`);
  const vc = getVoiceCopy(state.config.voice);
  if (data.sourceMix.recovery.count > 0) mixParts.push(`${data.sourceMix.recovery.count} ${vc.insKpiRecShort}`);
  if (data.partialCount > 0) mixParts.push(`${data.partialCount} partial`);
  byId('ins-stat-blocks-sub').textContent = mixParts.length > 0
    ? mixParts.join(' · ') + (data.totalRecoveryWins > 0 ? vc.insKpiWinSuffix(data.totalRecoveryWins) : '')
    : vc.insKpiWinEmpty(data.totalRecoveryWins);
  byId('ins-stat-floor').textContent = data.floorHitPct !== null ? `${data.floorHitPct}%` : '—';
  const fDen = data.floorTargetDays ?? data.engagedDays;
  byId('ins-stat-floor-sub').textContent = `${data.floorMetDays}/${fDen} active ${fDen === 1 ? 'day' : 'days'}`;
  byId('ins-stat-streak').textContent = `${data.currentStreak}d`;
  byId('ins-stat-streak-sub').textContent = `Best floor streak: ${data.bestStreak}d`;
  renderKpiVisuals(data);

  // 1B. Weekly Floor/Minutes Recap + 14-Day Usual Baseline Band + Focus Quality Breakdown
  renderWeeklyBaseline(data);
  renderFocusQuality(data);

  // 2A & 2B. Allocation Breakdown (Goal/Track + Focus Domain via shared bar builder)
  const goalBars = byId('ins-goal-bars');
  const goalCallout = byId('ins-goal-callout');
  byId('ins-goal-pill').textContent = `${data.goalAlloc.length} ${data.goalAlloc.length === 1 ? 'target' : 'targets'}`;
  if (data.goalAlloc.length === 0) {
    goalBars.replaceChildren(el('div', { className: 'ins-empty ins-empty-fill' }, 'No focus blocks logged in this timeframe yet.'));
    goalCallout.hidden = true;
  } else {
    const denom = Math.max(1, data.sessionMinsTotal);
    const activeFocusIds = new Set<GoalAllocKey>(getActiveFocusGoalIds(state));
    renderInsBars(
      goalBars, data.goalAlloc, denom,
      (g) => g.id === data.activeGoal.id
        ? `${g.name} (Active)`
        : (activeFocusIds.has(g.id) ? `${g.name} (${g.kind === 'track' ? 'Companion' : 'Primary'})` : g.name),
      (g) => !activeFocusIds.has(g.id) ? 'is-muted' : 'is-accent',
      (g, pct) => `${formatDurationCompact(g.minutes)} · ${g.blocks > 0 ? `${g.blocks}b` : 'partial'} (${pct}%)`,
      (g) => activeFocusIds.has(g.id) ? (g.accentToken || (g.kind === 'track' ? 'slate' : 'sage')) : null
    );
    const activeFocusMins = data.goalAlloc.reduce((acc, g) => acc + (activeFocusIds.has(g.id) ? g.minutes : 0), 0);
    const activePct = Math.round((activeFocusMins / denom) * 100);
    const hasMultipleActive = activeFocusIds.size > 1;
    const focusLabel = hasMultipleActive ? 'Active goal + companions' : data.activeGoal.name;
    if (activePct < 55) {
      goalCallout.hidden = false;
      goalCallout.className = 'ins-callout is-terra';
      goalCallout.textContent = activePct === 0
        ? vc.insDriftZero(focusLabel, formatDurationCompact(data.sessionMinsTotal))
        : vc.insDriftPart(focusLabel, activePct);
    } else if (activeFocusMins > 0) {
      goalCallout.hidden = false;
      goalCallout.className = (!hasMultipleActive && data.activeGoal.kind === 'track') ? 'ins-callout is-track' : 'ins-callout is-sage';
      goalCallout.textContent = `${focusLabel} ${hasMultipleActive ? 'account' : 'accounts'} for ${activePct}% of your logged focus time.`;
    } else {
      goalCallout.hidden = true;
    }
  }

  renderDomainAllocCard(data);

  // 3. 30/90-Day Consistency Heatmap + Day Inspector
  renderHeatmapCard(data);

  // 4A. Focus Rhythm (By Hour | Mon-Sun)
  renderRhythmCard(data);

  // 4B. Domain Attention / Staleness Radar
  byId('ins-stale-sub').textContent = vc.insRadarSub(data.activeGoal.name, STALE_THRESHOLD_DAYS);
  const staleCount = data.staleness.filter((d) => d.isStale).length;
  const unstartedCount = data.staleness.filter((d) => d.isUnstarted).length;
  const stalePill = byId('ins-stale-pill');
  if (staleCount > 0) {
    stalePill.textContent = vc.insRadarWaiting(staleCount);
    stalePill.className = 'count-pill count-pill-terra';
  } else if (unstartedCount > 0) {
    stalePill.textContent = `${unstartedCount} new`;
    stalePill.className = 'count-pill';
  } else {
    stalePill.textContent = vc.insRadarAllOk;
    stalePill.className = 'count-pill count-pill-sage';
  }

  const readOnly = storage.getMode() === 'readonly';
  const activeDomId = state.workspace.activeDomainId;
  byId('ins-stale-list').replaceChildren(...data.staleness.map((d) => {
    const recency = d.isUnstarted
      ? 'Not started yet'
      : (d.daysAgo === 0 ? 'Focused today' : (d.daysAgo === 1 ? 'Yesterday' : `${d.daysAgo}d ago · ${d.lastKey ? formatDateNice(d.lastKey, false) : ''}`));
    return el('div', { className: 'stale-row between' + (d.isStale ? ' is-stale' : '') },
      el('div', { className: 'min-w-0 flex-1' },
        el('div', { className: 'row gap-xs' },
          el('span', { className: 'stale-name', title: d.name }, d.name),
          d.isUnstarted && el('span', { className: 'tag-pill tag-new' }, 'New')
        ),
        el('div', { className: 'stale-meta' }, getRailModules(state).posture ? `${recency} · ${d.defaultPosture === 'standing' ? 'Standing' : 'Seated'}` : recency)
      ),
      el('button', {
        type: 'button',
        className: d.isStale ? 'btn-terra-soft btn-xs' : 'btn-xs',
        disabled: readOnly && d.id !== activeDomId,
        dataset: { insFocusDomain: d.id }
      }, 'Focus')
    );
  }));

  // 4B. Planned vs. Actual Rhythm Calibration
  renderPlannedActualCard(data);

  // 5. Habit-to-Output Correlations
  renderCorrelations(data);
}
