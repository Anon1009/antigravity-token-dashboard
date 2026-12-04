import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  watch,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  buildFamilyBreakdown,
  computeConversationMetrics,
  DEFAULT_CONTEXT_LIMIT,
  FALLBACK_MODELS,
  findTranscriptPath,
  isValidUuid,
  listModelFamilies,
  listRecentConversations,
  readJsonLinesFile,
  summarizeStepList,
} from './metrics.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(HERE, '..', '..');
const DATA_DIR = join(PLUGIN_ROOT, '.data');
const TIMINGS_DIR = join(DATA_DIR, 'timings');
const OBSERVED_DIR = join(DATA_DIR, 'observed');
const OVERRIDES_PATH = join(DATA_DIR, 'overrides.json');
const CATALOG_PATH = join(DATA_DIR, 'model-catalog.json');
const HTML_PATH = join(HERE, 'index.html');

const CATALOG_TTL_MS = 10 * 60 * 1000;
const CATALOG_RETRY_BACKOFF_MS = 15 * 1000;
const MAX_LS_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_WATCHED_CONVERSATIONS = 4;
const MAX_CACHED_CONVERSATIONS = 80;

try {
  mkdirSync(TIMINGS_DIR, { recursive: true });
  mkdirSync(OBSERVED_DIR, { recursive: true });
} catch {
  // Ignore startup mkdir errors on read-only environments.
}

function setBoundedMap(map, key, value, maxSize = MAX_CACHED_CONVERSATIONS) {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

// --- Safe Persistence Helpers -------------------------------------------------

function loadJsonFile(path, fallback) {
  if (!existsSync(path)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonFile(path, obj) {
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  const serialized = JSON.stringify(obj, null, 2);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmpPath, serialized, 'utf-8');
    try {
      renameSync(tmpPath, path);
    } catch {
      // Fallback on Windows if destination file is briefly locked by antivirus/indexer.
      writeFileSync(path, serialized, 'utf-8');
      try {
        unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup failure.
      }
    }
  } catch {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // Non-fatal persistence failure.
    }
  }
}

// --- Model Catalog via Language Server ----------------------------------------

let catalogCache = loadJsonFile(CATALOG_PATH, {});
let catalogNextRefreshAt = 0;
let catalogInFlight = null;

function lsRequest(method, body) {
  const addr = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!addr || !csrf) return Promise.reject(new Error('No language server address'));

  let base;
  try {
    base = new URL(addr.startsWith('http') ? addr : `http://${addr}`);
  } catch (err) {
    return Promise.reject(err);
  }

  const data = JSON.stringify(body);
  const transport = base.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      {
        hostname: base.hostname,
        port: base.port,
        path: `/exa.language_server_pb.LanguageServerService/${method}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf,
          'Content-Length': Buffer.byteLength(data),
        },
        timeout: 4000,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;
        let aborted = false;

        res.on('data', (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf-8');
          totalBytes += buf.length;
          if (totalBytes > MAX_LS_RESPONSE_BYTES) {
            aborted = true;
            req.destroy(new Error(`${method}: response exceeded size limit`));
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          if (aborted) return;
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`${method}: HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`${method}: timeout`)));
    req.on('error', reject);
    req.end(data);
  });
}

async function refreshModelCatalog() {
  const now = Date.now();
  if (now < catalogNextRefreshAt && Object.keys(catalogCache).length > 0) {
    return;
  }
  if (catalogInFlight) {
    return catalogInFlight;
  }

  catalogInFlight = (async () => {
    try {
      const resp = await lsRequest('GetAvailableModels', {
        metadata: { ideName: 'antigravity', extensionName: 'antigravity' },
      });
      const models = resp?.response?.models || resp?.models || {};
      const next = {};
      for (const [id, m] of Object.entries(models)) {
        const maxTokens = Number(m?.maxTokens) || 0;
        if (maxTokens > 0) {
          next[id] = {
            maxTokens,
            displayName: m.displayName || id,
          };
        }
      }
      if (Object.keys(next).length > 0) {
        catalogCache = next;
        catalogNextRefreshAt = Date.now() + CATALOG_TTL_MS;
        saveJsonFile(CATALOG_PATH, next);
      } else {
        catalogNextRefreshAt = Date.now() + CATALOG_RETRY_BACKOFF_MS;
      }
    } catch {
      // Retry sooner on transient LS startup failure instead of locking out for 10m.
      catalogNextRefreshAt = Date.now() + CATALOG_RETRY_BACKOFF_MS;
    } finally {
      catalogInFlight = null;
    }
  })();

  return catalogInFlight;
}

