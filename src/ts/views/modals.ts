/* =========================================================================
 * 5B-2. SETTINGS, FLOOR RHYTHM/SEASONS, DATA VAULT & MANUAL QUICK-LOG MODALS
 * ========================================================================= */
import {
  DAY_MODES,
  DAY_MODE_META,
  DAY_RHYTHM_PRESETS,
  DEFAULT_FLOOR_MODES,
  DEFAULT_RHYTHM_WEEK,
  DESIGN_CRAFT_KEYS,
  MANUAL_DUR_PRESETS,
  MAX_DAY_CUTOFF_MIN,
  MAX_FRICTION_RULES,
  MAX_REST_ACTIVITIES,
  MAX_RHYTHM_SEASONS,
  TEXT_SCALES,
  WEEKDAYS,
  getVoiceCopy
} from '../core/constants';
import {
  clampInt,
  formatBackupFreshness,
  formatDateNice,
  formatDayWindowSpan,
  formatDurationCompact,
  formatFloorOffset,
  formatFloorTargetLabel,
  formatFloorValue,
  formatLogicalClock,
  formatMinAsClock,
  isOneOf,
  isValidIsoDate
} from '../core/utils';
import {
  buildRatingPills,
  byId,
  byIdOrNull,
  byIdOrNullAs,
  el,
  getData,
  modalDom,
  setData
} from '../core/dom';
import {
  createDefaultRhythmProfile,
  getDesignCraft,
  getFrictionRules,
  getRailModules,
  getRestActivities,
  sanitizeDayCutoff,
  sanitizeDayWindow,
  sanitizeFloorUnit,
  sanitizeModeCalc,
  sanitizeRailState,
  sanitizeTextScale,
  snapFloorVal
} from '../core/schema';
import {
  activeDateKey,
  state
} from '../core/store';
import {
  computeScheduledModeFloor,
  findRhythmSeasonForDate,
  getActiveDomains,
  getActiveGoal
} from '../core/selectors';
import {
  noteRepo,
  storage
} from '../storage/engine';
import {
  dataUi,
  getSeasonDraftProfile,
  mlUi,
  settingsUi
} from '../runtime/state';
import type {
  DayMode,
  DeepReadonly,
  DomTemplateId,
  FloorUnit,
  ModalId,
  ModalMountHooks,
  RailModules,
  ReadonlyRhythmProfile,
  RhythmWeek
} from '../types/index';

const settingsDom = modalDom('settings-modal');
const dataDom = modalDom('data-modal');
const mlDom = modalDom('manual-log-modal');

const MODAL_TEMPLATE_IDS: Record<ModalId, DomTemplateId> = {
  'goal-manager-modal': 'tpl-modal-goal-manager',
  'notes-drawer': 'tpl-modal-notes',
  'manual-log-modal': 'tpl-modal-manual-log',
  'data-modal': 'tpl-modal-data',
  'recovery-modal': 'tpl-modal-recovery',
  'settings-modal': 'tpl-modal-settings'
};

const mountedModals = new Set<ModalId>();
const wiredModals = new Set<ModalId>();
let modalMountHooks: ModalMountHooks | null = null;

export function registerModalMountHooks(hooks: ModalMountHooks): void {
  modalMountHooks = hooks;
}

export function isModalMounted(id: ModalId): boolean {
  return mountedModals.has(id);
}

const MODAL_IDS_ALL: readonly ModalId[] = [
  'goal-manager-modal',
  'notes-drawer',
  'manual-log-modal',
  'data-modal',
  'recovery-modal',
  'settings-modal'
];

export function resetMountedModals(): void {
  modalMountHooks?.teardownModalEvents();
  for (const id of MODAL_IDS_ALL) {
    const modal = byIdOrNull(id);
    if (!modal) continue;
    modal.hidden = true;
    const tpl = byIdOrNullAs(MODAL_TEMPLATE_IDS[id], HTMLTemplateElement);
    for (const child of Array.from(modal.children)) {
      if (child !== tpl && child.tagName !== 'TEMPLATE') child.remove();
    }
  }
  const notesBtn = byIdOrNull('btn-open-notes');
  if (notesBtn) {
    notesBtn.setAttribute('aria-expanded', 'false');
    notesBtn.classList.remove('is-on');
  }
  document.body.classList.remove('modal-open');
  mountedModals.clear();
  wiredModals.clear();
}

export function ensureModalMounted(id: ModalId): boolean {
  if (mountedModals.has(id)) return false;
  const modal = byId(id);
  const tpl = byIdOrNullAs(MODAL_TEMPLATE_IDS[id], HTMLTemplateElement);
  if (tpl) {
    modal.append(tpl.content.cloneNode(true));
  }
  mountedModals.add(id);
  if (modalMountHooks) {
    modalMountHooks.applyVoiceCopy(modal);
    if (!wiredModals.has(id)) {
      wiredModals.add(id);
      modalMountHooks.wireModalEventsOnce(id);
    }
  }
  return true;
}

