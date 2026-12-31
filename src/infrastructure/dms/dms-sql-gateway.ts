/**
 * Aliyun DMS (Data Management Service) implementation of {@link SqlGateway}.
 *
 * Uses a {@link DmsBrowserBridge} to execute authenticated HTTP requests and
 * `onequery` WebSocket queries inside an open DMS SQL console page without
 * touching CSV exports or `UpdateSqlConsoleCache`.
 *
 * @module dsh-sqlboy/infrastructure/dms/dms-sql-gateway
 */

import type {
  DescribeTableCommand,
  ExecuteCommand,
  GatewayResult,
  ListTablesCommand,
  SqlGateway,
} from '../../application/ports.js'
import { GatewayError } from '../../application/ports.js'
import type { ColumnMeta } from '../../domain/column-meta.js'
import {
  decodeDmsConnectionId,
  type DmsDatabaseEntry,
  DmsQueryError,
  type DmsWsFrame,
  encodeDmsConnectionId,
  isProdEnvType,
  parseDmsDescribeRows,
  parseDmsMyDatabases,
  parseDmsPrecheck,
  parseDmsShowCreateRows,
  parseDmsTableMap,
  parseDmsWsResult,
} from '../../domain/dms-target.js'
import type { ConnectionTarget } from '../../domain/result-set.js'
import type { TableInfo } from '../../domain/table-meta.js'
import type { DmsBrowserBridge } from './dms-browser-bridge.js'

/** Cache lifetime for the authorized DMS database catalog (5 minutes). */
export const DMS_DATABASE_CACHE_TTL_MS = 5 * 60_000

/** Cache lifetime for per-database table listings and column metadata (10 minutes). */
export const DMS_TABLE_CACHE_TTL_MS = 10 * 60_000

/** Maximum number of table column metadata entries cached in memory. */
const MAX_COLUMN_CACHE_ENTRIES = 500

/** Precheck SQL types permitted when `readOnly` is enabled. */
export const DMS_READ_ONLY_SQL_TYPES: ReadonlySet<string> = new Set([
  'SELECT',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'EXPLAIN',
  'WITH',
])

/** Construction options for {@link DmsSqlGateway}. */
export interface DmsSqlGatewayOptions {
  /** Browser bridge executing code inside the DMS console page. */
  readonly bridge: DmsBrowserBridge
  /** Enforce read-only precheck gating on every executed statement. */
  readonly readOnly: boolean
  /** Retain only production databases (`product` / `prod`) when true. */
  readonly prodOnly: boolean
  /** Timeout applied to in-page `onequery` WebSocket queries (ms). */
  readonly queryTimeoutMs: number
}

/** Result returned by the in-page database catalog fetch script. */
export type DmsListDatabasesEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: true; readonly pages: readonly string[] }
  | { readonly ok: false; readonly error: string }

/** Result returned by the in-page table listing fetch script. */
export type DmsListTablesEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: true; readonly rawJson: string }
  | { readonly ok: false; readonly error: string }

/** Result returned by the in-page precheck + `onequery` WebSocket script. */
export type DmsExecuteEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: false; readonly stage: 'precheck'; readonly precheckRaw: string }
  | { readonly ok: false; readonly stage: 'readonly'; readonly precheckRaw: string; readonly blockedTypes: readonly string[] }
  | { readonly ok: false; readonly stage: 'credential' | 'ws'; readonly error: string }
  | { readonly ok: true; readonly precheckRaw: string; readonly frames: readonly DmsWsFrame[] }

