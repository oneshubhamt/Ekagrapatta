/* =========================================================================
 * 5B. NOTES & DAILY DIARY DRAWER + ON-DEMAND SEARCH RENDERER
 * ========================================================================= */
import {
  NOTE_MAX_CHARS,
  SCRATCH_KEY,
  getVoiceCopy
} from '../core/constants';
import { formatDateNice, formatTimeFromTs, isValidIsoDate, parseEntityId } from '../core/utils';
import {
  byId,
  byIdOrNull,
  byIdOrNullAs,
  el,
  getData,
  modalDom,
  setData
} from '../core/dom';
import {
  activeDateKey,
  findGoalById,
  getStoreRevForState,
  state
} from '../core/store';
import {
  diaryNoteKey,
  domainNoteKey,
  findDomainContext,
  getActiveDomain,
  getActiveGoal,
  orderedGoalsList
} from '../core/selectors';
import {
  noteRepo,
  storage
} from '../storage/engine';
import { notesUi } from '../runtime/state';
import { renderClockTick } from './focus';
import { ensureModalMounted, isModalMounted } from './modals';
import type {
  DomainId,
  GoalId,
  IsoDateKey,
  NoteKey,
  NoteSearchHit,
  ReadonlyDomainRecord,
  ReadonlyGoalRecord,
  ReadonlyWorkspaceState
} from '../types/index';

const notesDom = modalDom('notes-drawer');

type EffectiveNoteTarget =
  | { kind: 'scratch'; key: NoteKey; goal: null; domain: null; dateKey: null; isActiveDomain: true }
  | { kind: 'diary'; key: NoteKey; goal: null; domain: null; dateKey: IsoDateKey; isActiveDomain: boolean }
  | { kind: 'domain'; key: NoteKey; goal: ReadonlyGoalRecord; domain: ReadonlyDomainRecord; dateKey: null; isActiveDomain: boolean };

export function getActiveFocusedDiaryNoteKey(): string {
  const drawer = byIdOrNull('notes-drawer');
  const noteTa = byIdOrNullAs('notes-textarea', HTMLTextAreaElement);
  return (drawer && !drawer.hidden && document.activeElement === noteTa)
    ? (getData(noteTa, 'noteKey') || '')
    : '';
}

export function getNotesDiaryDateKey(): IsoDateKey {
  return isValidIsoDate(notesUi.diaryDateKey) ? notesUi.diaryDateKey : activeDateKey;
}

export function getEffectiveNoteTarget(): EffectiveNoteTarget {
  if (notesUi.tab === 'scratch') {
    return { kind: 'scratch', key: SCRATCH_KEY, goal: null, domain: null, dateKey: null, isActiveDomain: true };
  }
  if (notesUi.tab === 'diary') {
    const dk = getNotesDiaryDateKey();
    return { kind: 'diary', key: diaryNoteKey(dk), goal: null, domain: null, dateKey: dk, isActiveDomain: dk === activeDateKey };
  }
  const activeGoal = getActiveGoal();
  const activeDom = getActiveDomain();
  if (notesUi.pinnedDomainId) {
    const ctx = findDomainContext(notesUi.pinnedDomainId);
    if (ctx) {
      return {
        kind: 'domain',
        key: domainNoteKey(ctx.domain.id),
        goal: ctx.goal,
        domain: ctx.domain,
        dateKey: null,
        isActiveDomain: ctx.domain.id === activeDom.id
      };
    }
  }
  return {
    kind: 'domain',
    key: domainNoteKey(activeDom.id),
    goal: activeGoal,
    domain: activeDom,
    dateKey: null,
    isActiveDomain: true
  };
}

let notesSearchSeq = 0;
let notesSearchDebounceId: ReturnType<typeof setTimeout> | null = null;
let notesSearchStateRef: ReadonlyWorkspaceState | null = null;
let notesSearchRenderedSig = '';
let notesSearchPendingSig = '';

function clearNotesSearchTracking(): void {
  notesSearchStateRef = null;
  notesSearchRenderedSig = '';
  notesSearchPendingSig = '';
}

function resetNotesSearchState(): void {
  if (notesSearchDebounceId !== null) {
    clearTimeout(notesSearchDebounceId);
    notesSearchDebounceId = null;
  }
  notesSearchSeq += 1;
  clearNotesSearchTracking();
}