function buildFloorModeRows(profile: ReadonlyRhythmProfile, unit: FloorUnit, readOnly: boolean): HTMLDivElement[] {
  const u = sanitizeFloorUnit(unit);
  const isRel = profile.modeCalc === 'relative';
  const fMin = clampInt(state.config.focusMin, 1, 180, 25);
  const step = u === 'minutes' ? 15 : 1;
  const maxVal = u === 'minutes' ? 720 : 16;
  const minStd = u === 'minutes' ? 15 : 1;
  const stdVal = snapFloorVal(profile.modes?.standard, u, minStd, DEFAULT_FLOOR_MODES[u].standard);
  const minLightOff = Math.max(u === 'minutes' ? -360 : -15, -stdVal);
  const maxSprintOff = Math.min(u === 'minutes' ? 360 : 15, maxVal - stdVal);
  const order: readonly DayMode[] = ['rest', 'light', 'standard', 'sprint'];

  return order.map((modeKey) => {
    const meta = DAY_MODE_META[modeKey];
    const isOffset = isRel && (modeKey === 'light' || modeKey === 'sprint');
    const rawVal = (isOffset && (modeKey === 'light' || modeKey === 'sprint'))
      ? profile.offsets[modeKey]
      : profile.modes[modeKey];
    const resolved = computeScheduledModeFloor(profile, u, modeKey);
    const atMin = isOffset
      ? (modeKey === 'light' ? rawVal <= minLightOff : rawVal <= 0)
      : (modeKey === 'standard' || modeKey === 'sprint' ? rawVal <= minStd : rawVal <= 0);
    const atMax = isOffset
      ? (modeKey === 'light' ? rawVal >= 0 : rawVal >= maxSprintOff)
      : rawVal >= maxVal;
    const valTxt = isOffset ? formatFloorOffset(rawVal, u) : formatFloorValue(rawVal, u);
    const durHint = u === 'blocks' ? (resolved > 0 ? `~${formatDurationCompact(resolved * fMin)} at ${fMin}m` : '0m · guilt-free') : (resolved > 0 ? 'daily target' : 'guilt-free');
    const subTxt = isOffset
      ? `= ${formatFloorTargetLabel(resolved, u)}${u === 'blocks' && resolved > 0 ? ` (~${formatDurationCompact(resolved * fMin)})` : ''}`
      : durHint;
    return el('div', { className: 'fr-mode-card' },
      el('div', { className: 'fr-mode-meta' },
        el('span', { className: 'fr-mode-name' }, `${meta.glyph} ${meta.label}`),
        el('span', { className: 'fr-mode-sub mono' }, subTxt)
      ),
      el('div', { className: 'fr-ctrl' },
        el('button', { type: 'button', className: 'fr-step', disabled: readOnly || atMin, dataset: { floorModeStep: modeKey, floorStepDelta: String(-step) }, 'aria-label': `Decrease ${meta.label} floor` }, '−'),
        el('span', { className: 'fr-val mono' }, valTxt),
        el('button', { type: 'button', className: 'fr-step', disabled: readOnly || atMax, dataset: { floorModeStep: modeKey, floorStepDelta: String(step) }, 'aria-label': `Increase ${meta.label} floor` }, '+')
      )
    );
  });
}

function buildWeekRhythmChips(weekMap: DeepReadonly<RhythmWeek>, readOnly: boolean): HTMLButtonElement[] {
  const modeClsMap: Record<DayMode, string> = { standard: '', light: ' is-light', sprint: ' is-sprint', rest: ' is-rest' };
  return WEEKDAYS.map((wd) => {
    const raw = weekMap?.[wd.key];
    const m: DayMode = isOneOf(DAY_MODES, raw) ? raw : 'standard';
    const meta = DAY_MODE_META[m];
    return el('button', {
      type: 'button',
      className: `fr-day-chip${modeClsMap[m] || ''}`,
      disabled: readOnly,
      dataset: { floorWeekDay: wd.key },
      'aria-label': `${wd.name}: ${meta.label} — tap to cycle mode`,
      title: `${wd.name}: ${meta.label} (tap to cycle)`
    },
      el('span', { className: 'fr-day-dow' }, wd.short),
      el('span', { className: 'fr-day-mode mono' }, `${meta.glyph} ${meta.short}`)
    );
  });
}

function replaceRhythmGridPreservingFocus(host: HTMLElement, nodes: readonly HTMLElement[]): void {
  const active = document.activeElement;
  const activeEl = (active instanceof HTMLElement && host && typeof host.contains === 'function' && host.contains(active))
    ? active
    : null;
  const modeStep = activeEl ? getData(activeEl, 'floorModeStep') : null;
  const stepDelta = activeEl ? getData(activeEl, 'floorStepDelta') : null;
  const weekDay = activeEl ? getData(activeEl, 'floorWeekDay') : null;
  host.replaceChildren(...nodes);
  if (!activeEl) return;
  const isEnabledBtn = (node: Element | null): node is HTMLButtonElement => node instanceof HTMLButtonElement && !node.disabled;
  let nextTarget: HTMLButtonElement | null = null;
  if (modeStep) {
    const exact = (stepDelta !== null && stepDelta !== undefined)
      ? host.querySelector(`[data-floor-mode-step="${modeStep}"][data-floor-step-delta="${stepDelta}"]`)
      : null;
    nextTarget = isEnabledBtn(exact)
      ? exact
      : (Array.from(host.querySelectorAll(`[data-floor-mode-step="${modeStep}"]`)).find(isEnabledBtn) || null);
  } else if (weekDay) {
    const chip = host.querySelector(`[data-floor-week-day="${weekDay}"]`);
    if (isEnabledBtn(chip)) nextTarget = chip;
  }
  nextTarget?.focus();
}