/** Escape a MySQL/ADB/StarRocks identifier for safe wrapping in backticks. */
function quoteBacktickIdent(name: string): string {
  return '`' + name.replace(/`/gu, '``') + '`'
}

/** Convert a {@link DmsQueryError} into a {@link GatewayError}. */
function mapDmsQueryError(error: unknown): never {
  if (error instanceof DmsQueryError) {
    throw new GatewayError(error.code, error.message)
  }
  throw error
}

/** Shared in-page snippet detecting HTML login pages and auth/token error codes inside HTTP 200 bodies. */
const AUTH_EXPIRED_BODY_SNIPPET = `
const AUTH_ERROR_CODES = new Set([
  'ConsoleNeedLogin',
  'NeedLogin',
  'NotLogin',
  'UserNotLogin',
  'InvalidSecToken',
  'TokenInvalid',
  'CsrfTokenInvalid',
  'SessionTimeout',
]);
const isAuthExpiredBody = (text) => {
  const trimmed = typeof text === 'string' ? text.trimStart() : '';
  if (trimmed.startsWith('<')) return true;
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return false; }
  if (!parsed || typeof parsed !== 'object') return false;
  const candidates = [
    parsed.code,
    parsed.Code,
    parsed.errorCode,
    parsed.ErrorCode,
    parsed.data && parsed.data.code,
    parsed.data && parsed.data.Code,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && AUTH_ERROR_CODES.has(c.trim())) return true;
  }
  return false;
};
`

/**
 * In-page script fetching paginated `datasource/my/database/query/min`.
 * Keeps `credentials: 'include'` so browser cookies authenticate the call.
 */
const FETCH_MY_DATABASES_FN = AUTH_EXPIRED_BODY_SNIPPET + `
const pageSize = Number(arg.pageSize) || 100;
const maxPages = 50;
const pages = [];
for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
  const body = new URLSearchParams({
    pageNumber: String(pageNumber),
    pageSize: String(pageSize),
  });
  const res = await fetch('https://dms.aliyun.com/datasource/my/database/query/min', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (res.status === 401 || res.status === 403 || res.redirected) {
    return { authRequired: true };
  }
  const text = await res.text();
  if (isAuthExpiredBody(text)) {
    return { authRequired: true };
  }
  if (!res.ok) {
    return { ok: false, error: 'DMS database list HTTP ' + res.status };
  }
  pages.push(text);
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'Invalid DMS database list JSON' }; }
  const rows = parsed && Array.isArray(parsed.root) ? parsed.root : [];
  const total = parsed && typeof parsed.totalCount === 'number' ? parsed.totalCount : null;
  if (rows.length < pageSize) break;
  if (total !== null && pageNumber * pageSize >= total) break;
}
return { ok: true, pages };
`

/** In-page script fetching table names for one authorized DMS database. */
const FETCH_TABLES_FN = AUTH_EXPIRED_BODY_SNIPPET + `
const body = new URLSearchParams({
  dbId: String(arg.dbId),
  dbName: String(arg.dbName),
});
const res = await fetch('https://dms.aliyun.com/meta/table/list/name', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: body.toString(),
});
if (res.status === 401 || res.status === 403 || res.redirected) {
  return { authRequired: true };
}
const rawJson = await res.text();
if (isAuthExpiredBody(rawJson)) {
  return { authRequired: true };
}
if (!res.ok) {
  return { ok: false, error: 'DMS table list HTTP ' + res.status };
}
return { ok: true, rawJson };
`

/**
 * In-page script performing precheck (`GetSqlConsolePrecheckResult`) and
 * running the statement over the `onequery` WebSocket with one transparent
 * retry when a cached socket closes before returning any frame.
 *
 * Never calls `UpdateSqlConsoleCache` and never returns credential fields.
 */
const EXECUTE_DMS_QUERY_FN = AUTH_EXPIRED_BODY_SNIPPET + `
const cfg = window.ALIYUN_CONSOLE_CONFIG;
const secToken = cfg && typeof cfg.SEC_TOKEN === 'string' ? cfg.SEC_TOKEN : '';
if (!secToken) return { authRequired: true };

const dbId = String(arg.dbId);
const sql = String(arg.sql);
const maxRows = Number(arg.maxRows) || 200;
const readOnly = Boolean(arg.readOnly);
const timeoutMs = Math.max(1000, Number(arg.timeoutMs) || 60000);
const readOnlyTypes = new Set(Array.isArray(arg.readOnlyTypes) ? arg.readOnlyTypes : []);
const region = (arg.idc && String(arg.idc).trim()) || (cfg && typeof cfg.REGION_ID === 'string' ? cfg.REGION_ID.trim() : '');
if (!region) return { ok: false, stage: 'credential', error: 'DMS region could not be determined from database entry or console config' };
const apiRegion = (cfg && typeof cfg.REGION_ID === 'string' && cfg.REGION_ID.trim()) || region;

const postAction = async (action, params) => {
  const body = new URLSearchParams({
    product: 'dms',
    action,
    params: JSON.stringify(params),
    region: apiRegion,
    sec_token: secToken,
  });
  const res = await fetch('/data/api.json?_fetcher_=dms__' + action, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (res.status === 401 || res.status === 403 || res.redirected) {
    return { authRequired: true, text: '' };
  }
  const text = await res.text();
  if (isAuthExpiredBody(text)) {
    return { authRequired: true, text: '' };
  }
  if (!res.ok) {
    return { authRequired: false, httpError: 'DMS ' + action + ' HTTP ' + res.status, text };
  }
  return { authRequired: false, httpError: null, text };
};

const unwrapData = (rawText) => {
  let root;
  try { root = JSON.parse(rawText); } catch { return null; }
  if (!root || typeof root !== 'object') return null;
  if (root.data && typeof root.data === 'object') {
    if (root.data.Data && typeof root.data.Data === 'object') return root.data.Data;
    const first = root.data['0'];
    if (first && first.data && first.data.Data && typeof first.data.Data === 'object') return first.data.Data;
  }
  if (root.Data && typeof root.Data === 'object') return root.Data;
  return null;
};

const precheckResp = await postAction('GetSqlConsolePrecheckResult', {
  DbId: Number(dbId),
  Sql: sql,
  LoginToken: '',
});
if (precheckResp.authRequired) return { authRequired: true };
if (precheckResp.httpError) return { ok: false, stage: 'credential', error: precheckResp.httpError };

const precheckRaw = precheckResp.text;
const precheckData = unwrapData(precheckRaw);
if (!precheckData) return { ok: false, stage: 'precheck', precheckRaw };

const authOk = precheckData.AuthorizationResult && precheckData.AuthorizationResult.Authorized === true;
const reviewBlock = precheckData.SqlReviewResult && precheckData.SqlReviewResult.ReviewBlock === true;
if (!authOk || reviewBlock) {
  return { ok: false, stage: 'precheck', precheckRaw };
}

if (readOnly && Array.isArray(precheckData.SqlInfoList)) {
  const blockedTypes = [];
  for (const item of precheckData.SqlInfoList) {
    const t = item && typeof item.SqlType === 'string' ? item.SqlType.trim().toUpperCase() : '';
    if (t && !readOnlyTypes.has(t)) blockedTypes.push(t);
  }
  if (blockedTypes.length > 0) {
    return { ok: false, stage: 'readonly', precheckRaw, blockedTypes };
  }
}

const serverMaxRaw = precheckData.Attributes && precheckData.Attributes.ResultSetMaxReturnRow;
const serverMaxNum = Number(serverMaxRaw);
const effectiveCap = Number.isFinite(serverMaxNum) && serverMaxNum > 0
  ? Math.min(maxRows, Math.floor(serverMaxNum))
  : maxRows;

if (!window.__dshSqlboyDmsWs || typeof window.__dshSqlboyDmsWs !== 'object') {
  window.__dshSqlboyDmsWs = Object.create(null);
}
const wsCache = window.__dshSqlboyDmsWs;

const waitNextFrame = (ws, deadline) => new Promise((resolve, reject) => {
  const remain = deadline - Date.now();
  if (remain <= 0) { reject(new Error('DMS WebSocket timed out')); return; }
  const timer = setTimeout(() => { cleanup(); reject(new Error('DMS WebSocket timed out')); }, remain);
  const onMsg = (ev) => {
    cleanup();
    try { resolve(JSON.parse(String(ev.data))); } catch { reject(new Error('Invalid DMS WebSocket frame')); }
  };
  const onClose = () => { cleanup(); reject(new Error('DMS WebSocket closed')); };
  const onError = () => { cleanup(); reject(new Error('DMS WebSocket error')); };
  const cleanup = () => {
    clearTimeout(timer);
    ws.removeEventListener('message', onMsg);
    ws.removeEventListener('close', onClose);
    ws.removeEventListener('error', onError);
  };
  ws.addEventListener('message', onMsg, { once: true });
  ws.addEventListener('close', onClose, { once: true });
  ws.addEventListener('error', onError, { once: true });
});

const openFreshWs = async (deadline) => {
  const credResp = await postAction('CreateSqlConsoleCredential', {
    DbId: Number(dbId),
    LoginToken: '',
  });
  if (credResp.authRequired) return { authRequired: true };
  if (credResp.httpError) return { error: credResp.httpError };
  const credData = unwrapData(credResp.text);
  const keyField = credData ? (credData.AccessKey || credData.accessKey || '') : '';
  const secretField = credData ? (credData.AccessSecret || credData.accessSecret || '') : '';
  if (!keyField || !secretField) {
    return { error: 'DMS credential response missing required fields' };
  }
  const wsUrl = 'wss://onequery-' + region + '.proxy.dms.aliyuncs.com/service/ws';
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const remain = deadline - Date.now();
    if (remain <= 0) { try { ws.close(); } catch {} reject(new Error('DMS WebSocket connect timed out')); return; }
    const timer = setTimeout(() => { cleanup(); try { ws.close(); } catch {} reject(new Error('DMS WebSocket connect timed out')); }, remain);
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onErr);
      ws.removeEventListener('close', onClose);
    };
    const onOpen = () => { cleanup(); resolve(); };
    const onErr = () => { cleanup(); reject(new Error('DMS WebSocket connect failed')); };
    const onClose = () => { cleanup(); reject(new Error('DMS WebSocket closed before open')); };
    ws.addEventListener('open', onOpen, { once: true });
    ws.addEventListener('error', onErr, { once: true });
    ws.addEventListener('close', onClose, { once: true });
  });

  ws.send(JSON.stringify({ type: 'LOGIN', accessKey: keyField, accessSecret: secretField }));
  const loginAck = await waitNextFrame(ws, deadline);
  if (loginAck && String(loginAck.type || '').toUpperCase() === 'ERROR') {
    try { ws.close(); } catch {}
    return { error: loginAck.message || 'DMS WebSocket login failed' };
  }
  const wsLang = typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh';
  ws.send(JSON.stringify({
    type: 'SET',
    setInfos: {
      language: wsLang,
      binary_encoder: 'STRING',
      column_truncate: '16384',
    },
  }));
  const setAck = await waitNextFrame(ws, deadline);
  if (setAck && String(setAck.type || '').toUpperCase() === 'ERROR') {
    try { ws.close(); } catch {}
    return { error: setAck.message || 'DMS WebSocket SET failed' };
  }
  wsCache[dbId] = ws;
  return { ws };
};

const runQueryOnWs = (ws, deadline) => new Promise((resolve, reject) => {
  const frames = [];
  let rowTotal = 0;
  let sawFrame = false;
  const remain = deadline - Date.now();
  if (remain <= 0) { reject({ sawFrame, message: 'DMS query timed out' }); return; }
  const timer = setTimeout(() => { cleanup(); reject({ sawFrame, message: 'DMS query timed out' }); }, remain);
  const cleanup = () => {
    clearTimeout(timer);
    ws.removeEventListener('message', onMsg);
    ws.removeEventListener('close', onClose);
    ws.removeEventListener('error', onError);
  };
  const onMsg = (ev) => {
    let frame;
    try { frame = JSON.parse(String(ev.data)); } catch { return; }
    const fType = frame && typeof frame.type === 'string' ? frame.type.trim().toUpperCase() : '';
    if (fType === 'OK' || fType === 'SET' || fType === 'ACK' || fType === 'PONG') return;
    sawFrame = true;
    if (fType === 'ROWS' && Array.isArray(frame.rows)) {
      const space = Math.max(0, effectiveCap - rowTotal);
      if (space > 0) {
        const sliced = frame.rows.length > space ? frame.rows.slice(0, space) : frame.rows;
        rowTotal += sliced.length;
        frames.push({ ...frame, rows: sliced });
      }
      return;
    }
    frames.push(frame);
    if (fType === 'ERROR' || fType === 'EOF') {
      cleanup();
      resolve(frames);
    }
  };
  const onClose = () => { cleanup(); reject({ sawFrame, message: 'DMS WebSocket closed' }); };
  const onError = () => { cleanup(); reject({ sawFrame, message: 'DMS WebSocket error' }); };
  ws.addEventListener('message', onMsg);
  ws.addEventListener('close', onClose);
  ws.addEventListener('error', onError);
  try {
    ws.send(JSON.stringify({ type: 'QUERY', query: sql }));
  } catch (err) {
    cleanup();
    reject({ sawFrame, message: err instanceof Error ? err.message : String(err) });
  }
});

const deadline = Date.now() + timeoutMs;
for (let attempt = 0; attempt < 2; attempt += 1) {
  let ws = wsCache[dbId];
  let reused = false;
  if (ws && ws.readyState === 1) {
    reused = true;
  } else {
    delete wsCache[dbId];
    const opened = await openFreshWs(deadline);
    if (opened.authRequired) return { authRequired: true };
    if (opened.error) return { ok: false, stage: 'credential', error: opened.error };
    ws = opened.ws;
  }
  try {
    const frames = await runQueryOnWs(ws, deadline);
    return { ok: true, precheckRaw, frames };
  } catch (err) {
    delete wsCache[dbId];
    try { ws.close(); } catch {}
    const sawFrame = err && err.sawFrame === true;
    const message = err && typeof err.message === 'string' ? err.message : String(err);
    if (reused && !sawFrame && attempt === 0) continue;
    return { ok: false, stage: 'ws', error: message };
  }
}
return { ok: false, stage: 'ws', error: 'DMS query retry exhausted' };
`

/** Aliyun DMS implementation of {@link SqlGateway}. */
export class DmsSqlGateway implements SqlGateway {
  private dbCache: { readonly entries: readonly DmsDatabaseEntry[]; readonly fetchedAt: number } | null = null
  private readonly tableCache = new Map<string, { readonly tables: readonly TableInfo[]; readonly fetchedAt: number }>()
  private readonly columnCache = new Map<string, { readonly columns: readonly ColumnMeta[]; readonly fetchedAt: number }>()

  /**
   * @param options - browser bridge, safety flags, and query timeout.
   */
  constructor(private readonly options: DmsSqlGatewayOptions) {}

  /** Clear cached database, table, and column catalogs after a confirmed auth failure. */
  private invalidateCaches(): void {
    this.dbCache = null
    this.tableCache.clear()
    this.columnCache.clear()
  }

  /**
   * Run an in-page DMS script with one silent `forceReload` retry on auth/token
   * expiry. Clears local caches if authentication is still required afterward.
   */
  private async evaluateWithAuthRecovery<T extends { readonly authRequired: true } | { readonly ok: boolean }>(
    fnBody: string,
    arg: unknown,
    signal: AbortSignal,
  ): Promise<Exclude<T, { readonly authRequired: true }>> {
    let first: T
    try {
      first = await this.options.bridge.evaluateOnDms<T>(fnBody, arg, signal)
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'auth-required') {
        this.invalidateCaches()
      }
      throw err
    }
    if (!('authRequired' in first)) {
      return first as Exclude<T, { readonly authRequired: true }>
    }

    let retry: T
    try {
      retry = await this.options.bridge.evaluateOnDms<T>(fnBody, arg, signal, { forceReload: true })
    } catch (err) {
      if (err instanceof GatewayError && err.code === 'auth-required') {
        this.invalidateCaches()
      }
      throw err
    }
    if ('authRequired' in retry) {
      this.invalidateCaches()
      throw new GatewayError('auth-required', 'DMS login required')
    }
    return retry as Exclude<T, { readonly authRequired: true }>
  }

  /** Refresh or reuse the cached authorized DMS database entries. */
  private async loadDatabases(signal: AbortSignal): Promise<readonly DmsDatabaseEntry[]> {
    const now = Date.now()
    if (this.dbCache !== null && now - this.dbCache.fetchedAt < DMS_DATABASE_CACHE_TTL_MS) {
      return this.dbCache.entries
    }
    const result = await this.evaluateWithAuthRecovery<DmsListDatabasesEvalResult>(
      FETCH_MY_DATABASES_FN,
      { pageSize: 100 },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }

    const merged: DmsDatabaseEntry[] = []
    const seen = new Set<string>()
    for (const rawPage of result.pages) {
      let entries: DmsDatabaseEntry[]
      try {
        entries = parseDmsMyDatabases(rawPage)
      } catch (err) {
        mapDmsQueryError(err)
      }
      for (const entry of entries) {
        if (seen.has(entry.dbId)) continue
        seen.add(entry.dbId)
        if (this.options.prodOnly && !isProdEnvType(entry.envType)) continue
        merged.push(entry)
      }
    }

    this.dbCache = { entries: merged, fetchedAt: Date.now() }
    return merged
  }

  /**
   * Resolve an authorized DMS database entry for sibling DMS gateways such as
   * data-change orders.
   * @param connectionId - DMS connection id (`dms:<instanceId>:<dbType>`).
   * @param database - schema/database name.
   * @param signal - caller cancellation.
   * @returns the authorized {@link DmsDatabaseEntry}.
   */
  resolveAuthorizedDatabase(
    connectionId: string,
    database: string,
    signal: AbortSignal,
  ): Promise<DmsDatabaseEntry> {
    return this.resolveDatabaseEntry(connectionId, database, signal)
  }

  /** Resolve one authorized database entry by connection id and schema name. */
  private async resolveDatabaseEntry(
    connectionId: string,
    database: string | null,
    signal: AbortSignal,
  ): Promise<DmsDatabaseEntry> {
    const target = decodeDmsConnectionId(connectionId)
    if (target === null) {
      throw new GatewayError('gateway-error', 'Invalid DMS connection id')
    }
    const schemaName = (database ?? '').trim()
    if (schemaName.length === 0) {
      throw new GatewayError('gateway-error', 'DMS database is required')
    }
    const entries = await this.loadDatabases(signal)
    const entry = entries.find(
      item => item.instanceId === target.instanceId
        && item.dbType === target.dbType
        && item.schemaName === schemaName,
    )
    if (entry === undefined) {
      throw new GatewayError('permission-denied', 'DMS database not authorized: ' + schemaName)
    }
    return entry
  }

  /** Run one SQL statement through precheck + `onequery` WS and normalize the frames. */
  private async executeOnEntry(
    entry: DmsDatabaseEntry,
    sql: string,
    maxRows: number,
    signal: AbortSignal,
  ): Promise<GatewayResult> {
    const evalResult = await this.evaluateWithAuthRecovery<DmsExecuteEvalResult>(
      EXECUTE_DMS_QUERY_FN,
      {
        dbId: entry.dbId,
        idc: entry.idc,
        sql,
        maxRows,
        readOnly: this.options.readOnly,
        readOnlyTypes: [...DMS_READ_ONLY_SQL_TYPES],
        timeoutMs: this.options.queryTimeoutMs,
      },
      signal,
    )

    if (!evalResult.ok) {
      if (evalResult.stage === 'readonly') {
        throw new GatewayError(
          'permission-denied',
          'DMS read-only policy blocked SQL type: ' + evalResult.blockedTypes.join(', '),
        )
      }
      if (evalResult.stage === 'precheck') {
        let precheck
        try {
          precheck = parseDmsPrecheck(evalResult.precheckRaw)
        } catch (err) {
          mapDmsQueryError(err)
        }
        const message = precheck.errorMessage
          ?? (precheck.reviewBlock ? 'DMS SQL review blocked this query' : 'DMS query not authorized')
        throw new GatewayError('permission-denied', message)
      }
      throw new GatewayError('gateway-error', evalResult.error)
    }

    let precheck
    try {
      precheck = parseDmsPrecheck(evalResult.precheckRaw)
    } catch (err) {
      mapDmsQueryError(err)
    }
    if (!precheck.authorized) {
      throw new GatewayError('permission-denied', precheck.errorMessage ?? 'DMS query not authorized')
    }
    if (precheck.reviewBlock) {
      throw new GatewayError('permission-denied', precheck.errorMessage ?? 'DMS SQL review blocked this query')
    }
    if (this.options.readOnly) {
      const blocked = precheck.sqlTypes.filter(sqlType => !DMS_READ_ONLY_SQL_TYPES.has(sqlType))
      if (blocked.length > 0) {
        throw new GatewayError('permission-denied', 'DMS read-only policy blocked SQL type: ' + blocked.join(', '))
      }
    }

    try {
      return parseDmsWsResult(evalResult.frames, maxRows, precheck.maxReturnRow)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    const entries = await this.loadDatabases(signal)
    const groups = new Map<string, ConnectionTarget>()
    for (const entry of entries) {
      const id = encodeDmsConnectionId(entry.instanceId, entry.dbType)
      if (groups.has(id)) continue
      groups.set(id, {
        id,
        name: entry.alias,
        type: entry.dbType,
        host: entry.host,
        port: entry.port,
        database: null,
        description: entry.idc ?? entry.catalogName ?? null,
        source: 'dms',
        env: entry.envType.length > 0 ? entry.envType : null,
      })
    }
    return [...groups.values()]
  }

  /** @inheritdoc */
  async listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    const target = decodeDmsConnectionId(connectionId)
    if (target === null) return []
    const entries = await this.loadDatabases(signal)
    const names = new Set<string>()
    for (const entry of entries) {
      if (entry.instanceId === target.instanceId && entry.dbType === target.dbType) {
        names.add(entry.schemaName)
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  /** @inheritdoc */
  async listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]> {
    if (command.database === null || command.database.trim().length === 0) return []
    const now = Date.now()
    const target = decodeDmsConnectionId(command.connectionId)
    const schemaName = command.database.trim()
    if (target !== null && this.dbCache !== null) {
      const known = this.dbCache.entries.find(
        item => item.instanceId === target.instanceId
          && item.dbType === target.dbType
          && item.schemaName === schemaName,
      )
      if (known !== undefined) {
        const cached = this.tableCache.get(known.dbId)
        if (cached !== undefined && now - cached.fetchedAt < DMS_TABLE_CACHE_TTL_MS) {
          return [...cached.tables]
        }
      }
    }
    const entry = await this.resolveDatabaseEntry(command.connectionId, command.database, signal)
    const cached = this.tableCache.get(entry.dbId)
    if (cached !== undefined && now - cached.fetchedAt < DMS_TABLE_CACHE_TTL_MS) {
      return [...cached.tables]
    }
    const result = await this.evaluateWithAuthRecovery<DmsListTablesEvalResult>(
      FETCH_TABLES_FN,
      { dbId: entry.dbId, dbName: entry.schemaName },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    let tables: TableInfo[]
    try {
      tables = parseDmsTableMap(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
    this.tableCache.set(entry.dbId, { tables, fetchedAt: Date.now() })
    return [...tables]
  }

  /** @inheritdoc */
  async execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    if (command.sql.trim().length === 0) {
      throw new GatewayError('empty-sql', '')
    }
    const entry = await this.resolveDatabaseEntry(command.connectionId, command.database, signal)
    return await this.executeOnEntry(entry, command.sql, command.maxRows, signal)
  }

  /** @inheritdoc */
  async describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]> {
    const tableName = command.table.table.trim()
    if (tableName.length === 0) return []
    const tableLabel = command.table.qualified || tableName
    const dbName = command.table.schema ?? command.database
    const entry = await this.resolveDatabaseEntry(command.connectionId, dbName, signal)
    const cacheKey = entry.dbId + '\u0000' + tableName.toLowerCase()
    const cached = this.columnCache.get(cacheKey)
    if (cached !== undefined && Date.now() - cached.fetchedAt < DMS_TABLE_CACHE_TTL_MS) {
      return cached.columns.map(col => ({ ...col, table: tableLabel }))
    }
    const quotedTable = quoteBacktickIdent(tableName)
    let result: Awaited<ReturnType<DmsSqlGateway['executeOnEntry']>>
    try {
      result = await this.executeOnEntry(entry, 'SHOW FULL COLUMNS FROM ' + quotedTable, 500, signal)
    } catch (error) {
      if (!(error instanceof GatewayError) || error.code !== 'gateway-error') {
        throw error
      }
      result = await this.executeOnEntry(entry, 'DESCRIBE ' + quotedTable, 500, signal)
    }
    const columns = parseDmsDescribeRows(result, tableLabel)
    if (columns.length > 0) {
      this.columnCache.set(cacheKey, { columns, fetchedAt: Date.now() })
      if (this.columnCache.size > MAX_COLUMN_CACHE_ENTRIES) {
        const oldest = this.columnCache.keys().next().value
        if (oldest !== undefined) this.columnCache.delete(oldest)
      }
    }
    return columns
  }

  /**
   * Read a table's DDL via `SHOW CREATE TABLE`.
   * @param command - table and target DMS connection.
   * @param signal - caller cancellation.
   * @returns DDL text with truncation flag, or null when absent.
   */
  async readTableDdl(
    command: DescribeTableCommand,
    signal: AbortSignal,
  ): Promise<{ text: string; truncated: boolean } | null> {
    const tableName = command.table.table.trim()
    if (tableName.length === 0) return null
    const dbName = command.table.schema ?? command.database
    const entry = await this.resolveDatabaseEntry(command.connectionId, dbName, signal)
    const sql = 'SHOW CREATE TABLE ' + quoteBacktickIdent(tableName)
    const result = await this.executeOnEntry(entry, sql, 10, signal)
    return parseDmsShowCreateRows(result)
  }
}
