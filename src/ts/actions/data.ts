/* =========================================================================
 * 6C. DATA VAULT, CSV/JSON/DIAGNOSTICS EXPORTS, BACKUPS & PROFILE CONTAINER
 * ========================================================================= */
import { APP_VERSION, SCHEMA_VERSION, getVoiceCopy } from '../core/constants';
import {
  clampInt,
  formatCsvCell,
  formatTimeFromTs,
  isRecord,
  isValidIsoDate,
  typedEntries,
  typedKeys,
  typedValues
} from '../core/utils';
import {
  byId,
  byIdOrNull,
  byTextArea,
  copyTextToClipboard,
  downloadFile
} from '../core/dom';
import {
  cloneCalendarEvent,
  cloneGoals,
  getFrictionRules,
  sanitizeDevicePrefs,
  sanitizeNotes,
  sanitizeState
} from '../core/schema';
import { resolveBlockLabels, state } from '../core/store';
import { getDaySummary, getInscribedFocusBlocks, resolveDayRhythm } from '../core/selectors';
import { isDayEngaged } from '../core/analytics';
import {
  createStorageScope,
  isProfileActiveInOtherTab,
  readProfileRegistry,
  registerProfileEntry,
  removeProfileEntry,
  renameProfileEntry,
  resolveExplicitProfileId,
  setActiveProfileId,
  storageScope
} from '../storage/scope';
import {
  extractDay,
  extractDevicePrefs,
  extractMetaConfig,
  extractMetaLocal,
  extractMetaWorkspace,
  readDevicePrefs
} from '../storage/idb';
import { noteRepo, storage } from '../storage/engine';
import {
  checkMidnightRollover,
  dataUi,
  getActiveDateKey,
  resetEphemeralUiForBackup,
  setDataUiState,
  showToast,
  syncAppNav
} from '../runtime/state';
import { getAppRuntime } from '../runtime/container';
import { clearLiveTimer, resetTimer, syncOrRestoreTimerAfterHydrate } from '../timer/engine';
import { ensureModalMounted, renderDataModal } from '../views/modals';
import { renderAll } from '../views/shell';
import {
  MODAL_IDS,
  clearPendingDayHeadline,
  clearPendingRemoteSync,
  closeModal,
  ensureWritable,
  flushPendingDayHeadline,
  openModal
} from './focus';
import type {
  AppProfileContainer,
  BackupPayloadV6,
  CalendarMap,
  DiagnosticsSnapshot,
  NotesMap,
  PersistedDaysMap,
  ReadonlyWorkspaceState
} from '../types/index';

export function openDataModal(openPaste = false): void {
  ensureModalMounted('data-modal');
  const curMode = storage.getMode();
  setDataUiState({ pasteOpen: Boolean(openPaste) && curMode !== 'readonly' && curMode !== 'init' });
  byTextArea('input-paste-backup').value = '';
  openModal('data-modal', dataUi.pasteOpen ? '#input-paste-backup' : '#btn-export', renderDataModal);
  if (storage.getMode() === 'idb' && !noteRepo.isIndexHydrated()) void noteRepo.ensureIndex();
}