function renderSettingsFloorAndSeasons(readOnly: boolean): void {
  const unit = sanitizeFloorUnit(state.config.floorUnit);
  const prof = state.config.defaultRhythm || createDefaultRhythmProfile(unit);
  const isMins = unit === 'minutes';
  const isRel = prof.modeCalc === 'relative';

  settingsDom.byId('settings-floor-unit-pill').textContent = `${isMins ? 'Minutes' : 'Blocks'} · ${isRel ? 'Relative' : 'Explicit'}`;
  settingsDom.setActiveTab('btn-floor-unit-blocks', !isMins, 'aria-pressed');
  settingsDom.setActiveTab('btn-floor-unit-minutes', isMins, 'aria-pressed');
  settingsDom.setActiveTab('btn-mode-calc-explicit', !isRel, 'aria-pressed');
  settingsDom.setActiveTab('btn-mode-calc-relative', isRel, 'aria-pressed');
  settingsDom.byButton('btn-floor-unit-blocks').disabled = readOnly;
  settingsDom.byButton('btn-floor-unit-minutes').disabled = readOnly;
  settingsDom.byButton('btn-mode-calc-explicit').disabled = readOnly;
  settingsDom.byButton('btn-mode-calc-relative').disabled = readOnly;

  replaceRhythmGridPreservingFocus(settingsDom.byId('settings-floor-modes-grid'), buildFloorModeRows(prof, unit, readOnly));

  const week = prof.week || DEFAULT_RHYTHM_WEEK;
  const hasCustomWeek = WEEKDAYS.some((wd) => week[wd.key] !== 'standard');
  const resetWkBtn = settingsDom.byButton('btn-reset-week-rhythm');
  resetWkBtn.hidden = !hasCustomWeek;
  resetWkBtn.disabled = readOnly;
  replaceRhythmGridPreservingFocus(settingsDom.byId('settings-week-rhythm-grid'), buildWeekRhythmChips(week, readOnly));

  const activeSeason = findRhythmSeasonForDate(state, activeDateKey);
  settingsDom.byId('settings-floor-summary').textContent = activeSeason
    ? `Active season "${activeSeason.name}" (${formatDateNice(activeSeason.startDate, false)}–${formatDateNice(activeSeason.endDate, false)}) overrides this default. Past logged days keep their locked floor.`
    : 'Tap any weekday to cycle Standard, Light, Rest, or Sprint. Past logged days keep their locked floor.';

  const seasons = Array.isArray(state.config.seasons) ? state.config.seasons : [];
  settingsDom.byId('settings-seasons-count').textContent = activeSeason
    ? `${seasons.length} · Active: ${activeSeason.name}`
    : `${seasons.length} ${seasons.length === 1 ? 'season' : 'seasons'}`;
  const seasonsOpen = Boolean(settingsUi.seasonsOpen);
  settingsDom.byId('btn-toggle-settings-seasons').setAttribute('aria-expanded', String(seasonsOpen));
  settingsDom.byId('settings-seasons-caret').textContent = seasonsOpen ? '▾' : '▸';
  settingsDom.byId('settings-seasons-body').hidden = !seasonsOpen;
  if (!seasonsOpen) return;

  settingsDom.byButton('btn-season-add').disabled = readOnly || seasons.length >= MAX_RHYTHM_SEASONS;
  const listHost = settingsDom.byId('settings-seasons-list');
  if (seasons.length === 0) {
    listHost.replaceChildren(el('p', { className: 'muted txt-xs m-0' }, 'No dated rhythm seasons yet. Add a season to shift your baseline for exam sprints or lighter recovery months.'));
  } else {
    listHost.replaceChildren(...seasons.map((sn) => {
      const isNow = activeSeason && activeSeason.id === sn.id;
      const isPast = sn.endDate < activeDateKey;
      const u = sanitizeFloorUnit(sn.unit);
      const stdV = computeScheduledModeFloor(sn, u, 'standard');
      const lgtV = computeScheduledModeFloor(sn, u, 'light');
      const sprV = computeScheduledModeFloor(sn, u, 'sprint');
      const rstV = computeScheduledModeFloor(sn, u, 'rest');
      const summaryLine = `${formatDateNice(sn.startDate, false)}–${formatDateNice(sn.endDate, false)} · Std ${formatFloorValue(stdV, u)} · Lgt ${formatFloorValue(lgtV, u)} · Spr ${formatFloorValue(sprV, u)} · Rest ${formatFloorValue(rstV, u)}`;
      return el('div', { className: 'settings-list-row cue-row between' },
        el('div', { className: 'min-w-0 flex-1 col gap-xs' },
          el('div', { className: 'row-wrap gap-xs' },
            el('span', { className: 'settings-row-text', title: sn.name }, sn.name),
            isNow && el('span', { className: 'season-badge' }, 'Active'),
            isPast && el('span', { className: 'muted txt-xs' }, 'Past')
          ),
          el('span', { className: 'muted txt-xs mono' }, summaryLine),
          sn.note && el('span', { className: 'muted txt-xs ritual-row-desc' }, sn.note)
        ),
        el('div', { className: 'row gap-xs cue-row-actions' },
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { seasonEdit: sn.id } }, 'Edit'),
          el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { seasonDel: sn.id }, 'aria-label': `Delete season ${sn.name}` }, '×')
        )
      );
    }));
  }

  const form = settingsDom.byId('settings-season-form');
  form.hidden = !settingsUi.seasonFormOpen;
  if (!settingsUi.seasonFormOpen) return;

  const isEdit = Boolean(settingsUi.editingSeasonId);
  settingsDom.byId('settings-season-form-title').textContent = isEdit ? 'Edit Rhythm Season' : 'New Rhythm Season';
  const saveSeasonBtn = settingsDom.byButton('btn-season-save');
  saveSeasonBtn.textContent = isEdit ? 'Save Season' : 'Add Season';
  saveSeasonBtn.disabled = readOnly;
  settingsDom.byButton('btn-season-clone').disabled = readOnly;
  settingsDom.byInput('season-name-input').readOnly = readOnly;
  settingsDom.byInput('season-start-input').disabled = readOnly;
  settingsDom.byInput('season-end-input').disabled = readOnly;
  settingsDom.byInput('season-note-input').readOnly = readOnly;

  const sUnit = sanitizeFloorUnit(settingsUi.seasonDraftUnit);
  const sCalc = sanitizeModeCalc(settingsUi.seasonDraftModeCalc);
  settingsDom.setActiveTab('btn-season-unit-blocks', sUnit === 'blocks', 'aria-pressed');
  settingsDom.setActiveTab('btn-season-unit-minutes', sUnit === 'minutes', 'aria-pressed');
  settingsDom.setActiveTab('btn-season-calc-explicit', sCalc === 'explicit', 'aria-pressed');
  settingsDom.setActiveTab('btn-season-calc-relative', sCalc === 'relative', 'aria-pressed');
  settingsDom.byButton('btn-season-unit-blocks').disabled = readOnly;
  settingsDom.byButton('btn-season-unit-minutes').disabled = readOnly;
  settingsDom.byButton('btn-season-calc-explicit').disabled = readOnly;
  settingsDom.byButton('btn-season-calc-relative').disabled = readOnly;

  const draftProf = getSeasonDraftProfile(sUnit);
  replaceRhythmGridPreservingFocus(settingsDom.byId('season-modes-grid'), buildFloorModeRows(draftProf, sUnit, readOnly));

  const wkChk = settingsDom.byInput('chk-season-custom-week');
  wkChk.checked = Boolean(settingsUi.seasonDraftCustomWeek);
  wkChk.disabled = readOnly;
  const wkGrid = settingsDom.byId('season-week-grid');
  wkGrid.hidden = !settingsUi.seasonDraftCustomWeek;
  if (settingsUi.seasonDraftCustomWeek) {
    replaceRhythmGridPreservingFocus(wkGrid, buildWeekRhythmChips(settingsUi.seasonDraftWeek || DEFAULT_RHYTHM_WEEK, readOnly));
  }
}