// --- Live Transcript Watcher & Observed Completion Cache ----------------------

const observedByConv = new Map(); // convId -> Map(stepIndex -> doneMs)
const knownStatusByConv = new Map(); // convId -> Map(stepIndex -> status)
const lastGoodStepsByConv = new Map(); // convId -> Array<step> (anti-flicker during Windows rewrite)
const watchersByConv = new Map(); // convId -> { watcher, timer, lastStamp, transcriptPath }
const allSessionsStepCache = new Map(); // convId -> { stamp, single }

function getObservedMap(convId) {
  if (observedByConv.has(convId)) {
    const existing = observedByConv.get(convId);
    setBoundedMap(observedByConv, convId, existing);
    return existing;
  }
  const saved = loadJsonFile(join(OBSERVED_DIR, `${convId}.json`), {});
  const map = new Map();
  for (const [k, v] of Object.entries(saved)) {
    const idx = Number(k);
    const ts = Number(v);
    if (Number.isInteger(idx) && idx >= 0 && Number.isFinite(ts) && ts > 0) {
      map.set(idx, ts);
    }
  }
  setBoundedMap(observedByConv, convId, map);
  return map;
}

function persistObservedMap(convId, map) {
  const obj = {};
  for (const [k, v] of map.entries()) {
    obj[String(k)] = v;
  }
  saveJsonFile(join(OBSERVED_DIR, `${convId}.json`), obj);
}

function fileStamp(path) {
  if (!path || !existsSync(path)) return '-';
  try {
    const st = statSync(path);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return '-';
  }
}

function readTranscriptStepsAntiFlicker(convId, transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  const steps = readJsonLinesFile(transcriptPath);
  const prevGood = lastGoodStepsByConv.get(convId);

  // Guard against transient 0-byte or truncated reads while Windows rewrites transcript.jsonl in place.
  if (prevGood && prevGood.length > 0 && steps.length < prevGood.length) {
    try {
      const st = statSync(transcriptPath);
      if (st.size === 0 || steps.length === 0) {
        return prevGood;
      }
    } catch {
      return prevGood;
    }
  }

  if (steps.length > 0) {
    setBoundedMap(lastGoodStepsByConv, convId, steps);
  }
  return steps;
}

function scanTranscriptForTransitions(convId, transcriptPath, { isInitial = false } = {}) {
  const steps = readTranscriptStepsAntiFlicker(convId, transcriptPath);
  if (!steps.length) return [];

  const observedMap = getObservedMap(convId);
  let known = knownStatusByConv.get(convId);
  if (!known) {
    known = new Map();
    isInitial = true;
  }
  setBoundedMap(knownStatusByConv, convId, known);

  let observedChanged = false;
  const now = Date.now();

  for (const s of steps) {
    if (s?.type !== 'PLANNER_RESPONSE') continue;
    const idx = Number(s.step_index);
    if (!Number.isInteger(idx) || idx < 0) continue;
    const status = String(s.status || '');
    const prev = known.get(idx);

    if (!isInitial && status === 'DONE' && prev !== 'DONE' && !observedMap.has(idx)) {
      observedMap.set(idx, now);
      observedChanged = true;
    }
    known.set(idx, status);
  }

  if (observedChanged) {
    persistObservedMap(convId, observedMap);
  }
  return steps;
}

function closeWatcherEntry(convId) {
  const state = watchersByConv.get(convId);
  if (!state) return;
  try {
    state.watcher?.close();
  } catch {
    // Ignore close error.
  }
  if (state.timer) clearInterval(state.timer);
  watchersByConv.delete(convId);
}

function evictOldWatchers(pinnedConvId) {
  if (watchersByConv.size <= MAX_WATCHED_CONVERSATIONS) return;
  for (const candidateId of watchersByConv.keys()) {
    if (watchersByConv.size <= MAX_WATCHED_CONVERSATIONS) break;
    if (candidateId === pinnedConvId) continue;
    closeWatcherEntry(candidateId);
  }
}