export function toggleDataPasteDrawer(forceState: boolean | null = null): boolean {
  const next = typeof forceState === 'boolean' ? forceState : !dataUi.pasteOpen;
  if (next && !ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  if (next) ensureModalMounted('data-modal');
  setDataUiState({ pasteOpen: next });
  if (next) byTextArea('input-paste-backup').value = '';
  if (next || !byId('data-modal').hidden) renderDataModal();
  if (next) byIdOrNull('input-paste-backup')?.focus();
  else if (!byId('data-modal').hidden) byIdOrNull('btn-paste-json')?.focus();
  return next;
}

export function triggerBackupImportFile(): void {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return;
  byId('input-import-file').click();
}

export function buildCsvExport(s: ReadonlyWorkspaceState): { csv: string; count: number } {
  const rows: Array<Array<string | number>> = [[
    'date', 'time', 'goal', 'kind', 'domain', 'intent', 'minutes',
    'posture', 'source', 'rating_1to5', 'day_blocks', 'day_floor', 'day_floor_unit',
    'day_minutes', 'nap_free', 'recovery_wins', 'day_headline'
  ]];
  const dayKeys = typedKeys(s.days).filter(isValidIsoDate).sort();
  const validRuleIds = new Set(getFrictionRules(s).map((r) => r.id));
  for (const k of dayKeys) {
    const d = s.days[k];
    if (!d) continue;
    const sum = getDaySummary(d);
    const rhythm = resolveDayRhythm(s, k, d);
    const base: Array<string | number> = [
      sum.blocks, rhythm.floor, rhythm.unit, sum.focusMinutes,
      d.napFree === false ? 'no' : 'yes', sum.recoveryWins, d.headline || ''
    ];
    const blocks = getInscribedFocusBlocks(d).sort((a, b) => ((a.startAt || a.endAt || 0) - (b.startAt || b.endAt || 0)));
    if (blocks.length === 0) {
      if (isDayEngaged(d, validRuleIds)) rows.push([k, '', '', '', '', '', '', '', '', '', ...base]);
    } else {
      for (const blk of blocks) {
        const labels = resolveBlockLabels(blk, s);
        rows.push([
          k, formatTimeFromTs(blk.startAt || blk.endAt), labels.goalName, labels.goalKind,
          labels.domainName, blk.intent || '', blk.actualMin || 0, blk.posture || 'seated',
          blk.source || 'timer', blk.rating ?? '', ...base
        ]);
      }
    }
  }
  return { csv: rows.map((r) => r.map(formatCsvCell).join(',')).join('\n'), count: rows.length - 1 };
}

export async function exportCsv(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — CSV export cancelled.');
    return false;
  }
  const { csv, count } = buildCsvExport(state);
  const fname = `ekagrapatta-v${APP_VERSION}-sessions-${getActiveDateKey()}.csv`;
  downloadFile(fname, csv, 'text/csv;charset=utf-8');
  showToast(`Exported CSV (${count} ${count === 1 ? 'row' : 'rows'}).`);
  return true;
}

export function recordBackupTimestamp(ts = Date.now()): boolean {
  const mode = storage.getMode();
  if (mode === 'readonly' || mode === 'init') return false;
  const cleanTs = clampInt(ts, 0, Number.MAX_SAFE_INTEGER, Date.now());
  if (!storage.mutateLocal((draft) => { draft.local.lastBackupAt = cleanTs; })) return false;
  renderDataModal();
  return true;
}

export function buildBackupPayload(
  s: ReadonlyWorkspaceState = state,
  snapTs = Date.now(),
  notesMap: NotesMap | null = null
): BackupPayloadV6 {
  const src = s;
  const days: PersistedDaysMap = {};
  for (const [k, d] of typedEntries(src.days)) {
    if (isValidIsoDate(k)) days[k] = extractDay(k, d);
  }
  const calendar: CalendarMap = {};
  for (const [id, evt] of typedEntries(src.calendar)) {
    if (evt.id) calendar[id] = cloneCalendarEvent(evt);
  }
  let resolvedNotes: NotesMap;
  if (notesMap !== null) {
    resolvedNotes = sanitizeNotes(notesMap);
  } else if (src === state) {
    const cached: NotesMap = {};
    for (const k of noteRepo.listKeys()) {
      const rec = noteRepo.getCached(k);
      if (rec) cached[k] = rec;
    }
    resolvedNotes = sanitizeNotes(cached);
  } else {
    resolvedNotes = {};
  }
  const { key: _cfgKey, ...cleanConfig } = extractMetaConfig(src);
  const { key: _wsKey, ...cleanWorkspace } = extractMetaWorkspace(src);
  return {
    app: 'ekagrapatta', schemaVersion: SCHEMA_VERSION, exportedAt: snapTs,
    meta: { config: cleanConfig, workspace: cleanWorkspace },
    goals: cloneGoals(src.goals), days, calendar, notes: resolvedNotes
  };
}

export async function exportBackup(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON backup cancelled.');
    return false;
  }
  let allNotes: NotesMap;
  try { allNotes = await noteRepo.exportAll(); } catch (_err) {
    showToast('Could not read notes — JSON backup cancelled.');
    return false;
  }
  const snapTs = Date.now();
  recordBackupTimestamp(snapTs);
  const payload = buildBackupPayload(state, snapTs, allNotes);
  downloadFile(`ekagrapatta-v${APP_VERSION}-backup-${getActiveDateKey()}.json`, JSON.stringify(payload, null, 2), 'application/json');
  showToast('Backup JSON exported (includes Goals, Settings, Days, Calendar & Notes).');
  return true;
}