export function cancelNotesSearchPending(): void {
  resetNotesSearchState();
  if (isModalMounted('notes-drawer')) notesDom.byInput('notes-search-input').value = '';
}

export function renderNotesStatus(): void {
  const drawer = byId('notes-drawer');
  if (drawer.hidden || !isModalMounted('notes-drawer')) return;
  const target = getEffectiveNoteTarget();
  const rec = noteRepo.getCached(target.key);
  const len = rec ? rec.body.length : 0;
  const statusEl = notesDom.byId('notes-meta-status');

  const mode = storage.getMode();
  const readOnly = mode === 'readonly';
  const noteLoading = mode === 'init' || (mode === 'idb' && !noteRepo.isLoaded(target.key));
  const nearCap = len >= Math.floor(NOTE_MAX_CHARS * 0.9);
  const savedAt = rec ? formatTimeFromTs(rec.updatedAt) : '';
  const savedTip = savedAt ? `Saved ${savedAt}` : 'Saved';
  statusEl.className = 'notes-status';

  if (readOnly) {
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = 'Read-only';
    statusEl.title = 'Storage is read-only — notes cannot be edited in an older app version.';
    statusEl.setAttribute('aria-label', 'Read-only');
  } else if (noteLoading) {
    statusEl.hidden = false;
    statusEl.textContent = '…';
    statusEl.title = 'Loading note…';
    statusEl.setAttribute('aria-label', 'Loading note…');
  } else if (noteRepo.isWriteFailed()) {
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = 'Retry';
    statusEl.title = 'Note save failed — retry or export Markdown/JSON backup.';
    statusEl.setAttribute('aria-label', 'Note save failed — export backup');
  } else if (noteRepo.isPending(target.key)) {
    statusEl.hidden = false;
    const tip = len > 0 ? 'Saving…' : 'Clearing…';
    statusEl.textContent = '…';
    statusEl.title = tip;
    statusEl.setAttribute('aria-label', tip);
  } else if (nearCap) {
    const pct = Math.min(100, Math.round((len / NOTE_MAX_CHARS) * 100));
    statusEl.hidden = false;
    statusEl.classList.add('is-warn');
    statusEl.textContent = `${pct}%`;
    statusEl.title = `${len.toLocaleString()} / ${NOTE_MAX_CHARS.toLocaleString()} chars · ${savedTip}`;
    statusEl.setAttribute('aria-label', statusEl.title);
  } else if (len > 0) {
    statusEl.hidden = false;
    statusEl.classList.add('is-saved');
    statusEl.textContent = '✓';
    statusEl.title = savedTip;
    statusEl.setAttribute('aria-label', savedTip);
  } else {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.title = '';
    statusEl.removeAttribute('aria-label');
  }

  const hasText = Boolean(rec && rec.body.trim().length > 0);
  const knownCount = noteRepo.listKeys().length;
  const stampBtn = notesDom.byButton('btn-notes-stamp');
  stampBtn.hidden = notesUi.tab === 'domain';
  stampBtn.disabled = readOnly || noteLoading;
  const moveBtn = notesDom.byButton('btn-notes-move');
  moveBtn.hidden = notesUi.tab !== 'scratch';
  moveBtn.disabled = readOnly || noteLoading || !hasText;
  notesDom.byButton('btn-notes-export-md').disabled = noteLoading || !hasText;
  notesDom.byId('btn-notes-export-all-md').hidden = knownCount < 2;
}

function renderNotesSearchHits(rawHits: readonly NoteSearchHit[], rawQuery: string): void {
  const resultsEl = notesDom.byId('notes-search-results');
  resultsEl.hidden = false;
  if (!rawHits || rawHits.length === 0) {
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, `No matches for "${rawQuery}".`));
    return;
  }
  resultsEl.replaceChildren(...rawHits.slice(0, 12).map((h) => {
    const key = h.key;
    let title = 'Scratchpad';
    let domainId = '';
    let diaryDate = '';
    if (key.startsWith('domain:')) {
      domainId = key.slice(7);
      const parsedDomId = parseEntityId<DomainId>(domainId);
      const ctx = parsedDomId ? findDomainContext(parsedDomId) : null;
      title = ctx ? `${ctx.goal.name} · ${ctx.domain.name}` : key;
    } else if (key.startsWith('goal:')) {
      const parsedGoalId = parseEntityId<GoalId>(key.slice(5));
      const g = parsedGoalId ? findGoalById(parsedGoalId) : null;
      title = g ? `${g.name} · Strategy Note` : key;
    } else if (key.startsWith('diary:')) {
      diaryDate = key.slice(6);
      title = `Diary · ${formatDateNice(diaryDate, true)}`;
    }
    return el('button', {
      type: 'button',
      className: 'notes-hit-btn col',
      dataset: { noteHitKey: key, noteHitDomain: domainId, noteHitDate: diaryDate }
    },
      el('span', { className: 'notes-hit-title' }, title),
      el('span', { className: 'notes-hit-snip' }, h.snip)
    );
  }));
}