function ensureWatchingConversation(convId, transcriptPath, pinnedConvId = '') {
  if (!isValidUuid(convId) || !transcriptPath) return;

  if (watchersByConv.has(convId)) {
    const existing = watchersByConv.get(convId);
    // Refresh LRU order or recreate if transcriptPath switched (e.g. full -> compact).
    if (existing.transcriptPath === transcriptPath) {
      watchersByConv.delete(convId);
      watchersByConv.set(convId, existing);
      return;
    }
    closeWatcherEntry(convId);
  }

  scanTranscriptForTransitions(convId, transcriptPath, { isInitial: true });

  const targetFileLower = basename(transcriptPath).toLowerCase();
  const state = {
    watcher: null,
    timer: null,
    lastStamp: fileStamp(transcriptPath),
    transcriptPath,
  };
  const dir = dirname(transcriptPath);

  try {
    if (existsSync(dir)) {
      const fsWatcher = watch(dir, (_eventType, filename) => {
        if (!filename || String(filename).toLowerCase() === targetFileLower) {
          const nextStamp = fileStamp(transcriptPath);
          if (nextStamp !== state.lastStamp) {
            state.lastStamp = nextStamp;
            scanTranscriptForTransitions(convId, transcriptPath, { isInitial: false });
          }
        }
      });
      // Prevent unhandled 'error' events (e.g. Windows EPERM on folder lock/removal) from crashing Node.
      fsWatcher.on('error', () => {
        try {
          fsWatcher.close();
        } catch {
          // Ignore close error.
        }
        if (state.watcher === fsWatcher) {
          state.watcher = null;
        }
      });
      state.watcher = fsWatcher;
    }
  } catch {
    // Fallback to timer polling below.
  }

  state.timer = setInterval(() => {
    const nextStamp = fileStamp(transcriptPath);
    if (nextStamp !== state.lastStamp) {
      state.lastStamp = nextStamp;
      scanTranscriptForTransitions(convId, transcriptPath, { isInitial: false });
    }
  }, 400);
  if (typeof state.timer.unref === 'function') state.timer.unref();

  watchersByConv.set(convId, state);
  evictOldWatchers(pinnedConvId);
}

// --- Overrides ----------------------------------------------------------------

let overrides = loadJsonFile(OVERRIDES_PATH, {});

function getOverride(convId) {
  return overrides[convId] || {};
}

function setOverride(convId, { customLimit }) {
  const num = Number(customLimit);
  overrides[convId] = {
    customLimit: Number.isFinite(num) && num >= 1024 && num <= 100_000_000 ? Math.floor(num) : null,
  };
  saveJsonFile(OVERRIDES_PATH, overrides);
  return overrides[convId];
}

// --- Aggregate All Recent Conversations ---------------------------------------

function computeAllConversationsMetrics({ familyFilter = '', nowMs = Date.now() }) {
  const recent = listRecentConversations(60);
  const combinedHistory = [];
  let totalUserTurns = 0;
  let totalHookEvents = 0;
  let anyGenerating = false;

  for (const item of [...recent].reverse()) {
    const cid = item.conversationId;
    const timingPath = join(TIMINGS_DIR, `${cid}.jsonl`);
    const transcriptPath = findTranscriptPath(cid, []);
    const stamp = `${fileStamp(transcriptPath)}|${fileStamp(timingPath)}`;

    let cached = allSessionsStepCache.get(cid);
    if (!cached || cached.stamp !== stamp) {
      const hookEvents = readJsonLinesFile(timingPath);
      const steps = readTranscriptStepsAntiFlicker(cid, transcriptPath);
      const observedDoneMap = getObservedMap(cid);
      const single = computeConversationMetrics({
        conversationId: cid,
        steps,
        hookEvents,
        observedDoneMap,
        modelCatalog: catalogCache,
        familyFilter: '',
        nowMs,
      });
      if (steps.length > 0 || !cached) {
        cached = { stamp, single };
        setBoundedMap(allSessionsStepCache, cid, cached);
      }
    }

    const m = cached.single;
    totalUserTurns += m.totals?.userTurns || 0;
    totalHookEvents += m.hookEventsCount || 0;
    if (m.generating) anyGenerating = true;
    for (const h of m.history || []) {
      combinedHistory.push({
        ...h,
        conversationId: cid,
      });
    }
  }

  const byModel = buildFamilyBreakdown(combinedHistory);
  const normalizedFilter = String(familyFilter || '').trim();
  const filtered = normalizedFilter
    ? combinedHistory.filter((h) => h.familyId === normalizedFilter)
    : combinedHistory;

  const summary = summarizeStepList(filtered, {
    userTurns: totalUserTurns,
    limitTokens: DEFAULT_CONTEXT_LIMIT,
  });

  return {
    conversationId: 'all',
    scope: 'all',
    sessionsCount: recent.length,
    familyFilter: normalizedFilter || 'all',
    updatedAtMs: nowMs,
    generating: anyGenerating,
    activeElapsedMs: 0,
    hookActive: totalHookEvents > 0,
    hookEventsCount: totalHookEvents,
    model: {
      modelId: normalizedFilter || 'all',
      familyId: normalizedFilter || 'all',
      familyName: normalizedFilter || `全部模型 (${byModel.length} 类)`,
      displayName: `汇总 ${recent.length} 个会话`,
      maxTokens: DEFAULT_CONTEXT_LIMIT,
      source: 'aggregate',
    },
    ...summary,
    byModel,
    history: filtered.slice(-60),
    transcriptFound: recent.length > 0,
  };
}

