/* =========================================================================
 * 3A-SCOPE. PARAMETERIZED STORAGE SCOPE & MULTI-PROFILE REGISTRY (DOM-FREE)
 * ========================================================================= */
import {
  DEVICE_PREFS_KEY,
  IDB_NAME,
  IDB_VERSION,
  LIVE_KEY,
  MAX_PROFILES,
  PROFILES_KEY,
  SCHEMA_VERSION,
  STORAGE_LOCK_NAME,
  SYNC_CHANNEL_NAME
} from '../core/constants';
import {
  clampInt,
  isRecord,
  lsDel,
  lsGet,
  lsSet,
  makeId
} from '../core/utils';
import { recordDiagnostic } from './diagnostics';
import type {
  ProfileEntry,
  ProfileRegistry,
  StorageScope
} from '../types/index';

export function normalizeProfileId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
}

export function resolveExplicitProfileId(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  if (raw === '') return '';
  const clean = normalizeProfileId(raw);
  return clean && clean === raw ? clean : null;
}

export function createStorageScope(profileId = ''): StorageScope {
  const clean = normalizeProfileId(profileId);
  return Object.freeze({
    profileId: clean,
    dbName: clean ? `${IDB_NAME}_${clean}` : IDB_NAME,
    dbVersion: IDB_VERSION,
    liveKey: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.live` : LIVE_KEY,
    devicePrefsKey: DEVICE_PREFS_KEY,
    profilesKey: PROFILES_KEY,
    lockName: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.storage` : STORAGE_LOCK_NAME,
    syncChannelName: clean ? `ekagrapatta.v${SCHEMA_VERSION}.${clean}.sync` : SYNC_CHANNEL_NAME
  });
}

export const storageScope: StorageScope = createStorageScope();

function createDefaultProfileEntry(now = 0): ProfileEntry {
  return { id: '', label: 'Default', email: null, createdAt: now, lastActiveAt: now };
}

function sanitizeProfileEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase().slice(0, 120);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) ? clean : null;
}

export function sanitizeProfileRegistry(raw: unknown): ProfileRegistry {
  const src = isRecord(raw) ? raw : {};
  const listRaw = Array.isArray(src['profiles']) ? src['profiles'] : [];
  const seen = new Set<string>();
  const profiles: ProfileEntry[] = [];
  for (const item of listRaw) {
    if (!isRecord(item) || profiles.length >= MAX_PROFILES) continue;
    const id = normalizeProfileId(item['id']);
    if (seen.has(id)) continue;
    seen.add(id);
    const fallbackLbl = id ? id : 'Default';
    const label = typeof item['label'] === 'string' && item['label'].trim()
      ? item['label'].trim().slice(0, 40)
      : fallbackLbl;
    profiles.push({
      id,
      label,
      email: sanitizeProfileEmail(item['email']),
      createdAt: clampInt(item['createdAt'], 0, Number.MAX_SAFE_INTEGER, 0),
      lastActiveAt: clampInt(item['lastActiveAt'], 0, Number.MAX_SAFE_INTEGER, 0)
    });
  }
  if (!seen.has('')) {
    if (profiles.length >= MAX_PROFILES) profiles.pop();
    profiles.unshift(createDefaultProfileEntry(0));
  }
  const rawActive = normalizeProfileId(src['activeProfileId']);
  const activeProfileId = profiles.some((p) => p.id === rawActive) ? rawActive : '';
  return { activeProfileId, profiles };
}

export function readProfileRegistry(): ProfileRegistry {
  try {
    const raw = lsGet(storageScope.profilesKey);
    if (!raw) return sanitizeProfileRegistry(null);
    return sanitizeProfileRegistry(JSON.parse(raw));
  } catch (err) {
    recordDiagnostic('storage', 'profile-registry-read', err);
    return sanitizeProfileRegistry(null);
  }
}

export function writeProfileRegistry(reg: ProfileRegistry): boolean {
  const clean = sanitizeProfileRegistry(reg);
  const payload = JSON.stringify(clean);
  if (lsGet(storageScope.profilesKey) === payload) return true;
  return lsSet(storageScope.profilesKey, payload);
}

export function registerProfileEntry(
  label: string,
  email: string | null = null,
  preferredId = ''
): ProfileEntry | null {
  const reg = readProfileRegistry();
  if (reg.profiles.length >= MAX_PROFILES) return null;
  const cleanLabel = String(label || '').trim().slice(0, 40);
  if (!cleanLabel) return null;
  const preferred = normalizeProfileId(preferredId);
  let id = preferred && !reg.profiles.some((p) => p.id === preferred) ? preferred : makeId('prof');
  while (reg.profiles.some((p) => p.id === id)) id = makeId('prof');
  const now = Date.now();
  const entry: ProfileEntry = {
    id,
    label: cleanLabel,
    email: sanitizeProfileEmail(email),
    createdAt: now,
    lastActiveAt: now
  };
  reg.profiles.push(entry);
  if (!writeProfileRegistry(reg)) return null;
  return entry;
}

export function renameProfileEntry(profileId: string, label: string): boolean {
  const cleanId = resolveExplicitProfileId(profileId);
  if (cleanId === null) return false;
  const cleanLabel = String(label || '').trim().slice(0, 40);
  if (!cleanLabel) return false;
  const reg = readProfileRegistry();
  const target = reg.profiles.find((p) => p.id === cleanId);
  if (!target) return false;
  if (target.label === cleanLabel) return true;
  target.label = cleanLabel;
  return writeProfileRegistry(reg);
}

export function removeProfileEntry(profileId: string): boolean {
  const cleanId = resolveExplicitProfileId(profileId);
  if (!cleanId) return false;
  const reg = readProfileRegistry();
  if (reg.activeProfileId === cleanId) return false;
  const idx = reg.profiles.findIndex((p) => p.id === cleanId);
  if (idx < 0) return false;
  reg.profiles.splice(idx, 1);
  if (!writeProfileRegistry(reg)) return false;
  const removedScope = createStorageScope(cleanId);
  lsDel(removedScope.liveKey);
  try {
    const idb = (typeof globalThis !== 'undefined' && globalThis.indexedDB)
      ? globalThis.indexedDB
      : (typeof window !== 'undefined' ? window.indexedDB : null);
    if (idb && typeof idb.deleteDatabase === 'function') {
      const delReq = idb.deleteDatabase(removedScope.dbName);
      if (delReq && typeof delReq === 'object') {
        delReq.onerror = () => { recordDiagnostic('idb', 'profile-delete-db-err', delReq.error); };
        delReq.onblocked = () => { recordDiagnostic('idb', 'profile-delete-db-blocked'); };
      }
    }
  } catch (err) { recordDiagnostic('idb', 'profile-delete-db', err); }
  return true;
}

export function setActiveProfileId(profileId: string): ProfileRegistry {
  const cleanId = resolveExplicitProfileId(profileId);
  const reg = readProfileRegistry();
  if (cleanId === null) return reg;
  const target = reg.profiles.find((p) => p.id === cleanId);
  if (!target) return reg;
  reg.activeProfileId = cleanId;
  target.lastActiveAt = Date.now();
  if (!writeProfileRegistry(reg)) return readProfileRegistry();
  return reg;
}
