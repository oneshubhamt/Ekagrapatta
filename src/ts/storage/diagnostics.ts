/* =========================================================================
 * 3A-DIAG. BOUNDED LOCAL DIAGNOSTICS RING BUFFER (ZERO IDB / DOM DEPENDENCY)
 * ========================================================================= */
import { DIAGNOSTIC_LOG_MAX } from '../core/constants';
import { isRecord } from '../core/utils';
import type { DiagnosticArea, DiagnosticEntry } from '../types/index';

const diagnosticLog: DiagnosticEntry[] = [];

function sanitizeDiagnosticText(raw: string): string {
  return raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\{[^}]{16,}\}/g, '[json]')
    .trim()
    .slice(0, 160);
}

function formatDiagnosticDetail(err: unknown): string {
  if (err === undefined || err === null) return '';
  try {
    if (err instanceof Error) {
      const name = typeof err.name === 'string' ? err.name : '';
      const msg = typeof err.message === 'string' ? err.message : '';
      const raw = name && msg ? `${name}: ${msg}` : (msg || name);
      if (raw) return sanitizeDiagnosticText(raw);
    }
    if (isRecord(err)) {
      const name = typeof err['name'] === 'string' ? err['name'] : '';
      const msg = typeof err['message'] === 'string' ? err['message'] : '';
      const raw = name && msg ? `${name}: ${msg}` : (msg || name);
      if (raw) return sanitizeDiagnosticText(raw);
    }
    if (typeof err === 'string' || typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') {
      return sanitizeDiagnosticText(String(err));
    }
    if (typeof err === 'symbol') return sanitizeDiagnosticText(err.description || 'symbol');
    if (typeof err === 'object') return '[object]';
    return sanitizeDiagnosticText(String(err));
  } catch (_fmtErr) {
    return '[unserializable error]';
  }
}

export function recordDiagnostic(area: DiagnosticArea, code: string, err?: unknown): void {
  const cleanCode = String(code || 'unknown').trim().slice(0, 64) || 'unknown';
  diagnosticLog.push({
    ts: Date.now(),
    area,
    code: cleanCode,
    detail: formatDiagnosticDetail(err)
  });
  if (diagnosticLog.length > DIAGNOSTIC_LOG_MAX) {
    diagnosticLog.splice(0, diagnosticLog.length - DIAGNOSTIC_LOG_MAX);
  }
}

export function getDiagnostics(): readonly DiagnosticEntry[] {
  return diagnosticLog.slice();
}

export function clearDiagnostics(): void {
  diagnosticLog.length = 0;
}