function renderSettingsDayWindow(readOnly: boolean): void {
  const cut = sanitizeDayCutoff(state.config.dayCutoffMin);
  const win = sanitizeDayWindow(state.config.dayWindow, cut);
  const matchedRhythm = DAY_RHYTHM_PRESETS.find((p) => (
    p.dayStartMin === win.dayStartMin && p.dayEndMin === win.dayEndMin && p.dayCutoffMin === cut
  ));
  settingsDom.byId('settings-day-span-pill').textContent = formatDayWindowSpan(win.dayStartMin, win.dayEndMin);
  settingsDom.byId('settings-day-presets').querySelectorAll<HTMLButtonElement>('[data-day-rhythm-preset]').forEach((btn) => {
    const act = Boolean(matchedRhythm && matchedRhythm.id === getData(btn, 'dayRhythmPreset'));
    btn.classList.toggle('is-active', act);
    btn.setAttribute('aria-pressed', String(act));
    btn.disabled = readOnly;
  });
  const startSel = settingsDom.bySelect('settings-day-start');
  const endSel = settingsDom.bySelect('settings-day-end');
  const cutSel = settingsDom.bySelect('settings-day-cutoff');
  const startHrMin = Math.floor(win.dayStartMin / 60) * 60;
  const maxAllowedEnd = 1440 + Math.min(MAX_DAY_CUTOFF_MIN, startHrMin);
  const endRangeKey = `${startHrMin}:${maxAllowedEnd}`;
  if (getData(endSel, 'rangeKey') !== endRangeKey) {
    setData(endSel, 'rangeKey', endRangeKey);
    const endOpts: HTMLOptionElement[] = [];
    for (let m = startHrMin + 60; m <= maxAllowedEnd; m += 60) {
      endOpts.push(el('option', { value: String(m) }, formatLogicalClock(m, m > 1440)));
    }
    endSel.replaceChildren(...endOpts);
  }
  startSel.value = String(startHrMin);
  endSel.value = String(Math.ceil(win.dayEndMin / 60) * 60);
  cutSel.value = String(Math.floor(cut / 60) * 60);
  startSel.disabled = readOnly;
  endSel.disabled = readOnly;
  cutSel.disabled = readOnly;
  settingsDom.byId('settings-day-summary').textContent = cut > 0
    ? `Dayline shows ${formatDayWindowSpan(win.dayStartMin, win.dayEndMin)}. Sessions before ${formatMinAsClock(cut)} count toward the previous day.`
    : `Dayline shows ${formatDayWindowSpan(win.dayStartMin, win.dayEndMin)} (auto-expands if you log outside). New day starts at midnight.`;
}