export function renderNotesSearch(immediate = true, force = false): void {
  if (!isModalMounted('notes-drawer')) return;
  const wrap = notesDom.byId('notes-search-wrap');
  const btn = notesDom.byId('btn-notes-search');
  const resultsEl = notesDom.byId('notes-search-results');
  wrap.hidden = !notesUi.searchOpen;
  btn.setAttribute('aria-expanded', String(notesUi.searchOpen));
  btn.classList.toggle('is-on', notesUi.searchOpen);
  if (!notesUi.searchOpen) {
    resetNotesSearchState();
    resultsEl.hidden = true;
    return;
  }

  const rawQuery = notesUi.searchQuery.trim();
  const q = rawQuery.toLowerCase();
  if (!q) {
    resetNotesSearchState();
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
    return;
  }

  const searchSig = `${storage.getMode()}|${noteRepo.getRev()}|${getStoreRevForState(state, 'goals')}|${q}`;
  const hasRenderedMatch = notesSearchStateRef === state
    && notesSearchRenderedSig === searchSig
    && !resultsEl.hidden
    && resultsEl.childElementCount > 0;
  const hasPendingMatch = notesSearchStateRef === state && notesSearchPendingSig === searchSig;
  if (!force && (hasRenderedMatch || hasPendingMatch)) return;

  if (notesSearchDebounceId !== null) {
    clearTimeout(notesSearchDebounceId);
    notesSearchDebounceId = null;
  }
  const seq = ++notesSearchSeq;
  notesSearchStateRef = state;
  notesSearchRenderedSig = '';
  notesSearchPendingSig = searchSig;
  const isFresh = (): boolean => seq === notesSearchSeq && notesUi.searchOpen && notesUi.searchQuery.trim().toLowerCase() === q;
  if (storage.getMode() === 'idb') {
    resultsEl.hidden = false;
    resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, 'Searching notes…'));
  }
  const runSearch = (): void => {
    notesSearchDebounceId = null;
    if (!isFresh()) return;
    void noteRepo.search(q, 12, isFresh).then((hits) => {
      if (!isFresh()) return;
      notesSearchPendingSig = '';
      notesSearchRenderedSig = searchSig;
      renderNotesSearchHits(hits, rawQuery);
    }).catch(() => {
      if (seq !== notesSearchSeq || !notesUi.searchOpen) return;
      notesSearchPendingSig = '';
      notesSearchRenderedSig = '';
      resultsEl.hidden = false;
      resultsEl.replaceChildren(el('div', { className: 'txt-xs muted' }, 'Unable to search notes right now.'));
    });
  };
  if (immediate || storage.getMode() !== 'idb') runSearch();
  else notesSearchDebounceId = setTimeout(runSearch, 150);
}