// --- Sidecar Server -----------------------------------------------------------

const app = new SidecarApp();

app.page('/', () => {
  return new Response(readFileSync(HTML_PATH, 'utf-8'), {
    contentType: 'text/html; charset=utf-8',
    headers: { 'Cache-Control': 'no-store' },
  });
});

app.api(
  '/api/conversations',
  async () => {
    await refreshModelCatalog();
    const mergedModels = { ...FALLBACK_MODELS, ...catalogCache };
    const families = listModelFamilies(mergedModels);

    return {
      defaultConversationId: app.config.conversationId || '',
      recent: listRecentConversations(30),
      families,
    };
  },
  'GET'
);

app.api(
  '/api/stats',
  async (params) => {
    await refreshModelCatalog();
    const pinnedId = String(app.config.conversationId || '').trim();
    const rawConv = String(params?.conversationId || pinnedId).trim();
    const familyFilter =
      params?.family && params.family !== 'all' && String(params.family).length <= 64
        ? String(params.family).trim()
        : '';

    if (rawConv === 'all') {
      return computeAllConversationsMetrics({ familyFilter, nowMs: Date.now() });
    }

    let convId = rawConv;
    if (!isValidUuid(convId)) {
      const recent = listRecentConversations(1);
      convId = recent[0]?.conversationId || '';
    }

    if (!isValidUuid(convId)) {
      return {
        error: 'No active conversation detected yet.',
        conversationId: '',
      };
    }

    const timingPath = join(TIMINGS_DIR, `${convId}.jsonl`);
    const hookEvents = readJsonLinesFile(timingPath);
    const transcriptPath = findTranscriptPath(convId, hookEvents);

    ensureWatchingConversation(convId, transcriptPath, pinnedId);
    const steps = scanTranscriptForTransitions(convId, transcriptPath, { isInitial: false });
    const observedDoneMap = getObservedMap(convId);
    const override = getOverride(convId);

    const metrics = computeConversationMetrics({
      conversationId: convId,
      steps,
      hookEvents,
      observedDoneMap,
      modelCatalog: catalogCache,
      familyFilter,
      customLimit: override.customLimit ?? null,
      nowMs: Date.now(),
    });

    return {
      ...metrics,
      transcriptFound: Boolean(transcriptPath && existsSync(transcriptPath)),
    };
  },
  'GET'
);

app.api(
  '/api/override',
  async (rawBody) => {
    let data = rawBody;
    if (typeof rawBody === 'string') {
      if (rawBody.length > 16384) {
        return new Response(JSON.stringify({ error: 'Payload too large' }), {
          contentType: 'application/json',
          status: 413,
        });
      }
      try {
        data = JSON.parse(rawBody);
      } catch {
        data = {};
      }
    }
    const convId = String(data?.conversationId || app.config.conversationId || '').trim();
    if (!isValidUuid(convId)) {
      return new Response(JSON.stringify({ error: 'Invalid conversationId' }), {
        contentType: 'application/json',
        status: 400,
      });
    }
    const saved = setOverride(convId, {
      customLimit: data?.customLimit,
    });
    return { ok: true, override: saved };
  },
  'POST'
);

function cleanup() {
  for (const convId of [...watchersByConv.keys()]) {
    closeWatcherEntry(convId);
  }
  app.close().finally(() => process.exit(0));
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
process.on('uncaughtException', (err) => {
  console.error('[token-dashboard] uncaughtException:', err?.message || err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[token-dashboard] unhandledRejection:', reason?.message || reason);
});

await refreshModelCatalog();
if (isValidUuid(app.config.conversationId)) {
  const hookEvents = readJsonLinesFile(join(TIMINGS_DIR, `${app.config.conversationId}.jsonl`));
  const tp = findTranscriptPath(app.config.conversationId, hookEvents);
  ensureWatchingConversation(app.config.conversationId, tp, app.config.conversationId);
}
await app.run();
