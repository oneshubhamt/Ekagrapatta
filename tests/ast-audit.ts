#!/usr/bin/env node
/**
 * Ekagra Patta va185 — Compiler-API TypeScript AST Architecture & Safety Audit (Node 24+ / TS 7.1+)
 * -------------------------------------------------------------------------------------------------
 * Uses the TypeScript 7.1 modular Compiler API (`typescript/sync`, `typescript/ast`,
 * `typescript/ast/is`) to enforce structural, encapsulation, security, and type-boundary
 * invariants on real AST nodes with zero extra packages.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API } from 'typescript/sync';
import {
  NodeFlags,
  SyntaxKind,
  type BindingName,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  type Node,
  type PropertyAssignment,
  type SourceFile,
  type VariableDeclarationList
} from 'typescript/ast';
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isCatchClause,
  isClassDeclaration,
  isConstructorDeclaration,
  isDeleteExpression,
  isElementAccessExpression,
  isEnumDeclaration,
  isExportDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isLiteralTypeNode,
  isMethodDeclaration,
  isNamedExports,
  isNamedImports,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isStringLiteral,
  isTemplateExpression,
  isTypeAliasDeclaration,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement
} from 'typescript/ast/is';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TS_DIR = path.join(ROOT, 'src', 'ts');
const TYPES_DIR = path.join(TS_DIR, 'types');
const TESTS_DIR = path.join(ROOT, 'tests');

const LAYER_RANK: Readonly<Record<string, number>> = {
  core: 1, storage: 2, runtime: 3, timer: 4, views: 5, actions: 6, platform: 7, events: 8, '': 9
};
const UI_STORES = new Set([
  'shellUi', 'focusUi', 'insightsUi', 'planUi', 'gm', 'notesUi', 'settingsUi', 'dataUi', 'mlUi'
]);
const MUTATING_METHODS = new Set(['add', 'delete', 'clear', 'push', 'pop', 'splice', 'shift', 'unshift', 'set']);
const ALLOWED_LS_KEYS = new Set([
  'storage.getScope().liveKey',
  'storageScope.devicePrefsKey',
  'storageScope.profilesKey'
]);
const CENTRAL_HOOK_FNS = new Set([
  'registerStoreHooks', 'registerRuntimeHooks', 'registerTimerHooks', 'registerModalMountHooks',
  'registerPlanPulseHandler', 'registerFocusListPulseHandler', 'registerCacheReset', 'onBlockEvent',
  'registerTimerRuntime', 'registerRuntimeResetHook'
]);
const CENTRAL_HOOK_MEMBERS = new Set([
  'storage.setStatusListener', 'storage.setNoticeListener', 'storage.setReadOnlyListener',
  'storage.setWorkspaceReplacedListener', 'storage.setDaysHydratedListener',
  'storage.setRemoteSyncListener', 'storage.setRemoteTimerListener',
  'storage.setTimerActiveProvider', 'storage.onWriteIdle', 'storage.onSliceChange',
  'noteRepo.setChangeListener', 'noteRepo.setCommitListener'
]);
const FORBIDDEN_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML']);
const NON_NULLABLE_DOM = new Set(['byId', 'byInput', 'bySelect', 'byButton', 'modalDom', 'createModalBinder']);
const DOM_FREE_CORE_STORAGE = new Set([
  'core/utils', 'core/schema', 'core/store',
  'storage/diagnostics', 'storage/scope', 'storage/idb', 'storage/note-repo',
  'storage/rollback', 'storage/dirty-flush', 'storage/windowed-hydrator', 'storage/remote-sync', 'storage/engine'
]);
const SCOPE_PARAM_MODS = new Set([
  'storage/diagnostics', 'storage/idb', 'storage/note-repo', 'storage/rollback', 'storage/dirty-flush',
  'storage/windowed-hydrator', 'storage/remote-sync', 'storage/engine', 'timer/fsm', 'timer/engine'
]);
const FORBIDDEN_SCOPE_CONSTS = new Set(['IDB_NAME', 'LIVE_KEY', 'STORAGE_LOCK_NAME', 'SYNC_CHANNEL_NAME']);
const DISALLOWED_STRING_RECORDS = new Set(['DayRecord', 'PersistedDayRecord', 'CalendarEvent', 'NoteRecord', 'true']);
const ASSIGN_OPS = new Set<SyntaxKind>([
  SyntaxKind.EqualsToken, SyntaxKind.PlusEqualsToken, SyntaxKind.MinusEqualsToken,
  SyntaxKind.AsteriskEqualsToken, SyntaxKind.SlashEqualsToken, SyntaxKind.BarBarEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken, SyntaxKind.QuestionQuestionEqualsToken
]);

function walkTs(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTs(full));
    else if (ent.isFile() && ent.name.endsWith('.ts')) out.push(full);
  }
  return out.sort();
}

const relPosix = (p: string): string => path.relative(ROOT, p).split(path.sep).join('/');
const modRelId = (p: string): string => path.relative(TS_DIR, p).split(path.sep).join('/').replace(/\.ts$/, '');
const modLayer = (id: string): string => (id.includes('/') ? id.slice(0, id.indexOf('/')) : '');

const lineStartsCache = new WeakMap<SourceFile, number[]>();
function getLineStarts(sf: SourceFile): number[] {
  let starts = lineStartsCache.get(sf);
  if (!starts) {
    starts = [0];
    const txt = sf.text;
    for (let i = 0; i < txt.length; i += 1) {
      if (txt.charCodeAt(i) === 10) starts.push(i + 1);
    }
    lineStartsCache.set(sf, starts);
  }
  return starts;
}

function lineOf(sf: SourceFile, pos: number): number {
  const starts = getLineStarts(sf);
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? 0) <= pos) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

const nodeText = (n: Node, sf: SourceFile): string => sf.text.slice(n.getStart(sf), n.getEnd());

const parentOf = new WeakMap<Node, Node>();
function indexParents(sf: SourceFile): void {
  const link = (parent: Node): void => {
    parent.forEachChild((child) => {
      parentOf.set(child, parent);
      link(child);
    });
  };
  link(sf);
}

function hasExport(stmt: Node): boolean {
  if (
    isFunctionDeclaration(stmt)
    || isClassDeclaration(stmt)
    || isInterfaceDeclaration(stmt)
    || isTypeAliasDeclaration(stmt)
    || isVariableStatement(stmt)
    || isEnumDeclaration(stmt)
  ) {
    return Boolean(stmt.modifiers?.some((m) => m.kind === SyntaxKind.ExportKeyword));
  }
  return false;
}

function getSet<K, V>(map: Map<K, Set<V>>, key: K): Set<V> {
  let s = map.get(key);
  if (!s) { s = new Set(); map.set(key, s); }
  return s;
}

function chainOf(expr: Expression): string[] {
  const parts: string[] = [];
  let cur: Expression = expr;
  while (isPropertyAccessExpression(cur) || isElementAccessExpression(cur)) {
    if (isPropertyAccessExpression(cur)) parts.unshift(cur.name.text);
    else if (isStringLiteral(cur.argumentExpression)) parts.unshift(cur.argumentExpression.text);
    else parts.unshift('*');
    cur = cur.expression;
  }
  if (isIdentifier(cur)) parts.unshift(cur.text);
  return parts;
}

function isWriteTarget(node: Node): boolean {
  const p = parentOf.get(node);
  if (!p) return false;
  if (isBinaryExpression(p) && p.left === node && ASSIGN_OPS.has(p.operatorToken.kind)) return true;
  if ((isPrefixUnaryExpression(p) || isPostfixUnaryExpression(p))
    && (p.operator === SyntaxKind.PlusPlusToken || p.operator === SyntaxKind.MinusMinusToken)) return true;
  return isDeleteExpression(p) && p.expression === node;
}

function unwrapExpr(e: Expression | undefined): Expression | undefined {
  let cur = e;
  while (cur && (isAsExpression(cur) || isSatisfiesExpression(cur) || isParenthesizedExpression(cur))) {
    cur = cur.expression;
  }
  return cur;
}

function bindingHasName(name: BindingName, target: string): boolean {
  if (isIdentifier(name)) return name.text === target;
  for (const el of name.elements) {
    if (isBindingElement(el) && el.name && bindingHasName(el.name, target)) return true;
  }
  return false;
}

function declListHasName(list: VariableDeclarationList, name: string): boolean {
  return list.declarations.some((d) => bindingHasName(d.name, name));
}

function isShadowedInScope(node: Identifier): boolean {
  const target = node.text;
  for (let cur: Node | undefined = parentOf.get(node); cur && !isSourceFile(cur); cur = parentOf.get(cur)) {
    if (
      (isFunctionDeclaration(cur) || isFunctionExpression(cur) || isArrowFunction(cur)
        || isMethodDeclaration(cur) || isGetAccessorDeclaration(cur)
        || isSetAccessorDeclaration(cur) || isConstructorDeclaration(cur))
      && cur.parameters.some((p) => bindingHasName(p.name, target))
    ) {
      return true;
    }
    if (isCatchClause(cur) && cur.variableDeclaration && bindingHasName(cur.variableDeclaration.name, target)) {
      return true;
    }
    if ((isForStatement(cur) || isForInStatement(cur) || isForOfStatement(cur))
      && cur.initializer && isVariableDeclarationList(cur.initializer) && declListHasName(cur.initializer, target)) {
      return true;
    }
    if (isBlock(cur)) {
      for (const s of cur.statements) {
        if (isVariableStatement(s) && declListHasName(s.declarationList, target)) return true;
      }
    }
  }
  return false;
}

const errors: string[] = [];
const fail = (msg: string): void => { errors.push(msg); };

const allSrcFiles = walkTs(TS_DIR);
const typeFiles = allSrcFiles.filter((p) => p.startsWith(TYPES_DIR + path.sep));
const runtimeFiles = allSrcFiles.filter((p) => !p.startsWith(TYPES_DIR + path.sep));
const testFiles = walkTs(TESTS_DIR);

function scanCommentDirectives(sf: SourceFile, rel: string): void {
  const text = sf.text;
  const n = text.length;
  let i = 0;
  const checkComment = (body: string, pos: number): void => {
    if (/@ts-(?:ignore|expect-error|nocheck)\b/.test(body)) {
      fail(`${rel}:${lineOf(sf, pos)}: forbidden TypeScript suppression directive`);
    }
  };
  while (i < n) {
    const ch = text[i];
    const nxt = text[i + 1];
    if (ch === '/' && nxt === '/') {
      const start = i;
      i += 2;
      while (i < n && text[i] !== '\n') i += 1;
      checkComment(text.slice(start, i), start);
      continue;
    }
    if (ch === '/' && nxt === '*') {
      const start = i;
      i += 2;
      while (i + 1 < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      checkComment(text.slice(start, i), start);
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      i += 1;
      while (i < n && text[i] !== q) {
        i += text[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n && text[i] !== '`') {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '$' && text[i + 1] === '{') {
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (text[i] === '\\') { i += 2; continue; }
            if (text[i] === '{') depth += 1;
            else if (text[i] === '}') depth -= 1;
            else if (text[i] === "'" || text[i] === '"') {
              const q2 = text[i];
              i += 1;
              while (i < n && text[i] !== q2) i += text[i] === '\\' ? 2 : 1;
            }
            i += 1;
          }
          continue;
        }
        i += 1;
      }
      i += 1;
      continue;
    }
    i += 1;
  }
}

const configPath = path.join(ROOT, 'tsconfig.tests.json');
const api = new API({ cwd: ROOT });
let asRawCount = 0;
let suiteRawAsCount = 0;

try {
  const snapshot = api.createSnapshot({ openProjects: [configPath] });
  try {
    const project = snapshot.getConfiguredProject(configPath);
    if (!project) throw new Error(`TypeScript 7.1 failed to open configured project: ${configPath}`);

    const parsed = new Map<string, SourceFile>();
    for (const f of [...allSrcFiles, ...testFiles]) {
      const sf = project.program.getSourceFile(f) ?? project.program.getSourceFile(f.split(path.sep).join('/'));
      if (!sf) {
        fail(`TypeScript 7.1 program missing source file: ${relPosix(f)}`);
        continue;
      }
      indexParents(sf);
      parsed.set(f, sf);
    }

    const resolvedToModId = new Map<string, string>();
    const resolvedToAnySrcId = new Map<string, string>();
    const allEdges = new Map<string, Set<string>>();
    const exportedVals = new Map<string, Set<string>>();
    const importedVals = new Map<string, Set<string>>();
    const runtimeExportedTypes = new Map<string, Set<string>>();
    const topLevelLets = new Map<string, Set<string>>();
    const timerHandleLets = new Map<string, Set<string>>();
    const fnClearedTimerLets = new Map<string, Map<string, Set<string>>>();
    const fnLocalCalls = new Map<string, Map<string, Set<string>>>();
    const profileSwitchRootsByMod = new Map<string, Set<string>>();
    const disposeRootsByMod = new Map<string, Set<string>>();
    const fnDeclsByMod = new Map<string, Map<string, FunctionDeclaration>>();
    const constInitsByMod = new Map<string, Map<string, Expression>>();

    for (const f of allSrcFiles) {
      const id = modRelId(f);
      resolvedToAnySrcId.set(path.resolve(f), id);
      allEdges.set(id, new Set());
    }
    for (const f of runtimeFiles) {
      const id = modRelId(f);
      resolvedToModId.set(path.resolve(f), id);
      exportedVals.set(id, new Set());
      importedVals.set(id, new Set());
      runtimeExportedTypes.set(id, new Set());
      topLevelLets.set(id, new Set());
      fnDeclsByMod.set(id, new Map());
      constInitsByMod.set(id, new Map());
    }

    // 1. Audit src/ts/types/*.ts (zero runtime exports, zero | '', zero untyped Record<string, ...>, zero any, full type-graph edges)
    for (const f of typeFiles) {
      const sf = parsed.get(f);
      if (!sf) continue;
      const rel = relPosix(f);
      const id = modRelId(f);
      scanCommentDirectives(sf, rel);
      for (const stmt of sf.statements) {
        if ((isImportDeclaration(stmt) || isExportDeclaration(stmt))
          && stmt.moduleSpecifier && isStringLiteral(stmt.moduleSpecifier)) {
          const spec = stmt.moduleSpecifier.text;
          if (spec.startsWith('.')) {
            const clean = spec.endsWith('.ts') ? spec.slice(0, -3) : spec;
            const target = path.resolve(path.dirname(f), `${clean}.ts`);
            const tgtId = resolvedToAnySrcId.get(target);
            if (!tgtId) fail(`${rel}: unresolved relative type import '${spec}'`);
            else if (tgtId === id) fail(`${rel}: self-import '${spec}'`);
            else getSet(allEdges, id).add(tgtId);
          }
        }
        if (hasExport(stmt) && (isVariableStatement(stmt) || isFunctionDeclaration(stmt)
          || isClassDeclaration(stmt) || isEnumDeclaration(stmt))) {
          fail(`${rel}:${lineOf(sf, stmt.getStart(sf))}: types/ module must not export runtime value`);
        }
      }
      const visitType = (n: Node): void => {
        if (n.kind === SyntaxKind.AnyKeyword) fail(`${rel}:${lineOf(sf, n.getStart(sf))}: forbidden 'any'`);
        if (isUnionTypeNode(n)) {
          for (const t of n.types) {
            if (isLiteralTypeNode(t) && isStringLiteral(t.literal) && t.literal.text === '') {
              fail(`${rel}:${lineOf(sf, t.getStart(sf))}: forbidden empty-string union sentinel`);
            }
          }
        }
        if (isTypeReferenceNode(n) && isIdentifier(n.typeName) && n.typeName.text === 'Record' && n.typeArguments) {
          const [kArg, vArg] = n.typeArguments;
          if (kArg && vArg && kArg.kind === SyntaxKind.StringKeyword && DISALLOWED_STRING_RECORDS.has(nodeText(vArg, sf).trim())) {
            fail(`${rel}:${lineOf(sf, n.getStart(sf))}: use branded map instead of Record<string, ${nodeText(vArg, sf)}>`);
          }
        }
        n.forEachChild(visitType);
      };
      visitType(sf);
    }

    // 2. Audit runtime modules (ESM DAG, layer rank, single-writer, sinks, DOM/persistence boundaries, lsSet)
    let localStorageSetItemCount = 0;
    const lsSetCalls: Array<{ file: string; line: number; key: string }> = [];

    for (const f of runtimeFiles) {
      const sf = parsed.get(f);
      if (!sf) continue;
      const rel = relPosix(f);
      const id = modRelId(f);
      const layer = modLayer(id);
      const rank = LAYER_RANK[layer] ?? 99;
      const fnMap = fnDeclsByMod.get(id);
      const constMap = constInitsByMod.get(id);
      scanCommentDirectives(sf, rel);

      for (const stmt of sf.statements) {
        if ((isImportDeclaration(stmt) || isExportDeclaration(stmt))
          && stmt.moduleSpecifier && isStringLiteral(stmt.moduleSpecifier)) {
          const spec = stmt.moduleSpecifier.text;
          if (spec.startsWith('.')) {
            const clean = spec.endsWith('.ts') ? spec.slice(0, -3) : spec;
            const target = path.resolve(path.dirname(f), `${clean}.ts`);
            if (target.startsWith(TYPES_DIR + path.sep)) {
              const tgtTypeId = resolvedToAnySrcId.get(target);
              if (!tgtTypeId) fail(`${rel}: unresolved type import '${spec}'`);
              else getSet(allEdges, id).add(tgtTypeId);
            } else {
              const tgtId = resolvedToModId.get(target);
              if (!tgtId) fail(`${rel}: unresolved relative ES import '${spec}'`);
              else if (tgtId === id) fail(`${rel}: self-import '${spec}'`);
              else {
                getSet(allEdges, id).add(tgtId);
                const tgtRank = LAYER_RANK[modLayer(tgtId)] ?? 99;
                if (rank < tgtRank) fail(`${rel} (L${rank}) imports upward layer ${tgtId} (L${tgtRank})`);
                if ((DOM_FREE_CORE_STORAGE.has(id) || id === 'runtime/state' || id === 'runtime/container' || id === 'timer/fsm' || id === 'timer/engine') && tgtId === 'core/dom') {
                  fail(`${rel}: DOM-free module must not import core/dom`);
                }
                if (DOM_FREE_CORE_STORAGE.has(id) && tgtId === 'runtime/state') {
                  fail(`${rel}: core/storage module must not import runtime/state`);
                }
                if (isImportDeclaration(stmt) && stmt.importClause && stmt.importClause.phaseModifier !== SyntaxKind.TypeKeyword
                  && stmt.importClause.namedBindings && isNamedImports(stmt.importClause.namedBindings)) {
                  for (const el of stmt.importClause.namedBindings.elements) {
                    if (!el.isTypeOnly) getSet(importedVals, tgtId).add((el.propertyName ?? el.name).text);
                  }
                }
              }
            }
          }
        }
        const exp = hasExport(stmt);
        if (isExportDeclaration(stmt) && !stmt.moduleSpecifier && !stmt.isTypeOnly && stmt.exportClause && isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            if (!el.isTypeOnly) getSet(exportedVals, id).add(el.name.text);
          }
        }
        if (isFunctionDeclaration(stmt) && stmt.name) {
          if (exp) {
            getSet(exportedVals, id).add(stmt.name.text);
            if (id !== 'core/utils' && id !== 'core/dom' && id !== 'views/dayline') {
              for (const param of stmt.parameters) {
                if (param.type && isUnionTypeNode(param.type)
                  && param.type.types.some((t) => t.kind === SyntaxKind.StringKeyword)
                  && param.type.types.some((t) => t.kind !== SyntaxKind.StringKeyword
                    && t.kind !== SyntaxKind.UndefinedKeyword
                    && t.kind !== SyntaxKind.NullKeyword
                    && !(isLiteralTypeNode(t) && t.literal.kind === SyntaxKind.NullKeyword))) {
                  fail(`${rel}:${lineOf(sf, param.getStart(sf))}: exported ${stmt.name.text}() widens param with '| string'`);
                }
              }
            }
          }
        } else if (isClassDeclaration(stmt) && stmt.name && exp) {
          getSet(exportedVals, id).add(stmt.name.text);
        } else if ((isInterfaceDeclaration(stmt) || isTypeAliasDeclaration(stmt)) && exp) {
          getSet(runtimeExportedTypes, id).add(stmt.name.text);
        } else if (isVariableStatement(stmt)) {
          const isConst = (stmt.declarationList.flags & NodeFlags.Const) !== 0;
          for (const d of stmt.declarationList.declarations) {
            if (!isIdentifier(d.name)) continue;
            if (isConst && d.initializer && constMap) constMap.set(d.name.text, d.initializer);
            if (!isConst) {
              getSet(topLevelLets, id).add(d.name.text);
              if (exp && id !== 'core/store') fail(`${rel}:${lineOf(sf, d.getStart(sf))}: exported let/var '${d.name.text}' outside core/store.ts`);
            }
            if (exp) getSet(exportedVals, id).add(d.name.text);
          }
        }
      }

      const ownTopLets = topLevelLets.get(id) ?? new Set<string>();
      const modTimerLets = getSet(timerHandleLets, id);
      const modClearedByFn = new Map<string, Set<string>>();
      fnClearedTimerLets.set(id, modClearedByFn);
      const modCallsByFn = new Map<string, Set<string>>();
      fnLocalCalls.set(id, modCallsByFn);
      const TIMER_ALLOC_FNS = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
      const TIMER_CLEAR_FNS = new Set(['clearTimeout', 'clearInterval', 'cancelAnimationFrame']);
      const isTimerAllocCall = (expr: Expression): boolean => {
        if (!isCallExpression(expr)) return false;
        const c = expr.expression;
        if (isIdentifier(c)) return TIMER_ALLOC_FNS.has(c.text);
        if (isPropertyAccessExpression(c) && isIdentifier(c.expression)
          && (c.expression.text === 'window' || c.expression.text === 'globalThis')) {
          return TIMER_ALLOC_FNS.has(c.name.text);
        }
        return false;
      };
      const isTimerClearCall = (expr: Expression): string | null => {
        if (!isCallExpression(expr)) return null;
        const c = expr.expression;
        const ok = (isIdentifier(c) && TIMER_CLEAR_FNS.has(c.text))
          || (isPropertyAccessExpression(c) && isIdentifier(c.expression)
            && (c.expression.text === 'window' || c.expression.text === 'globalThis')
            && TIMER_CLEAR_FNS.has(c.name.text));
        if (!ok) return null;
        const a0 = expr.arguments[0];
        return a0 && isIdentifier(a0) ? a0.text : null;
      };
      const isTopLevelVarDecl = (node: Node): boolean => {
        const list = parentOf.get(node);
        const stmt = list ? parentOf.get(list) : undefined;
        const root = stmt ? parentOf.get(stmt) : undefined;
        return Boolean(list && isVariableDeclarationList(list) && stmt && isVariableStatement(stmt) && root && isSourceFile(root));
      };
      const enclosingTopFn = (node: Node): string | null => {
        let cur: Node | undefined = parentOf.get(node);
        let topFn: string | null = null;
        while (cur && !isSourceFile(cur)) {
          const curParent = parentOf.get(cur);
          if (isFunctionDeclaration(cur) && cur.name && curParent && isSourceFile(curParent)) {
            topFn = cur.name.text;
          } else if (isVariableDeclaration(cur) && isIdentifier(cur.name) && cur.initializer
            && (isArrowFunction(cur.initializer) || isFunctionExpression(cur.initializer))
            && isTopLevelVarDecl(cur)) {
            topFn = cur.name.text;
          }
          cur = curParent;
        }
        return topFn;
      };
      const localImportOrigins = new Map<string, { mod: string; orig: string }>();
      if (id === 'events/wire-hooks' || id === 'runtime/container') {
        for (const stmt of sf.statements) {
          if (isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)
            && stmt.importClause && stmt.importClause.phaseModifier !== SyntaxKind.TypeKeyword
            && stmt.importClause.namedBindings && isNamedImports(stmt.importClause.namedBindings)) {
            const spec = stmt.moduleSpecifier.text;
            if (spec.startsWith('.')) {
              const tgtId = resolvedToModId.get(path.resolve(path.dirname(f), `${spec}.ts`));
              if (tgtId) {
                for (const el of stmt.importClause.namedBindings.elements) {
                  if (!el.isTypeOnly) {
                    localImportOrigins.set(el.name.text, { mod: tgtId, orig: (el.propertyName ?? el.name).text });
                  }
                }
              }
            }
          }
        }
      }
      const recordTeardownRefs = (node: Node, phase: 'both' | 'profile-switch' | 'dispose'): void => {
        const walkRef = (cur: Node): void => {
          if (isIdentifier(cur)) {
            const origin = localImportOrigins.get(cur.text);
            if (origin) {
              if (phase === 'both' || phase === 'profile-switch') getSet(profileSwitchRootsByMod, origin.mod).add(origin.orig);
              if (phase === 'both' || phase === 'dispose') getSet(disposeRootsByMod, origin.mod).add(origin.orig);
            }
          }
          cur.forEachChild(walkRef);
        };
        walkRef(node);
      };

      const visit = (n: Node): void => {
        const ln = lineOf(sf, n.getStart(sf));
        if (isFunctionDeclaration(n) && n.name && n.body && fnMap && !fnMap.has(n.name.text)) {
          fnMap.set(n.name.text, n);
        }
        if (isVariableDeclaration(n) && isIdentifier(n.name) && ownTopLets.has(n.name.text)
          && isTopLevelVarDecl(n)
          && n.initializer && isTimerAllocCall(unwrapExpr(n.initializer) ?? n.initializer)) {
          modTimerLets.add(n.name.text);
        }
        if (isBinaryExpression(n) && n.operatorToken.kind === SyntaxKind.EqualsToken
          && isIdentifier(n.left) && ownTopLets.has(n.left.text) && !isShadowedInScope(n.left)
          && isTimerAllocCall(unwrapExpr(n.right) ?? n.right)) {
          modTimerLets.add(n.left.text);
        }
        if (isCallExpression(n)) {
          const encFn = enclosingTopFn(n);
          const clearedVar = isTimerClearCall(n);
          if (clearedVar && ownTopLets.has(clearedVar) && encFn) {
            getSet(modClearedByFn, encFn).add(clearedVar);
          }
          if (encFn && isIdentifier(n.expression)) {
            getSet(modCallsByFn, encFn).add(n.expression.text);
          }
          if (id === 'events/wire-hooks' && isIdentifier(n.expression)) {
            const calleeName = n.expression.text;
            if (calleeName === 'registerRuntimeResetHook' && n.arguments[1]) {
              const arg2 = n.arguments[2];
              const rawPhase = arg2 && isStringLiteral(arg2) ? arg2.text : 'both';
              const phase = rawPhase === 'dispose' ? 'dispose' : (rawPhase === 'profile-switch' ? 'profile-switch' : 'both');
              recordTeardownRefs(n.arguments[1], phase);
            } else if ((calleeName === 'registerRuntimeHooks' || calleeName === 'registerTimerRuntime')
              && n.arguments[0] && isObjectLiteralExpression(n.arguments[0])) {
              for (const prop of n.arguments[0].properties) {
                if (isPropertyAssignment(prop) && isIdentifier(prop.name)
                  && (prop.name.text === 'onResetNotesSearch' || prop.name.text === 'detachForProfileSwitch')) {
                  recordTeardownRefs(prop.initializer, 'both');
                } else if (isShorthandPropertyAssignment(prop) && isIdentifier(prop.name)
                  && (prop.name.text === 'onResetNotesSearch' || prop.name.text === 'detachForProfileSwitch')) {
                  recordTeardownRefs(prop.name, 'both');
                }
              }
            }
          }
          if (id === 'runtime/container' && encFn === 'createAppRuntime' && isIdentifier(n.expression)) {
            const origin = localImportOrigins.get(n.expression.text);
            if (origin && origin.mod === 'runtime/state') {
              getSet(disposeRootsByMod, origin.mod).add(origin.orig);
              if (origin.orig === 'clearSessionDeleteArm') {
                getSet(profileSwitchRootsByMod, origin.mod).add(origin.orig);
              }
            }
          }
          if (id === 'runtime/container' && encFn === 'createAppRuntime' && isPropertyAccessExpression(n.expression)
            && n.expression.name.text === 'resetEphemeralForBackup') {
            // boundUi.resetEphemeralForBackup() invokes defaultUi's onClearSessionDeleteArm -> clearSessionDeleteArm()
            getSet(profileSwitchRootsByMod, 'runtime/state').add('clearSessionDeleteArm');
          }
        }
        if (n.kind === SyntaxKind.AnyKeyword) fail(`${rel}:${ln}: forbidden 'any'`);
        if (isNonNullExpression(n)) fail(`${rel}:${ln}: forbidden non-null assertion '!'`);
        if (isAsExpression(n) && isAsExpression(n.expression) && n.expression.type.kind === SyntaxKind.UnknownKeyword) {
          fail(`${rel}:${ln}: forbidden 'as unknown as' double-cast`);
        }
        if (isBinaryExpression(n) && (n.operatorToken.kind === SyntaxKind.EqualsEqualsToken
          || n.operatorToken.kind === SyntaxKind.ExclamationEqualsToken)) {
          fail(`${rel}:${ln}: forbidden loose equality '${nodeText(n.operatorToken, sf)}'`);
        }
        if (isPropertyAccessExpression(n)) {
          const prop = n.name.text;
          if (FORBIDDEN_SINKS.has(prop)) fail(`${rel}:${ln}: forbidden DOM sink '.${prop}'`);
          if (prop === 'dataset' && id !== 'core/dom') fail(`${rel}:${ln}: raw '.dataset' outside core/dom.ts`);
          if (n.questionDotToken && isCallExpression(n.expression)) {
            const callExpr = n.expression.expression;
            if (isIdentifier(callExpr) && NON_NULLABLE_DOM.has(callExpr.text)) {
              fail(`${rel}:${ln}: redundant optional chain on non-nullable '${callExpr.text}()'`);
            } else if (isPropertyAccessExpression(callExpr)
              && (NON_NULLABLE_DOM.has(callExpr.name.text) || callExpr.name.text === 'byTextArea')) {
              fail(`${rel}:${ln}: redundant optional chain on non-nullable '.${callExpr.name.text}()'`);
            }
          }
          if (isIdentifier(n.expression)) {
            const obj = n.expression.text;
            if (obj === 'document' && prop === 'write') fail(`${rel}:${ln}: forbidden 'document.write'`);
            if (obj === 'localStorage' && prop === 'setItem') {
              localStorageSetItemCount += 1;
              if (id !== 'core/utils') fail(`${rel}:${ln}: localStorage.setItem outside core/utils.ts`);
            }
            if (obj === 'document' && (DOM_FREE_CORE_STORAGE.has(id) || id === 'runtime/state' || id === 'runtime/container' || id === 'timer/fsm' || id === 'timer/engine')) {
              fail(`${rel}:${ln}: 'document.${prop}' forbidden in ${id}`);
            }
            if (obj === 'window' && (id === 'runtime/state' || id === 'runtime/container' || id === 'timer/fsm' || id === 'timer/engine' || (DOM_FREE_CORE_STORAGE.has(id) && !(id === 'storage/idb' && prop === 'indexedDB') && !(id === 'storage/scope' && prop === 'indexedDB')))) {
              fail(`${rel}:${ln}: 'window.${prop}' forbidden in ${id}`);
            }
            if (obj === 'globalThis' && DOM_FREE_CORE_STORAGE.has(id) && prop !== 'indexedDB' && prop !== 'crypto') {
              fail(`${rel}:${ln}: 'globalThis.${prop}' forbidden in ${id}`);
            }
          }
          const ch = chainOf(n);
          const rootName = ch[0];
          if (id === 'storage/idb' && ch.join('.') === 'window.indexedDB.open') {
            fail(`${rel}:${ln}: 'window.indexedDB.open' forbidden in storage/idb.ts (use globalThis.indexedDB)`);
          }
          if (rootName === 'state' && isWriteTarget(n) && id !== 'core/store' && id !== 'storage/engine') {
            fail(`${rel}:${ln}: direct write '${ch.join('.')}' outside core/store & storage/engine`);
          }
          if (rootName && UI_STORES.has(rootName) && isWriteTarget(n) && id !== 'runtime/state') {
            fail(`${rel}:${ln}: direct UI-store write '${ch.join('.')}' outside runtime/state.ts`);
          }
          if (rootName === 'timer' && isWriteTarget(n) && id !== 'timer/engine') {
            fail(`${rel}:${ln}: direct 'timer.*' mutation outside timer/engine.ts`);
          }
        }
        if (isElementAccessExpression(n)) {
          if (isIdentifier(n.expression) && n.expression.text === 'localStorage'
            && isStringLiteral(n.argumentExpression) && n.argumentExpression.text === 'setItem') {
            localStorageSetItemCount += 1;
            if (id !== 'core/utils') fail(`${rel}:${ln}: localStorage['setItem'] outside core/utils.ts`);
          }
          const ch = chainOf(n);
          const rootName = ch[0];
          if (rootName === 'state' && isWriteTarget(n) && id !== 'core/store' && id !== 'storage/engine') {
            fail(`${rel}:${ln}: direct write 'state[...]' outside core/store & storage/engine`);
          }
          if (rootName && UI_STORES.has(rootName) && isWriteTarget(n) && id !== 'runtime/state') {
            fail(`${rel}:${ln}: direct UI-store write '${rootName}[...]' outside runtime/state.ts`);
          }
        }
        if (isIdentifier(n)) {
          if (n.text === 'timerState' && id !== 'timer/engine') fail(`${rel}:${ln}: 'timerState' owned exclusively by timer/engine.ts`);
          if (SCOPE_PARAM_MODS.has(id) && FORBIDDEN_SCOPE_CONSTS.has(n.text)) fail(`${rel}:${ln}: hardcoded '${n.text}' forbidden in ${id}`);
          if ((id === 'runtime/state' || id === 'runtime/container') && n.text === 'HTMLElement') fail(`${rel}:${ln}: HTMLElement forbidden in ${id}.ts`);
        }
        if (isNewExpression(n) && isIdentifier(n.expression) && n.expression.text === 'Function') {
          fail(`${rel}:${ln}: forbidden 'new Function()'`);
        }
        if (isCallExpression(n)) {
          const callee = n.expression;
          const arg0 = n.arguments[0];
          if (isIdentifier(callee)) {
            const name = callee.text;
            if (name === 'eval' || name === 'importScripts') fail(`${rel}:${ln}: forbidden '${name}()'`);
            if ((name === 'setTimeout' || name === 'setInterval') && arg0
              && (isStringLiteral(arg0) || isNoSubstitutionTemplateLiteral(arg0) || isTemplateExpression(arg0))) {
              fail(`${rel}:${ln}: forbidden string-argument '${name}()'`);
            }
            if (name === 'lsSet' && arg0) lsSetCalls.push({ file: rel, line: ln, key: nodeText(arg0, sf).trim() });
            if (CENTRAL_HOOK_FNS.has(name) && id !== 'events/wire-hooks') fail(`${rel}:${ln}: '${name}()' must be wired in events/wire-hooks.ts`);
            if (id !== 'core/dom' && n.typeArguments && n.typeArguments.length > 0
              && (name === 'byId' || name === 'byIdOrNull' || name === 'closestEl' || name === 'closestFromEvent')) {
              fail(`${rel}:${ln}: explicit type arg on '${name}<...>()' outside core/dom.ts`);
            }
            if ((DOM_FREE_CORE_STORAGE.has(id) || id === 'runtime/state' || id === 'runtime/container' || id === 'timer/fsm' || id === 'timer/engine')
              && (NON_NULLABLE_DOM.has(name) || name === 'byIdOrNull' || name === 'byIdOrNullAs' || name === 'showToast')
              && !((id === 'runtime/state' || id === 'timer/engine') && name === 'showToast')) {
              fail(`${rel}:${ln}: DOM helper '${name}()' forbidden in ${id}`);
            }
            if (layer === 'views' && (name === 'writeDevicePrefs' || name === 'writeLiveTimer')) fail(`${rel}:${ln}: '${name}()' forbidden in views/`);
            if ((id === 'events/core' || id === 'events/temporal') && name === 'ensureDay') fail(`${rel}:${ln}: 'ensureDay()' forbidden in ${id}`);
            if (layer === 'actions' && name === 'renderActiveViewIf') fail(`${rel}:${ln}: 'renderActiveViewIf()' forbidden in actions/`);
            if (id === 'actions/goals' && name === 'invalidateViews') fail(`${rel}:${ln}: 'invalidateViews()' forbidden in actions/goals.ts`);
          } else if (isPropertyAccessExpression(callee)) {
            if (id !== 'core/dom' && n.typeArguments && n.typeArguments.length > 0 && callee.name.text === 'byId') {
              fail(`${rel}:${ln}: explicit type arg on '.byId<...>()' outside core/dom.ts`);
            }
            const ch = chainOf(callee);
            const joined = ch.join('.');
            const rootName = ch[0];
            const last = ch[ch.length - 1] ?? '';
            if (joined === 'Object.assign') {
              if (id === 'core/store' || id === 'runtime/state' || id === 'runtime/container' || id === 'timer/fsm' || id === 'timer/engine') fail(`${rel}:${ln}: Object.assign() forbidden in ${id}`);
              if (n.arguments.some((a) => isAsExpression(a))) fail(`${rel}:${ln}: Object.assign(... as ...) cast forbidden`);
              if (arg0 && id !== 'core/store' && id !== 'storage/engine') {
                const arg0Text = nodeText(arg0, sf).trim();
                if (arg0Text === 'state' || arg0Text.startsWith('state.')) {
                  fail(`${rel}:${ln}: Object.assign() mutating '${arg0Text}' outside core/store & storage/engine`);
                }
              }
            }
            if (CENTRAL_HOOK_MEMBERS.has(joined) && id !== 'events/wire-hooks') fail(`${rel}:${ln}: '${joined}()' must be wired in events/wire-hooks.ts`);
            if (rootName === 'state' && ch.length >= 3 && MUTATING_METHODS.has(last) && id !== 'core/store' && id !== 'storage/engine') {
              fail(`${rel}:${ln}: mutating state collection '${joined}()' outside core/store & storage/engine`);
            }
            if (rootName && UI_STORES.has(rootName) && ch.length >= 3 && MUTATING_METHODS.has(last) && id !== 'runtime/state') {
              fail(`${rel}:${ln}: mutating UI-store '${joined}()' outside runtime/state.ts`);
            }
            if (layer === 'views' && (joined.startsWith('storage.mutate') || joined === 'storage.replaceAll' || joined === 'noteRepo.save' || joined === 'noteRepo.deleteMany' || joined.startsWith('storage.notes.save') || joined.startsWith('storage.notes.delete'))) {
              fail(`${rel}:${ln}: persistence call '${joined}()' forbidden in views/`);
            }
            if ((id === 'events/core' || id === 'events/temporal')
              && (joined.startsWith('storage.mutate') || joined === 'storage.replaceAll' || joined === 'noteRepo.save' || joined === 'noteRepo.deleteMany' || joined === 'storage.saveNote' || joined.startsWith('storage.notes.save') || joined.startsWith('storage.notes.delete'))) {
              fail(`${rel}:${ln}: persistence call '${joined}()' forbidden in ${id}`);
            }
          }
        }
        n.forEachChild(visit);
      };
      visit(sf);
    }

    // 3. Tarjan SCC cycle detection (full src/ts/**/*.ts graph including import type / export type & src/ts/types/*)
    const tIdx = new Map<string, number>();
    const tLow = new Map<string, number>();
    const tStack: string[] = [];
    const onStack = new Set<string>();
    let nextIdx = 0;

    function strongconnect(v: string): void {
      tIdx.set(v, nextIdx);
      tLow.set(v, nextIdx);
      nextIdx += 1;
      tStack.push(v);
      onStack.add(v);
      for (const w of Array.from(allEdges.get(v) ?? []).sort()) {
        if (!tIdx.has(w)) {
          strongconnect(w);
          tLow.set(v, Math.min(tLow.get(v) ?? 0, tLow.get(w) ?? 0));
        } else if (onStack.has(w)) {
          tLow.set(v, Math.min(tLow.get(v) ?? 0, tIdx.get(w) ?? 0));
        }
      }
      if (tLow.get(v) === tIdx.get(v)) {
        const comp: string[] = [];
        while (true) {
          const w = tStack.pop();
          if (!w) break;
          onStack.delete(w);
          comp.push(w);
          if (w === v) break;
        }
        if (comp.length > 1) fail(`Circular ESM/type dependency SCC: [${comp.sort().join(', ')}]`);
      }
    }
    for (const v of Array.from(allEdges.keys()).sort()) if (!tIdx.has(v)) strongconnect(v);

    // 4. Audit tests/*.ts (zero any/@ts-*, bounded asRaw/suite casts, 0 direct EP.<store> / EP.runtime.ui.<store> writes, import usage)
    for (const f of testFiles) {
      const sf = parsed.get(f);
      if (!sf) continue;
      const rel = relPosix(f);
      scanCommentDirectives(sf, rel);
      const isSuite = rel.startsWith('tests/suites/');
      const isHarness = rel === 'tests/harness-entry.ts';
      const isUnitPure = rel === 'tests/unit-pure.ts';
      const unitAliases = new Map<string, string>();

      const visitTest = (n: Node): void => {
        const ln = lineOf(sf, n.getStart(sf));
        if (n.kind === SyntaxKind.AnyKeyword) fail(`${rel}:${ln}: forbidden 'any'`);
        if (isHarness && isImportDeclaration(n) && isStringLiteral(n.moduleSpecifier)
          && n.importClause && n.importClause.phaseModifier !== SyntaxKind.TypeKeyword && n.importClause.namedBindings
          && isNamedImports(n.importClause.namedBindings)) {
          const spec = n.moduleSpecifier.text;
          if (spec.startsWith('.')) {
            const clean = spec.endsWith('.ts') ? spec.slice(0, -3) : spec;
            const tgtId = resolvedToModId.get(path.resolve(path.dirname(f), `${clean}.ts`));
            if (tgtId) {
              for (const el of n.importClause.namedBindings.elements) {
                if (!el.isTypeOnly) getSet(importedVals, tgtId).add((el.propertyName ?? el.name).text);
              }
            }
          }
        }
        if (isUnitPure && isVariableDeclaration(n) && isIdentifier(n.name) && n.initializer
          && isAwaitExpression(n.initializer) && isCallExpression(n.initializer.expression)
          && n.initializer.expression.expression.kind === SyntaxKind.ImportKeyword) {
          const arg0 = n.initializer.expression.arguments[0];
          if (arg0 && isStringLiteral(arg0)) {
            const clean = arg0.text.endsWith('.ts') ? arg0.text.slice(0, -3) : arg0.text;
            const tgtId = resolvedToModId.get(path.resolve(path.dirname(f), `${clean}.ts`));
            if (tgtId) unitAliases.set(n.name.text, tgtId);
          }
        }
        if (isUnitPure && isPropertyAccessExpression(n) && isIdentifier(n.expression)) {
          const tgtId = unitAliases.get(n.expression.text);
          if (tgtId) getSet(importedVals, tgtId).add(n.name.text);
        }
        if (isCallExpression(n) && isIdentifier(n.expression) && n.expression.text === 'asRaw') asRawCount += 1;
        if (isSuite && isAsExpression(n) && !(isTypeReferenceNode(n.type)
          && isIdentifier(n.type.typeName) && n.type.typeName.text === 'const')) {
          suiteRawAsCount += 1;
        }
        if (isSuite || rel === 'tests/behavioral.ts') {
          const isEpUiStoreChain = (ch: readonly string[]): boolean =>
            (ch[0] === 'EP' && Boolean(ch[1]) && UI_STORES.has(ch[1] ?? ''))
            || (ch[0] === 'EP' && ch[1] === 'runtime' && ch[2] === 'ui' && Boolean(ch[3]) && UI_STORES.has(ch[3] ?? ''));
          if (isPropertyAccessExpression(n)) {
            const ch = chainOf(n);
            if (isEpUiStoreChain(ch) && isWriteTarget(n)) {
              fail(`${rel}:${ln}: direct test UI-store write '${ch.join('.')}' forbidden`);
            }
          }
          if (isCallExpression(n) && isPropertyAccessExpression(n.expression)) {
            const ch = chainOf(n.expression);
            if (isEpUiStoreChain(ch) && MUTATING_METHODS.has(ch[ch.length - 1] ?? '')) {
              fail(`${rel}:${ln}: mutating test UI-store '${ch.join('.')}()' forbidden`);
            }
          }
        }
        n.forEachChild(visitTest);
      };
      visitTest(sf);
    }
    if (asRawCount > 23) fail(`tests/ asRaw() count ${asRawCount} exceeds ceiling 23`);
    if (suiteRawAsCount > 10) fail(`tests/suites/ raw 'as' cast count ${suiteRawAsCount} exceeds ceiling 10`);

    // 5. Unimported exports, cross-file let writes, cross-file runtime exported types & lsSet allowlist
    for (const [id, exps] of exportedVals) {
      const imps = importedVals.get(id) ?? new Set<string>();
      for (const sym of exps) if (!imps.has(sym)) fail(`Unimported value export: ${id}.ts:${sym}`);
    }
    const letOwners = new Map<string, string[]>();
    for (const [owner, lets] of topLevelLets) {
      for (const sym of lets) {
        const arr = letOwners.get(sym) ?? [];
        arr.push(owner);
        letOwners.set(sym, arr);
      }
    }
    for (const f of runtimeFiles) {
      const sf = parsed.get(f);
      if (!sf) continue;
      const id = modRelId(f);
      const ownLets = topLevelLets.get(id) ?? new Set<string>();
      const visitLet = (n: Node): void => {
        if (isIdentifier(n) && isWriteTarget(n)) {
          const owners = letOwners.get(n.text);
          if (owners && !owners.includes(id) && !ownLets.has(n.text) && !isShadowedInScope(n)) {
            fail(`${relPosix(f)}:${lineOf(sf, n.getStart(sf))}: cross-file write to '${n.text}' (owned by ${owners.join(',')})`);
          }
        }
        n.forEachChild(visitLet);
      };
      visitLet(sf);
    }
    for (const [owner, tSyms] of runtimeExportedTypes) {
      for (const sym of Array.from(tSyms).sort()) {
        fail(`${owner}.ts exports interface/type '${sym}' outside src/ts/types/ (keep file-private or move to src/ts/types/)`);
      }
    }
    for (const c of lsSetCalls) if (!ALLOWED_LS_KEYS.has(c.key)) fail(`${c.file}:${c.line}: disallowed lsSet() key '${c.key}'`);
    if (localStorageSetItemCount !== 1) fail(`Expected 1 localStorage.setItem() across src/ts/, found ${localStorageSetItemCount}`);

    // 6. Semantic AST checks (schema v6 extractors, readonly guards, voice/friction symmetry, constants, bootstrap)
    const fnText = (mod: string, fn: string): string => {
      const decl = fnDeclsByMod.get(mod)?.get(fn);
      const sf = parsed.get(path.join(TS_DIR, `${mod}.ts`));
      return decl && sf ? nodeText(decl, sf) : '';
    };
    const schemaChecks: ReadonlyArray<[string, readonly string[]]> = [
      ['extractMetaClock', ['version', 'seq', 'updatedAt', 'notesUpdatedAt']],
      ['extractMetaConfig', ['dayWindow', 'dayCutoffMin', 'focusMin', 'restMin', 'autoRest', 'timerEndBehavior', 'floorUnit', 'defaultRhythm', 'seasons', 'restActivities', 'restRatingPrompt', 'voice', 'frictionRules']],
      ['extractMetaWorkspace', ['activeGoalContextId', 'activeDomainId']],
      ['extractMetaLocal', ['lastBackupAt', 'intentText', 'posture', 'lastRestIdx']],
      ['extractDevicePrefs', ['theme', 'grayscale', 'textScale', 'chime', 'railState', 'railModules', 'designCraft']],
      ['extractDay', ['dayMode', 'floorLocked', 'floorPinned', 'napFree', 'headline', 'friction', 'blocks', 'updatedAt']]
    ];
    for (const [fnName, fields] of schemaChecks) {
      const txt = fnText('storage/idb', fnName);
      if (!txt) fail(`storage/idb.ts missing ${fnName}()`);
      else for (const f of fields) if (!new RegExp(`\\b${f}\\b`).test(txt)) fail(`storage/idb.ts:${fnName}() missing '${f}'`);
    }
    const exDay = fnText('storage/idb', 'extractDay');
    if (exDay.includes('recoveryWins') || /\breview\b/.test(exDay)) fail('storage/idb.ts:extractDay() must not persist recoveryWins or review');
    const openDb = fnText('storage/idb', 'openDb');
    if (!openDb.includes('globalThis.indexedDB') || openDb.includes('deleteObjectStore') || openDb.includes('createIndex')) {
      fail('storage/idb.ts:openDb() must use globalThis.indexedDB without deleteObjectStore/createIndex');
    }
    if (!fnText('actions/focus', 'ensureWritable').includes('readonly')) fail('actions/focus.ts:ensureWritable() must guard readonly');
    if (!fnText('storage/engine', 'mutateDeviceWith').includes('isReadOnlyMode()')) fail('storage/engine.ts:mutateDeviceWith() must guard readonly');
    if (!fnText('storage/engine', 'commitSyncMutation').includes('createSliceRollback(')) fail('storage/engine.ts:commitSyncMutation() must use createSliceRollback()');
    if (!fnText('storage/dirty-flush', 'flushPending').includes('isReadOnlyMode()')) fail('storage/dirty-flush.ts:flushPending() must guard readonly');
    const delGoal = fnText('actions/goals', 'deleteSelectedGoal');
    if (!delGoal.includes('refStats.referencedBlocks > 0') || delGoal.includes('touchedDayKeys')) fail('actions/goals.ts:deleteSelectedGoal() missing history guard');
    if (!fnText('core/utils', 'makeId').includes('crypto.getRandomValues')) fail('core/utils.ts:makeId() must use crypto.getRandomValues');

    const voiceObj = unwrapExpr(constInitsByMod.get('core/constants')?.get('VOICE_COPY'));
    if (voiceObj && isObjectLiteralExpression(voiceObj)) {
      const pickKeys = (k: string): string[] => {
        const prop = voiceObj.properties.find((p): p is PropertyAssignment => isPropertyAssignment(p) && isIdentifier(p.name) && p.name.text === k);
        const obj = unwrapExpr(prop?.initializer);
        return obj && isObjectLiteralExpression(obj)
          ? obj.properties.flatMap((p) => (isPropertyAssignment(p) && isIdentifier(p.name) ? [p.name.text] : [])).sort()
          : [];
      };
      const ck = pickKeys('calm');
      const dk = pickKeys('direct');
      if (ck.length === 0 || JSON.stringify(ck) !== JSON.stringify(dk)) fail('core/constants.ts:VOICE_COPY calm/direct key mismatch');
      const nonConstSrc = runtimeFiles
        .filter((f) => modRelId(f) !== 'core/constants')
        .map((f) => parsed.get(f)?.text ?? '')
        .join('\n');
      const unusedVoiceKeys = ck.filter((k) => !new RegExp(`\\b${k}\\b`).test(nonConstSrc));
      if (unusedVoiceKeys.length > 0) fail(`core/constants.ts:VOICE_COPY unused keys: ${unusedVoiceKeys.join(', ')}`);
    } else {
      fail('core/constants.ts missing VOICE_COPY object literal');
    }

    const ruleIds = (name: string): string[] => {
      const arr = unwrapExpr(constInitsByMod.get('core/constants')?.get(name));
      if (!arr || !isArrayLiteralExpression(arr)) return [];
      const ids: string[] = [];
      for (const el of arr.elements) {
        if (!isObjectLiteralExpression(el)) continue;
        const idProp = el.properties.find((p): p is PropertyAssignment => isPropertyAssignment(p) && isIdentifier(p.name) && p.name.text === 'id');
        const init = idProp?.initializer;
        if (init && isStringLiteral(init)) ids.push(init.text);
        else if (init && isCallExpression(init)) {
          const a0 = init.arguments[0];
          if (a0 && isStringLiteral(a0)) ids.push(a0.text);
        }
      }
      return ids;
    };
    const cIds = ruleIds('CALM_FRICTION_RULES');
    const dIds = ruleIds('DIRECT_FRICTION_RULES');
    if (cIds.length < 5 || JSON.stringify(cIds) !== JSON.stringify(dIds)) fail('core/constants.ts friction rule symmetry failed');

    const sfConst = parsed.get(path.join(TS_DIR, 'core', 'constants.ts'));
    for (const [k, exp] of [['SCHEMA_VERSION', 6], ['IDB_VERSION', 6], ['NOTE_MAX_CHARS', 100000], ['MAX_NOTES', 5000]] as const) {
      const expr = constInitsByMod.get('core/constants')?.get(k);
      if (!expr || !sfConst || Number(nodeText(expr, sfConst)) !== exp) fail(`core/constants.ts:${k} must equal ${exp}`);
    }

    const bootTxt = parsed.get(path.join(TS_DIR, 'bootstrap.ts'))?.text ?? '';
    const idxRenderAll = bootTxt.indexOf('renderAll()');
    const idxWireEvents = bootTxt.indexOf('wireEvents()');
    const idxHydrate = bootTxt.indexOf('storage.hydrate()');
    if (!bootTxt.includes('wireAppHooks()') || !bootTxt.includes('bindAppRuntime(createAppRuntime(')
      || !bootTxt.includes('initAppNavigation()')
      || !bootTxt.includes('recordDiagnostic(')
      || bootTxt.indexOf('readDevicePrefs()') < 0 || bootTxt.indexOf('readDevicePrefs()') > idxRenderAll
      || idxWireEvents < 0 || idxWireEvents < idxRenderAll || idxHydrate < 0 || idxWireEvents > idxHydrate
      || !bootTxt.includes('.catch(')) {
      fail('bootstrap.ts missing expected wireAppHooks/bindAppRuntime/readDevicePrefs-before-renderAll/wireEvents-before-hydrate/initAppNavigation/diagnostic-guarded-hydrate sequence');
    }
    if (!fnText('actions/data', 'switchProfile').includes('getAppRuntime().resetForProfileSwitch()')) {
      fail('actions/data.ts:switchProfile() must delegate teardown/reset to getAppRuntime().resetForProfileSwitch()');
    }
    // Phase-aware timer-handle teardown governance: every top-level let assigned setTimeout/setInterval/requestAnimationFrame
    // must be cleared on BOTH 'dispose' AND 'profile-switch' (except explicitly app-global wall-clock handles)
    const DISPOSE_ONLY_TIMER_HANDLES = new Set(['runtime/state:calendarGuardId', 'runtime/state:calendarMinuteId']);
    const collectCleared = (
      roots: ReadonlySet<string>,
      clearedByFn: ReadonlyMap<string, Set<string>>,
      callsByFn: ReadonlyMap<string, Set<string>>
    ): Set<string> => {
      const reachable = new Set<string>();
      const seen = new Set<string>();
      const q = Array.from(roots);
      while (q.length > 0) {
        const curFn = q.pop();
        if (!curFn || seen.has(curFn)) continue;
        seen.add(curFn);
        for (const h of clearedByFn.get(curFn) ?? []) reachable.add(h);
        for (const callee of callsByFn.get(curFn) ?? []) {
          if (!seen.has(callee)) q.push(callee);
        }
      }
      return reachable;
    };
    for (const [modId, handles] of timerHandleLets) {
      if (handles.size === 0) continue;
      const clearedByFn = fnClearedTimerLets.get(modId) ?? new Map<string, Set<string>>();
      const callsByFn = fnLocalCalls.get(modId) ?? new Map<string, Set<string>>();
      const disposeCleared = collectCleared(disposeRootsByMod.get(modId) ?? new Set(), clearedByFn, callsByFn);
      const switchCleared = collectCleared(profileSwitchRootsByMod.get(modId) ?? new Set(), clearedByFn, callsByFn);
      for (const handle of Array.from(handles).sort()) {
        const fq = `${modId}:${handle}`;
        if (!disposeCleared.has(handle)) {
          fail(`${modId}.ts: top-level timer/rAF handle '${handle}' is not cleared on 'dispose' via events/wire-hooks.ts (or runtime/container.ts)`);
        }
        if (!DISPOSE_ONLY_TIMER_HANDLES.has(fq) && !switchCleared.has(handle)) {
          fail(`${modId}.ts: top-level timer/rAF handle '${handle}' is not cleared on 'profile-switch' (register phase 'both' in events/wire-hooks.ts)`);
        }
      }
    }
    // Directory & layer-prefix governance (extensible for v3 modules without brittle hardcoded file counts)
    const REQUIRED_RUNTIME_LAYERS = ['core', 'storage', 'runtime', 'timer', 'views', 'actions', 'platform', 'events'] as const;
    const layerCounts = new Map<string, number>();
    let hasBootstrap = false;
    for (const f of runtimeFiles) {
      const id = modRelId(f);
      const parts = id.split('/');
      if (id === 'bootstrap') {
        hasBootstrap = true;
        continue;
      }
      if (parts.length !== 2 || !(parts[0] && Object.prototype.hasOwnProperty.call(LAYER_RANK, parts[0]))) {
        fail(`src/ts/${id}.ts: runtime module must live directly inside a canonical layer directory (${REQUIRED_RUNTIME_LAYERS.join(', ')}) or bootstrap.ts`);
        continue;
      }
      layerCounts.set(parts[0], (layerCounts.get(parts[0]) ?? 0) + 1);
    }
    if (!hasBootstrap) fail('src/ts/bootstrap.ts entry module missing');
    for (const lyr of REQUIRED_RUNTIME_LAYERS) {
      if ((layerCounts.get(lyr) ?? 0) < 1) fail(`Canonical runtime layer src/ts/${lyr}/ must contain at least 1 module`);
    }
    const typeRelNames = new Set(typeFiles.map((f) => path.relative(TYPES_DIR, f).replace(/\\/g, '/')));
    if (!typeRelNames.has('index.ts') || !typeRelNames.has('dom-ids.generated.ts') || typeFiles.length < 10) {
      fail(`src/ts/types/ must include index.ts, dom-ids.generated.ts, and canonical type modules (found ${typeFiles.length})`);
    }
    for (const relType of typeRelNames) {
      if (relType.includes('/')) fail(`src/ts/types/${relType}: nested subdirectories forbidden under src/ts/types/`);
    }
    // Restored K17 structural & resilience invariants
    const idbTxt = parsed.get(path.join(TS_DIR, 'storage', 'idb.ts'))?.text ?? '';
    if (!idbTxt.includes('openCursor') || !idbTxt.includes('IDBKeyRange')) {
      fail('storage/idb.ts missing expected openCursor / IDBKeyRange streaming primitives');
    }
    const timerEngTxt = parsed.get(path.join(TS_DIR, 'timer', 'engine.ts'))?.text ?? '';
    if (!timerEngTxt.includes('TIMER_TRANSITIONS') || !timerEngTxt.includes('emitBlockLifecycle(')) {
      fail('timer/engine.ts missing expected TIMER_TRANSITIONS / emitBlockLifecycle primitives');
    }
    const evCoreTxt = parsed.get(path.join(TS_DIR, 'events', 'core.ts'))?.text ?? '';
    if (!evCoreTxt.includes('isCalendarGuardStale(') || !evCoreTxt.includes('pageshow') || !evCoreTxt.includes('visibilitychange')) {
      fail('events/core.ts missing expected iPadOS/mobile wake-resilience hooks');
    }
    for (const relView of ['views/dayline.ts', 'views/plan-views.ts', 'views/plan-sheet.ts']) {
      const vTxt = parsed.get(path.join(TS_DIR, relView))?.text ?? '';
      if (/\bstyle\s*=/.test(vTxt)) fail(`${relView}: inline 'style=' attribute forbidden in temporal TS`);
    }
  } finally {
    snapshot.dispose();
  }
} finally {
  api.close();
}

if (errors.length > 0) {
  console.error(`AST audit FAILED (${errors.length} error${errors.length === 1 ? '' : 's'}):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}
console.log(
  `AST audit passed: ${runtimeFiles.length} runtime + ${typeFiles.length} type + ${testFiles.length} test TS files `
  + `(0 cycles, 0 upward edges, 0 unsafe sinks/casts, 1 lsSet sink, ${asRawCount}/23 asRaw, ${suiteRawAsCount}/10 suite casts)`
);