function renderSettingsTypographyAndCraft(readOnly: boolean): void {
  const scale = sanitizeTextScale(state.device.textScale);
  const scaleIdx = TEXT_SCALES.indexOf(scale);
  settingsDom.byButton('btn-text-scale-dec').disabled = readOnly || scaleIdx <= 0;
  settingsDom.byButton('btn-text-scale-inc').disabled = readOnly || scaleIdx >= TEXT_SCALES.length - 1;
  const resetScaleBtn = settingsDom.byButton('btn-text-scale-reset');
  resetScaleBtn.textContent = `${scale}%`;
  resetScaleBtn.disabled = readOnly || scale === 100;
  resetScaleBtn.classList.toggle('is-custom', scale !== 100);
  resetScaleBtn.title = scale === 100 ? 'Default text size (100%)' : `Text size ${scale}% — tap to reset to 100%`;
  resetScaleBtn.setAttribute('aria-label', scale === 100 ? 'Text size 100%' : `Text size ${scale}%, tap to reset to 100%`);

  const craft = getDesignCraft(state);
  const craftList = byIdOrNull('settings-craft-list');
  for (const k of DESIGN_CRAFT_KEYS) {
    const cb = craftList?.querySelector<HTMLInputElement>(`[data-craft-key="${k}"]`);
    if (!cb) continue;
    cb.checked = craft[k];
    cb.disabled = readOnly;
  }
}

function renderSettingsRitualsSection(readOnly: boolean): void {
  const rituals = getRestActivities(state);
  const ritualsCustom = Array.isArray(state.config.restActivities) && state.config.restActivities.length > 0;
  const ritualsAtCap = rituals.length >= MAX_REST_ACTIVITIES;
  settingsDom.byId('settings-rituals-count').textContent = `${rituals.length}/${MAX_REST_ACTIVITIES}${ritualsCustom ? ' · Custom' : ' · Default'}`;
  const ritualsOpen = Boolean(settingsUi.ritualsOpen);
  settingsDom.byId('btn-toggle-settings-rituals').setAttribute('aria-expanded', String(ritualsOpen));
  settingsDom.byId('settings-rituals-caret').textContent = ritualsOpen ? '▾' : '▸';
  settingsDom.byId('settings-rituals-body').hidden = !ritualsOpen;
  if (!ritualsOpen) return;

  const ritResetBtn = settingsDom.byButton('btn-rituals-reset-default');
  ritResetBtn.hidden = !ritualsCustom;
  ritResetBtn.disabled = readOnly;
  settingsDom.byButton('btn-rituals-add').disabled = readOnly || ritualsAtCap;
  const ritTitleInp = settingsDom.byInput('settings-ritual-add-title');
  const ritDescInp = settingsDom.byInput('settings-ritual-add-desc');
  ritTitleInp.disabled = ritualsAtCap;
  ritDescInp.disabled = ritualsAtCap;
  ritTitleInp.readOnly = readOnly;
  ritDescInp.readOnly = readOnly;

  settingsDom.byId('settings-rituals-list').replaceChildren(...rituals.map((r, idx) => {
    const editing = settingsUi.editingRestId === r.id;
    return el('div', { className: 'settings-list-row cue-row between' },
      editing
        ? el('div', { className: 'col gap-xs min-w-0 flex-1' },
            el('input', {
              type: 'text', className: 'text-field gm-domain-input', value: r.title, maxLength: 64,
              dataset: { ritualTitleInput: r.id }, 'aria-label': 'Edit rest ritual title'
            }),
            el('input', {
              type: 'text', className: 'text-field gm-domain-input', value: r.desc || '', maxLength: 160,
              placeholder: 'Optional 1-line cue…', dataset: { ritualDescInput: r.id }, 'aria-label': 'Edit rest ritual cue'
            })
          )
        : el('div', { className: 'min-w-0 flex-1 col gap-xs' },
            el('span', { className: 'settings-row-text', title: r.title }, r.title),
            r.desc && el('span', { className: 'muted txt-xs ritual-row-desc' }, r.desc)
          ),
      el('div', { className: 'row gap-xs cue-row-actions' },
        !editing && el('button', {
          type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || idx === 0,
          dataset: { ritualMove: r.id, ritualDir: '-1' }, 'aria-label': `Move "${r.title}" up`, title: 'Move up'
        }, '↑'),
        !editing && el('button', {
          type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || idx === rituals.length - 1,
          dataset: { ritualMove: r.id, ritualDir: '1' }, 'aria-label': `Move "${r.title}" down`, title: 'Move down'
        }, '↓'),
        editing
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', disabled: readOnly, dataset: { ritualSave: r.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { ritualEdit: r.id } }, 'Edit'),
        editing
          ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { ritualCancel: r.id } }, 'Cancel')
          : el('button', {
              type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || rituals.length <= 1,
              dataset: { ritualDel: r.id }, 'aria-label': `Remove "${r.title}"`,
              title: rituals.length <= 1 ? 'Keep at least 1 rest ritual' : 'Remove ritual'
            }, '×')
      )
    );
  }));
}