export function renderNotesDrawer(syncTextarea = true): void {
  const drawer = byId('notes-drawer');
  const openBtn = byId('btn-open-notes');
  const isOpen = !drawer.hidden;
  openBtn.setAttribute('aria-expanded', String(isOpen));
  openBtn.classList.toggle('is-on', isOpen);
  if (!isOpen) return;
  ensureModalMounted('notes-drawer');

  const target = getEffectiveNoteTarget();
  const isScratch = target.kind === 'scratch';
  const isDiary = target.kind === 'diary';
  const isDomain = target.kind === 'domain';
  const activeDom = getActiveDomain();

  notesDom.setActiveTab('tab-notes-scratch', isScratch);
  notesDom.setActiveTab('tab-notes-domain', isDomain);
  notesDom.setActiveTab('tab-notes-diary', isDiary);

  notesDom.byId('notes-domain-bar').hidden = !isDomain;
  notesDom.byId('notes-diary-bar').hidden = !isDiary;
  notesDom.byId('btn-notes-jump-active').hidden = !isDomain || target.isActiveDomain;

  let diaryCount = 0;
  if (target.kind === 'diary') {
    notesDom.byInput('notes-diary-date').value = target.dateKey;
    notesDom.byId('btn-notes-diary-today').hidden = target.dateKey === activeDateKey;
    for (const k of noteRepo.listKeys()) {
      if (k.startsWith('diary:')) diaryCount += 1;
    }
  }
  const diaryCountBit = diaryCount > 0 ? ` · ${diaryCount} ${diaryCount === 1 ? 'entry' : 'entries'}` : '';

  notesDom.byId('notes-drawer-sub').textContent = target.kind === 'scratch'
    ? 'Global cognitive parking lot · cleared or moved when ready'
    : (target.kind === 'diary'
        ? `Daily Diary · ${formatDateNice(target.dateKey, true)}${target.dateKey === activeDateKey ? ' (Today)' : ''}${diaryCountBit}`
        : `${target.goal.name} · ${target.domain.name}${target.isActiveDomain ? ' (Active)' : ' (Peek)'}`);

  if (target.kind === 'domain') {
    const sel = notesDom.bySelect('notes-domain-select');
    const orderedGoals = orderedGoalsList();
    const targetDomId = target.domain.id;
    const groupSpecs: Array<{ grpLabel: string; domItems: Array<{ id: string; label: string }> }> = [];
    const sigParts: string[] = [];
    for (const g of orderedGoals) {
      const domItems = g.domains.filter((d) => !d.archived || d.id === targetDomId || noteRepo.hasKey(domainNoteKey(d.id))).map((d) => {
        const hasNote = noteRepo.hasKey(domainNoteKey(d.id));
        const label = `${d.name}${d.archived ? ' [Archived]' : ''}${hasNote ? ' •' : ''}`;
        return { id: d.id, label };
      });
      if (domItems.length === 0) continue;
      const grpLabel = `${g.name}${g.status === 'active' ? ' (Active)' : (g.status === 'completed' ? ' (Completed)' : (g.status === 'retired' ? ' (Retired)' : ''))}`;
      groupSpecs.push({ grpLabel, domItems });
      sigParts.push(`${grpLabel}=[${domItems.map((d) => `${d.id}:${d.label}`).join(',')}]`);
    }
    const domSig = sigParts.join('|');
    if (sel.childElementCount === 0 || (document.activeElement !== sel && getData(sel, 'domSig') !== domSig)) {
      sel.replaceChildren(...groupSpecs.map(({ grpLabel, domItems }) =>
        el('optgroup', { label: grpLabel }, ...domItems.map((d) => el('option', { value: d.id }, d.label)))
      ));
      setData(sel, 'domSig', domSig);
    }
    if (sel.value !== targetDomId) sel.value = targetDomId;
  }

  const ta = notesDom.byTextArea('notes-textarea');
  const mode = storage.getMode();
  const noteLoading = mode === 'init' || (mode === 'idb' && !noteRepo.isLoaded(target.key));
  ta.maxLength = NOTE_MAX_CHARS;
  ta.readOnly = mode === 'readonly' || noteLoading;
  ta.placeholder = noteLoading
    ? 'Loading note…'
    : (target.kind === 'scratch'
        ? getVoiceCopy(state.config.voice).scratchPlaceholder
        : (target.kind === 'diary'
            ? getVoiceCopy(state.config.voice).diaryPlaceholder(formatDateNice(target.dateKey, true))
            : getVoiceCopy(state.config.voice).domainNotePlaceholder(target.domain.name)));
  if (syncTextarea) {
    const nextBody = noteLoading ? '' : (noteRepo.getCached(target.key)?.body || '');
    const sameFocusedKey = document.activeElement === ta && getData(ta, 'noteKey') === target.key && !noteLoading;
    if (!sameFocusedKey && ta.value !== nextBody) ta.value = nextBody;
    setData(ta, 'noteKey', noteLoading ? '' : target.key);
  }
  if (noteLoading) {
    void noteRepo.load(target.key);
  }

  const shortDom = activeDom.name.length > 16 ? `${activeDom.name.slice(0, 15)}…` : activeDom.name;
  const moveBtn = notesDom.byId('btn-notes-move');
  moveBtn.textContent = `→ ${shortDom}`;
  moveBtn.title = `Append highlighted text (or entire Scratchpad) to ${activeDom.name} Note`;
  renderNotesSearch();
  renderNotesStatus();
  renderClockTick();
}