export function buildDiagnosticsPayload(): DiagnosticsSnapshot {
  const st = storage.getStatus();
  return {
    app: 'ekagrapatta',
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    capturedAt: Date.now(),
    storage: {
      mode: storage.getMode(),
      status: st.label,
      warn: st.warn,
      persisted: storage.isPersisted(),
      allDaysHydrated: storage.isAllDaysHydrated(),
      notesIndexHydrated: noteRepo.isIndexHydrated(),
      customProfile: Boolean(storage.getScope().profileId)
    },
    counts: {
      goals: state.goals.length,
      days: Object.keys(state.days || {}).length,
      calendar: Object.keys(state.calendar || {}).length,
      notes: noteRepo.listKeys().length
    },
    diagnostics: storage.getDiagnostics()
  };
}

export async function copyDiagnostics(): Promise<boolean> {
  const payload = buildDiagnosticsPayload();
  const ok = await copyTextToClipboard(JSON.stringify(payload, null, 2));
  showToast(ok
    ? `Copied local diagnostics (${payload.diagnostics.length} recent ${payload.diagnostics.length === 1 ? 'event' : 'events'}).`
    : 'Clipboard blocked — unable to copy diagnostics.');
  return ok;
}

export async function copyBackupJson(): Promise<boolean> {
  if (!(await storage.ensureAllDaysHydrated({ urgent: true }))) {
    showToast('Could not load full history — JSON copy cancelled.');
    return false;
  }
  let allNotes: NotesMap;
  try { allNotes = await noteRepo.exportAll(); } catch (_err) {
    showToast('Could not read notes — JSON copy cancelled.');
    return false;
  }
  const snapTs = Date.now();
  const payload = buildBackupPayload(state, snapTs, allNotes);
  const ok = await copyTextToClipboard(JSON.stringify(payload));
  if (ok) recordBackupTimestamp(snapTs);
  showToast(ok ? 'Copied full JSON backup to clipboard.' : 'Clipboard blocked — use Export JSON instead.');
  return ok;
}

export function hasEkagraBackupSignature(parsed: unknown): parsed is Record<string, unknown> & {
  meta: { config: Record<string, unknown>; workspace: Record<string, unknown> };
  goals: unknown[];
  days: Record<string, unknown>;
} {
  if (!isRecord(parsed)) return false;
  const m = parsed['meta'];
  return parsed['app'] === 'ekagrapatta'
    && parsed['schemaVersion'] === SCHEMA_VERSION
    && isRecord(m) && isRecord(m['config']) && isRecord(m['workspace'])
    && Array.isArray(parsed['goals']) && isRecord(parsed['days']);
}

export async function applyBackupJsonText(rawText: string): Promise<boolean> {
  if (!ensureWritable('Storage is read-only — cannot import backup into an older app version.')) return false;
  const trimmed = String(rawText || '').trim();
  if (!trimmed) { showToast('Paste a JSON backup first.'); return false; }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (_err) {
    showToast('Invalid JSON backup payload.');
    return false;
  }
  if (!hasEkagraBackupSignature(parsed)) { showToast(`Not a valid Ekagra Patta v${SCHEMA_VERSION} backup JSON.`); return false; }
  const nextState = sanitizeState({
    config: parsed.meta.config, workspace: parsed.meta.workspace,
    local: extractMetaLocal(state), device: extractDevicePrefs(state),
    goals: parsed.goals, days: parsed.days, calendar: parsed['calendar'] || {}
  });
  const nextNotes = sanitizeNotes(parsed['notes'] || {});
  const goalCount = nextState.goals.length;
  const dayCount = Object.keys(nextState.days).length;
  const calCount = Object.keys(nextState.calendar || {}).length;
  const noteCount = typedValues(nextNotes).filter((n) => n.body.trim()).length;
  const ok = window.confirm(
    `Replace all current data with this backup?\n\n`
    + `• ${goalCount} Goal/Track ${goalCount === 1 ? 'item' : 'items'}\n`
    + `• ${dayCount} logged ${dayCount === 1 ? 'day' : 'days'}\n`
    + (calCount > 0 ? `• ${calCount} calendar ${calCount === 1 ? 'event' : 'events'}\n` : '')
    + `• ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`
  );
  if (!ok) return false;

  clearPendingRemoteSync();
  clearPendingDayHeadline();
  MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: true, skipNavSync: true }));
  const committed = await storage.replaceAll(nextState, nextNotes, { skipReactiveRender: true });
  const storageMode = storage.getMode();
  if (storageMode === 'readonly') { syncAppNav('pop-if-match'); return false; }
  resetEphemeralUiForBackup();
  clearLiveTimer();
  checkMidnightRollover();
  resetTimer({ resetPhase: true, statusMsg: getVoiceCopy(state.config.voice).timerInit });
  renderAll();
  syncAppNav('pop-if-match');
  if (storageMode === 'idb') {
    showToast(committed ? 'Backup imported into IndexedDB.' : 'Backup loaded in memory — IndexedDB commit failed (retry queued).');
  } else {
    showToast('Backup imported into session memory (IndexedDB unavailable).');
  }
  return committed;
}