function renderSettingsCuesSection(mods: RailModules, readOnly: boolean): void {
  const rules = getFrictionRules(state);
  const isCustom = Array.isArray(state.config.frictionRules) && state.config.frictionRules.length > 0;
  const cuesAtCap = rules.length >= MAX_FRICTION_RULES;
  settingsDom.byId('settings-cues-count').textContent = `${rules.length}/${MAX_FRICTION_RULES}${isCustom ? ' · Custom' : ' · Default'}`;
  settingsDom.byId('settings-cues-hidden-note').hidden = mods.cues;
  const cuesOpen = mods.cues && Boolean(settingsUi.cuesOpen);
  const cuesToggleBtn = settingsDom.byButton('btn-toggle-settings-cues');
  cuesToggleBtn.disabled = !mods.cues;
  cuesToggleBtn.setAttribute('aria-expanded', String(cuesOpen));
  settingsDom.byId('settings-cues-caret').textContent = cuesOpen ? '▾' : '▸';
  settingsDom.byId('settings-cues-body').hidden = !cuesOpen;
  if (!cuesOpen) return;

  settingsDom.byButton('btn-cues-preset-calm').disabled = readOnly;
  settingsDom.byButton('btn-cues-preset-direct').disabled = readOnly;
  const cuesResetBtn = settingsDom.byButton('btn-cues-reset-default');
  cuesResetBtn.hidden = !isCustom;
  cuesResetBtn.disabled = readOnly;
  settingsDom.byButton('btn-cues-add').disabled = readOnly || cuesAtCap;
  const cueAddInp = settingsDom.byInput('settings-cue-add-input');
  cueAddInp.disabled = cuesAtCap;
  cueAddInp.readOnly = readOnly;

  settingsDom.byId('settings-cues-list').replaceChildren(...rules.map((r, idx) => {
    const editing = settingsUi.editingRuleId === r.id;
    return el('div', { className: 'settings-list-row cue-row between' },
      editing
        ? el('input', {
            type: 'text', className: 'text-field gm-domain-input flex-1', value: r.text, maxLength: 96,
            dataset: { cueInput: r.id }, 'aria-label': 'Edit daily cue text'
          })
        : el('span', { className: 'settings-row-text flex-1', title: r.text }, r.text),
      el('div', { className: 'row gap-xs cue-row-actions' },
        !editing && el('button', {
          type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || idx === 0,
          dataset: { cueMove: r.id, cueDir: '-1' }, 'aria-label': `Move "${r.text}" up`, title: 'Move up'
        }, '↑'),
        !editing && el('button', {
          type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || idx === rules.length - 1,
          dataset: { cueMove: r.id, cueDir: '1' }, 'aria-label': `Move "${r.text}" down`, title: 'Move down'
        }, '↓'),
        editing
          ? el('button', { type: 'button', className: 'btn-sage btn-xs', disabled: readOnly, dataset: { cueSave: r.id } }, 'Save')
          : el('button', { type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly, dataset: { cueEdit: r.id } }, 'Edit'),
        editing
          ? el('button', { type: 'button', className: 'btn-ghost btn-xs', dataset: { cueCancel: r.id } }, 'Cancel')
          : el('button', {
              type: 'button', className: 'btn-ghost btn-xs', disabled: readOnly || rules.length <= 1,
              dataset: { cueDel: r.id }, 'aria-label': `Remove "${r.text}"`,
              title: rules.length <= 1 ? 'Keep at least 1 checklist item' : 'Remove item'
            }, '×')
      )
    );
  }));
}

export function renderSettingsModal(): void {
  const modal = byId('settings-modal');
  if (modal.hidden) return;
  ensureModalMounted('settings-modal');

  const isPrefs = settingsUi.tab !== 'guide';
  settingsDom.setActiveTab('tab-settings-prefs', isPrefs);
  settingsDom.setActiveTab('tab-settings-guide', !isPrefs);
  settingsDom.byId('settings-panel-prefs').hidden = !isPrefs;
  settingsDom.byId('settings-panel-guide').hidden = isPrefs;
  if (!isPrefs) return;

  const readOnly = storage.getMode() === 'readonly';
  const isDirect = state.config.voice === 'direct';
  settingsDom.setActiveTab('btn-voice-calm', !isDirect, 'aria-pressed');
  settingsDom.setActiveTab('btn-voice-direct', isDirect, 'aria-pressed');
  settingsDom.byButton('btn-voice-calm').disabled = readOnly;
  settingsDom.byButton('btn-voice-direct').disabled = readOnly;
  settingsDom.byId('settings-voice-note').textContent = getVoiceCopy(state.config.voice).voiceNote;

  const mods = getRailModules(state);
  const anyMod = mods.posture || mods.cues || mods.sleep;
  const rs = sanitizeRailState(state.device.railState);
  settingsDom.setActiveTab('btn-rail-auto', rs === 'auto', 'aria-pressed');
  settingsDom.setActiveTab('btn-rail-open', rs === 'open', 'aria-pressed');
  settingsDom.setActiveTab('btn-rail-collapsed', rs === 'collapsed', 'aria-pressed');
  settingsDom.byButton('btn-rail-auto').disabled = readOnly || !anyMod;
  settingsDom.byButton('btn-rail-open').disabled = readOnly || !anyMod;
  settingsDom.byButton('btn-rail-collapsed').disabled = readOnly || !anyMod;
  settingsDom.byId('settings-rail-note').textContent = !anyMod
    ? 'All optional modules are off — only the compact restart bar is shown.'
    : (rs === 'auto'
        ? 'Auto: collapsed in Calm mode, open in Direct mode. Clicking Hide / Expand persists your choice.'
        : (rs === 'open'
            ? 'Panel stays open across reloads until collapsed.'
            : 'Panel stays collapsed beneath the centered stage until expanded.'));

  const chkPosture = settingsDom.byInput('chk-mod-posture');
  const chkCues = settingsDom.byInput('chk-mod-cues');
  const chkSleep = settingsDom.byInput('chk-mod-sleep');
  const chkRating = settingsDom.byInput('chk-rest-rating-prompt');
  chkPosture.checked = mods.posture;
  chkCues.checked = mods.cues;
  chkSleep.checked = mods.sleep;
  chkRating.checked = state.config.restRatingPrompt !== false;
  chkPosture.disabled = readOnly;
  chkCues.disabled = readOnly;
  chkSleep.disabled = readOnly;
  chkRating.disabled = readOnly;

  renderSettingsFloorAndSeasons(readOnly);
  renderSettingsDayWindow(readOnly);
  renderSettingsTypographyAndCraft(readOnly);
  renderSettingsRitualsSection(readOnly);
  renderSettingsCuesSection(mods, readOnly);
}

export function renderDataModal(): void {
  const modal = byIdOrNull('data-modal');
  if (!modal || modal.hidden) return;
  ensureModalMounted('data-modal');
  const readOnly = storage.getMode() === 'readonly';
  const st = storage.getStatus();
  const statusEl = byIdOrNull('data-storage-status');
  const rowEl = byIdOrNull('data-status-row');
  if (statusEl) statusEl.textContent = st.label;
  if (rowEl) rowEl.classList.toggle('is-warn', Boolean(st.warn));
  dataDom.byId('data-backup-freshness').textContent = formatBackupFreshness(state.local.lastBackupAt, activeDateKey, state.config.dayCutoffMin);
  const gCnt = state.goals.length;
  const dCnt = Object.keys(state.days || {}).length;
  const nCnt = noteRepo.listKeys().length;
  const cCnt = Object.keys(state.calendar || {}).length;
  const notesHydrated = storage.getMode() !== 'idb' || noteRepo.isIndexHydrated();
  const parts = [`${gCnt} ${gCnt === 1 ? 'goal' : 'goals'}`, `${dCnt}${storage.isAllDaysHydrated() ? '' : '+'} ${dCnt === 1 ? 'day' : 'days'}`, `${nCnt}${notesHydrated ? '' : '+'} ${nCnt === 1 ? 'note' : 'notes'}`];
  if (cCnt > 0) parts.push(`${cCnt} ${cCnt === 1 ? 'event' : 'events'}`);
  dataDom.byId('data-vault-summary').textContent = parts.join(' · ');

  dataDom.byButton('btn-import').disabled = readOnly;
  const pasteToggle = dataDom.byButton('btn-paste-json');
  const pasteDrawer = dataDom.byId('data-paste-drawer');
  const pasteOpen = Boolean(dataUi.pasteOpen) && !readOnly;
  pasteToggle.disabled = readOnly;
  pasteToggle.setAttribute('aria-expanded', String(pasteOpen));
  pasteToggle.textContent = pasteOpen ? 'Paste JSON ▴' : 'Paste JSON ▾';
  pasteDrawer.hidden = !pasteOpen;
  dataDom.byButton('btn-paste-backup-apply').disabled = readOnly;
}