export function importBackup(file: File | null | undefined): void {
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => { showToast('Could not read the selected backup file.'); };
  reader.onload = () => { void applyBackupJsonText(String(reader.result || '')); };
  reader.readAsText(file);
}

let profileSwitchInFlight = false;

async function switchProfile(profileId: string): Promise<boolean> {
  if (profileSwitchInFlight) return false;
  const targetId = resolveExplicitProfileId(profileId);
  if (targetId === null) return false;
  const reg = readProfileRegistry();
  if (!reg.profiles.some((p) => p.id === targetId)) return false;
  if (targetId === storage.getScope().profileId && storage.getMode() !== 'init') return true;

  profileSwitchInFlight = true;
  try {
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && typeof activeEl.blur === 'function') activeEl.blur();
    flushPendingDayHeadline(true);
    const prevMode = storage.getMode();
    const nextScope = targetId ? createStorageScope(targetId) : storageScope;
    let swapped = false;
    const ok = await storage.rebindScope(nextScope, {
      onBeforeSwap: () => {
        swapped = true;
        MODAL_IDS.forEach((id) => closeModal(id, { skipFlush: true, skipNavSync: true, skipFocusRestore: true }));
        getAppRuntime().resetForProfileSwitch();
      }
    });
    if (!swapped) {
      showToast('Could not save pending changes — stayed on current profile.');
      return false;
    }
    let emittedWarning = false;
    if (ok) {
      setActiveProfileId(targetId);
      if (prevMode === 'unavailable') {
        emittedWarning = true;
        showToast('Switched profile — previous session-only changes were not saved without IndexedDB.');
      }
    } else {
      emittedWarning = true;
      showToast('Profile storage unavailable or read-only — active profile selection was not updated.');
    }
    checkMidnightRollover();
    await syncOrRestoreTimerAfterHydrate({ suppressToast: emittedWarning });
    renderAll();
    syncAppNav('replace');
    return ok;
  } finally {
    profileSwitchInFlight = false;
  }
}

export const profileContainer: AppProfileContainer = {
  getActiveProfileId: () => storage.getScope().profileId,
  getScope: () => storage.getScope(),
  listProfiles: () => readProfileRegistry().profiles,
  createProfile: (label, email = null, preferredId = '') => registerProfileEntry(label, email, preferredId),
  renameProfile: (profileId, label) => renameProfileEntry(profileId, label),
  deleteProfile: (profileId) => {
    const cleanId = resolveExplicitProfileId(profileId);
    if (!cleanId || cleanId === storage.getScope().profileId) return false;
    return removeProfileEntry(cleanId);
  },
  deleteProfileSafe: async (profileId) => {
    const cleanId = resolveExplicitProfileId(profileId);
    if (!cleanId || cleanId === storage.getScope().profileId) return false;
    if (await isProfileActiveInOtherTab(cleanId)) {
      showToast('That profile is currently open in another tab — close it before deleting.');
      return false;
    }
    return removeProfileEntry(cleanId);
  },
  switchProfile
};

export function syncDevicePrefsFromStorage(): boolean {
  const curMode = storage.getMode();
  if (curMode === 'readonly' || curMode === 'init') return false;
  const incoming = readDevicePrefs();
  if (!incoming) return false;
  const curDev = extractDevicePrefs(state);
  const nextDev = sanitizeDevicePrefs(incoming, curDev);
  if (JSON.stringify(nextDev) === JSON.stringify(curDev)) return false;
  const affectsViews =
    nextDev.railState !== curDev.railState
    || JSON.stringify(nextDev.railModules) !== JSON.stringify(curDev.railModules)
    || JSON.stringify(nextDev.designCraft) !== JSON.stringify(curDev.designCraft);
  return storage.mutateDevice((draft) => {
    draft.device = nextDev;
  }, { affectsViews, fromStorageEvent: true });
}