export function syncManualLogControls(readOnly = storage.getMode() === 'readonly'): void {
  if (!isModalMounted('manual-log-modal')) return;
  const presetsHost = mlDom.byId('ml-dur-presets');
  if (presetsHost.childElementCount !== MANUAL_DUR_PRESETS.length) {
    presetsHost.replaceChildren(...MANUAL_DUR_PRESETS.map((m) =>
      el('button', { type: 'button', className: 'preset-btn', disabled: readOnly, dataset: { mlPresetMin: String(m) } }, `${m}m`)
    ));
  }
  presetsHost.querySelectorAll<HTMLButtonElement>('[data-ml-preset-min]').forEach((btn) => {
    btn.classList.toggle('is-active', Number(getData(btn, 'mlPresetMin')) === mlUi.minutes);
    btn.disabled = readOnly;
  });

  const minInp = mlDom.byInput('ml-minutes');
  minInp.readOnly = readOnly;
  if (document.activeElement !== minInp) minInp.value = String(mlUi.minutes);
  mlDom.byInput('ml-intent').readOnly = readOnly;
  mlDom.byInput('ml-time').disabled = readOnly;
  mlDom.byButton('btn-ml-save').disabled = readOnly;

  mlDom.byId('ml-posture-group').hidden = !getRailModules(state).posture;
  const seated = mlUi.posture === 'seated';
  mlDom.setActiveTab('ml-posture-seated', seated, 'aria-pressed');
  mlDom.setActiveTab('ml-posture-standing', !seated, 'aria-pressed');
  mlDom.byButton('ml-posture-seated').disabled = readOnly;
  mlDom.byButton('ml-posture-standing').disabled = readOnly;

  const ratingHost = mlDom.byId('ml-rating-pills');
  if (ratingHost.childElementCount !== 5) {
    ratingHost.replaceChildren(...buildRatingPills(mlUi.rating, 'mlRating', {}, readOnly));
  } else {
    ratingHost.querySelectorAll<HTMLButtonElement>('[data-ml-rating]').forEach((btn) => {
      const n = Number(getData(btn, 'mlRating'));
      const isSel = mlUi.rating === n;
      btn.classList.toggle('is-active', isSel);
      btn.setAttribute('aria-pressed', String(isSel));
      btn.disabled = readOnly;
      btn.title = isSel ? `Rated ${n}/5 (tap to clear)` : `Rate focus quality ${n} of 5`;
    });
  }
}

export function renderManualLogModal(): void {
  if (byId('manual-log-modal').hidden) return;
  ensureModalMounted('manual-log-modal');
  const readOnly = storage.getMode() === 'readonly';
  const targetDate = isValidIsoDate(mlUi.dateKey) ? mlUi.dateKey : activeDateKey;
  mlDom.byId('manual-log-modal-title').textContent = targetDate === activeDateKey
    ? 'Manual Quick-Log'
    : `Manual Quick-Log · ${formatDateNice(targetDate, true)}`;

  const selectableGoals = [
    ...state.goals.filter((g) => g.status === 'active'),
    ...state.goals.filter((g) => g.status === 'planned' || g.status === 'paused')
  ];
  const chosenGoal = selectableGoals.find((g) => g.id === mlUi.goalId) || getActiveGoal();
  const openDomains = getActiveDomains(chosenGoal);
  const chosenDom = openDomains.find((d) => d.id === mlUi.domainId) || openDomains[0];

  const sel = mlDom.bySelect('ml-goal-select');
  sel.disabled = readOnly;
  const goalOpts = selectableGoals.map((g) => ({
    id: g.id,
    label: `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'paused' ? ' (Paused)' : ' (Planned)')}`
  }));
  const goalSig = goalOpts.map((item) => `${item.id}:${item.label}`).join('|');
  if (sel.childElementCount === 0 || getData(sel, 'mlGoalSig') !== goalSig) {
    sel.replaceChildren(...goalOpts.map((item) => el('option', { value: item.id }, item.label)));
    setData(sel, 'mlGoalSig', goalSig);
  }
  if (sel.value !== chosenGoal.id) sel.value = chosenGoal.id;

  const domHost = mlDom.byId('ml-domain-chips');
  const domSig = openDomains.map((d) => `${d.id}:${d.name}`).join('|');
  if (domHost.childElementCount === 0 || getData(domHost, 'mlDomSig') !== domSig) {
    domHost.replaceChildren(...openDomains.map((d) =>
      el('button', { type: 'button', className: 'chip', disabled: readOnly, dataset: { mlDomainId: d.id } }, d.name)
    ));
    setData(domHost, 'mlDomSig', domSig);
  }
  domHost.querySelectorAll<HTMLButtonElement>('[data-ml-domain-id]').forEach((btn) => {
    const active = Boolean(chosenDom && getData(btn, 'mlDomainId') === chosenDom.id);
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.disabled = readOnly;
  });

  syncManualLogControls(readOnly);
}
