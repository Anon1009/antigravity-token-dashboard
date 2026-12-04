import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_CONTEXT_LIMIT = 1048576;

/**
 * Core base model families (ignoring thinking effort levels Low/Medium/High/XHigh),
 * ordered to match Antigravity 2.0's primary model selector, with standard API
 * reference pricing in USD per 1M tokens.
 */
export const CORE_MODEL_FAMILIES = [
  {
    familyId: 'gemini-4-neon',
    familyName: 'Gemini 4 Neon',
    shortName: 'Neon',
    maxTokens: 1048576,
    core: true,
    pricing: { input: 3.0, cacheRead: 0.15, output: 15.0 },
  },
  {
    familyId: 'gemini-4-carbon',
    familyName: 'Gemini 4 Carbon',
    shortName: 'Carbon',
    maxTokens: 1048576,
    core: true,
    pricing: { input: 4.0, cacheRead: 0.2, output: 20.0 },
  },
  {
    familyId: 'gemini-4-hydrogen',
    familyName: 'Gemini 4 Hydrogen',
    shortName: 'Hydrogen',
    maxTokens: 1048576,
    core: true,
    pricing: { input: 1.5, cacheRead: 0.075, output: 7.5 },
  },
  {
    familyId: 'orchestrator',
    familyName: 'Orchestrator',
    shortName: 'Orch',
    maxTokens: 1048576,
    core: true,
    pricing: { input: 3.0, cacheRead: 0.15, output: 15.0 },
  },
  {
    familyId: 'claude-opus-5-5',
    familyName: 'Claude Opus 5.5',
    shortName: 'Opus 5.5',
    maxTokens: 1000000,
    core: true,
    pricing: { input: 4.0, cacheRead: 0.2, output: 20.0 },
  },
  {
    familyId: 'claude-sonnet-5-5',
    familyName: 'Claude Sonnet 5.5',
    shortName: 'Sonnet 5.5',
    maxTokens: 1000000,
    core: true,
    pricing: { input: 2.0, cacheRead: 0.1, output: 10.0 },
  },
  {
    familyId: 'gemini-4-argon',
    familyName: 'Gemini 4 Argon',
    shortName: 'Argon',
    maxTokens: 1048576,
    core: false,
    pricing: { input: 4.0, cacheRead: 0.2, output: 20.0 },
  },
  {
    familyId: 'gemini-3.8-flash',
    familyName: 'Gemini 3.8 Flash',
    shortName: '3.8 Flash',
    maxTokens: 1048576,
    core: false,
    pricing: { input: 0.75, cacheRead: 0.075, output: 3.75 },
  },
  {
    familyId: 'gemini-3-flash',
    familyName: 'Gemini 3 Flash',
    shortName: '3 Flash',
    maxTokens: 1048576,
    core: false,
    pricing: { input: 0.5, cacheRead: 0.05, output: 3.0 },
  },
  {
    familyId: 'gemini-flash-lite',
    familyName: 'Gemini 3.5 Flash Lite',
    shortName: 'Flash Lite',
    maxTokens: 1048576,
    core: false,
    pricing: { input: 0.3, cacheRead: 0.03, output: 2.5 },
  },
];

const FAMILY_BY_ID = new Map(CORE_MODEL_FAMILIES.map((f) => [f.familyId, f]));

export const FALLBACK_MODELS = {
  'gemini-4-neon-xhigh': { displayName: 'Gemini 4 Neon (XHigh)', maxTokens: 1048576 },
  'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)', maxTokens: 1048576 },
  'gemini-4-neon-medium': { displayName: 'Gemini 4 Neon (Medium)', maxTokens: 1048576 },
  'gemini-4-neon-low': { displayName: 'Gemini 4 Neon (Low)', maxTokens: 1048576 },
  'gemini-4-carbon-high': { displayName: 'Gemini 4 Carbon (High)', maxTokens: 1048576 },
  'gemini-4-carbon-medium': { displayName: 'Gemini 4 Carbon (Medium)', maxTokens: 1048576 },
  'gemini-4-carbon-low': { displayName: 'Gemini 4 Carbon (Low)', maxTokens: 1048576 },
  'gemini-4-carbon-disabled': { displayName: 'Gemini 4 Carbon', maxTokens: 1048576 },
  'gemini-4-hydrogen-xhigh': { displayName: 'Gemini 4 Hydrogen (XHigh)', maxTokens: 1048576 },
  'gemini-4-hydrogen-high': { displayName: 'Gemini 4 Hydrogen (High)', maxTokens: 1048576 },
  'gemini-4-hydrogen-medium': { displayName: 'Gemini 4 Hydrogen (Medium)', maxTokens: 1048576 },
  'gemini-4-hydrogen-low': { displayName: 'Gemini 4 Hydrogen (Low)', maxTokens: 1048576 },
  'gemini-pro-orchestrator': { displayName: 'Orchestrator (Carbon)', maxTokens: 1048576 },
  'gemini-pro-orchestrator-neon': { displayName: 'Orchestrator (Neon)', maxTokens: 1048576 },
  'gemini-pro-orchestrator-argon': { displayName: 'Orchestrator (Argon)', maxTokens: 1048576 },
  'claude-opus-5-5-high': { displayName: 'Claude Opus 5.5 (High)', maxTokens: 1000000 },
  'claude-opus-5-5-medium': { displayName: 'Claude Opus 5.5 (Medium)', maxTokens: 1000000 },
  'claude-opus-5-5-low': { displayName: 'Claude Opus 5.5 (Low)', maxTokens: 1000000 },
  'claude-sonnet-5-5-high': { displayName: 'Claude Sonnet 5.5 (High)', maxTokens: 1000000 },
  'claude-sonnet-5-5-medium': { displayName: 'Claude Sonnet 5.5 (Medium)', maxTokens: 1000000 },
  'claude-sonnet-5-5-low': { displayName: 'Claude Sonnet 5.5 (Low)', maxTokens: 1000000 },
  'gemini-4-argon-high': { displayName: 'Gemini 4 Argon (High)', maxTokens: 1048576 },
  'gemini-4-argon-medium': { displayName: 'Gemini 4 Argon (Medium)', maxTokens: 1048576 },
  'gemini-4-argon-low': { displayName: 'Gemini 4 Argon (Low)', maxTokens: 1048576 },
  'gemini-3.8-flash-high': { displayName: 'Gemini 3.8 Flash (High)', maxTokens: 1048576 },
  'gemini-3.8-flash-medium': { displayName: 'Gemini 3.8 Flash (Medium)', maxTokens: 1048576 },
  'gemini-3.8-flash-low': { displayName: 'Gemini 3.8 Flash (Low)', maxTokens: 1048576 },
  'gemini-3-flash': { displayName: 'Gemini 3 Flash', maxTokens: 1048576 },
  'gemini-3.5-flash-lite': { displayName: 'Gemini 3.5 Flash Lite', maxTokens: 1048576 },
};

const DEFAULT_PRICING = { input: 2.0, cacheRead: 0.1, output: 10.0 };
const HIDDEN_MODEL_RE = /^(tab_|gemini-3\.1-flash-image)/i;
const THINKING_SUFFIX_RE = /\s*\((?:Low|Medium|High|XHigh|Tiered|Disabled)\)\s*$/i;
const USER_REQUEST_RE = /<USER_REQUEST>([\s\S]*?)(?:<\/USER_REQUEST>|$)/i;
const MODEL_SETTING_RE = /changed setting `Model Selection` from .*? to ([^\r\n.]+)\./i;

export function safeNonNegInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function safePositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function isValidUuid(id) {
  return typeof id === 'string' && UUID_RE.test(id.trim());
}

export function getAppDataDir() {
  if (process.env.ANTIGRAVITY_APP_DATA_DIR) {
    return process.env.ANTIGRAVITY_APP_DATA_DIR;
  }
  const geminiDir = process.env.ANTIGRAVITY_GEMINI_DIR || join(homedir(), '.gemini');
  return join(geminiDir, 'antigravity');
}

export function getGeminiDir() {
  return process.env.ANTIGRAVITY_GEMINI_DIR || join(homedir(), '.gemini');
}

/**
 * Maps any raw model ID / displayName (including Low/Medium/High/XHigh variants)
 * to its canonical base model family and exact per-1M-token USD pricing.
 */
export function resolveModelFamily(rawModelId, mergedCatalog = {}) {
  const raw = String(rawModelId || '').trim();
  if (!raw || raw.toLowerCase() === 'auto') {
    return {
      familyId: 'unknown',
      familyName: '未知 / Auto',
      shortName: 'Auto',
      displayName: 'Auto',
      maxTokens: DEFAULT_CONTEXT_LIMIT,
      pricing: DEFAULT_PRICING,
    };
  }

  const lower = raw.toLowerCase();
  const catalogEntry = mergedCatalog && typeof mergedCatalog === 'object' ? mergedCatalog[raw] : null;
  const fullDisplay = String(catalogEntry?.displayName || raw).trim() || raw;
  const maxTokens = safePositiveInt(catalogEntry?.maxTokens, DEFAULT_CONTEXT_LIMIT);

  let base = null;
  let stepPricingOverride = null;

  if (lower.includes('claude-opus-5-5') || lower.includes('claude opus 5.5')) {
    base = FAMILY_BY_ID.get('claude-opus-5-5');
  } else if (lower.includes('claude-sonnet-5-5') || lower.includes('claude sonnet 5.5')) {
    base = FAMILY_BY_ID.get('claude-sonnet-5-5');
  } else if (lower.startsWith('gemini-pro-orchestrator') || lower.startsWith('orchestrator')) {
    base = FAMILY_BY_ID.get('orchestrator');
    if (lower.includes('carbon') || lower === 'gemini-pro-orchestrator' || lower.includes('argon')) {
      stepPricingOverride = { input: 4.0, cacheRead: 0.2, output: 20.0 };
    }
  } else if (lower.includes('gemini-4-neon') || lower.includes('gemini 4 neon')) {
    base = FAMILY_BY_ID.get('gemini-4-neon');
  } else if (lower.includes('gemini-4-carbon') || lower.includes('gemini 4 carbon')) {
    base = FAMILY_BY_ID.get('gemini-4-carbon');
  } else if (
    lower.includes('gemini-4-hydrogen') ||
    lower.includes('gemini 4 hydrogen') ||
    lower === 'gemini-flash-worker-agy'
  ) {
    base = FAMILY_BY_ID.get('gemini-4-hydrogen');
  } else if (lower.includes('gemini-4-argon') || lower.includes('gemini 4 argon')) {
    base = FAMILY_BY_ID.get('gemini-4-argon');
  } else if (lower.includes('gemini-3.8-flash') || lower.includes('gemini 3.8 flash')) {
    base = FAMILY_BY_ID.get('gemini-3.8-flash');
  } else if (lower.includes('flash-lite') || lower.includes('flash lite') || lower.startsWith('gemini-2.5-flash')) {
    base = FAMILY_BY_ID.get('gemini-flash-lite');
  } else if (lower.includes('gemini-3-flash') || lower.includes('gemini 3 flash')) {
    base = FAMILY_BY_ID.get('gemini-3-flash');
  }

  if (base) {
    return {
      familyId: base.familyId,
      familyName: base.familyName,
      shortName: base.shortName,
      displayName: fullDisplay,
      maxTokens: safePositiveInt(base.maxTokens, maxTokens),
      pricing: stepPricingOverride || base.pricing,
    };
  }

  const strippedName = fullDisplay.replace(THINKING_SUFFIX_RE, '').trim() || raw;
  const slug = strippedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';
  return {
    familyId: slug,
    familyName: strippedName,
    shortName: strippedName.length > 12 ? strippedName.slice(0, 12) : strippedName,
    displayName: fullDisplay,
    maxTokens,
    pricing: DEFAULT_PRICING,
  };
}

export function computeTokenCostUsd(
  { inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 } = {},
  pricing = DEFAULT_PRICING
) {
  const safeIn = safeNonNegInt(inputTokens);
  const safeCache = safeNonNegInt(cacheReadTokens);
  const safeOut = safeNonNegInt(outputTokens);
  const pIn = Number.isFinite(Number(pricing?.input)) ? Math.max(0, Number(pricing.input)) : DEFAULT_PRICING.input;
  const pCache = Number.isFinite(Number(pricing?.cacheRead))
    ? Math.max(0, Number(pricing.cacheRead))
    : DEFAULT_PRICING.cacheRead;
  const pOut = Number.isFinite(Number(pricing?.output)) ? Math.max(0, Number(pricing.output)) : DEFAULT_PRICING.output;

  const inputCostUsd = (safeIn * pIn) / 1e6;
  const cacheCostUsd = (safeCache * pCache) / 1e6;
  const outputCostUsd = (safeOut * pOut) / 1e6;
  const totalCostUsd = inputCostUsd + cacheCostUsd + outputCostUsd;
  const cacheSavedUsd = (safeCache * Math.max(0, pIn - pCache)) / 1e6;
  return {
    inputCostUsd,
    cacheCostUsd,
    outputCostUsd,
    totalCostUsd,
    cacheSavedUsd,
  };
}

export function listModelFamilies(mergedModels = {}) {
  const map = new Map();
  for (const core of CORE_MODEL_FAMILIES) {
    if (core.core) {
      map.set(core.familyId, {
        familyId: core.familyId,
        familyName: core.familyName,
        shortName: core.shortName,
        maxTokens: core.maxTokens,
        core: true,
        pricing: core.pricing,
      });
    }
  }

  if (mergedModels && typeof mergedModels === 'object') {
    for (const [id, info] of Object.entries(mergedModels)) {
      if (!info || HIDDEN_MODEL_RE.test(id)) continue;
      const resolved = resolveModelFamily(id, mergedModels);
      if (resolved.familyId === 'unknown') continue;
      if (!map.has(resolved.familyId)) {
        const known = FAMILY_BY_ID.get(resolved.familyId);
        map.set(resolved.familyId, {
          familyId: resolved.familyId,
          familyName: resolved.familyName,
          shortName: resolved.shortName,
          maxTokens: resolved.maxTokens,
          core: Boolean(known?.core),
          pricing: resolved.pricing,
        });
      }
    }
  }

  return [...map.values()];
}

export function parseJsonLines(raw) {
  if (typeof raw !== 'string' || !raw) return [];
  const items = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        items.push(parsed);
      }
    } catch {
      // Ignore partial or corrupted line currently being flushed.
    }
  }
  return items;
}

export function readJsonLinesFile(filePath) {
  if (!filePath || !existsSync(filePath)) return [];
  try {
    return parseJsonLines(readFileSync(filePath, 'utf-8'));
  } catch {
    return [];
  }
}

function extractUserTitleFromContent(content) {
  if (typeof content !== 'string' || !content) return '';
  const match = content.match(USER_REQUEST_RE);
  let text = match ? match[1] : content;
  text = text
    .replace(/\uFFFD/g, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?(?:<\/ADDITIONAL_METADATA>|$)/gi, ' ')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?(?:<\/USER_SETTINGS_CHANGE>|$)/gi, ' ')
    .replace(/<[^>]*>?/g, ' ')
    .replace(/https?:\/\/github\.com\//gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > 26 ? `${text.slice(0, 26)}…` : text;
}

export function readTranscriptTitlePreview(transcriptPath, maxBytes = 65536) {
  if (!transcriptPath || !existsSync(transcriptPath)) return '';
  let fd = null;
  try {
    fd = openSync(transcriptPath, 'r');
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = readSync(fd, buf, 0, maxBytes, 0);
    if (bytesRead <= 0) return '';
    const head = buf.subarray(0, bytesRead).toString('utf-8').replace(/\uFFFD+$/g, '');

    for (const line of head.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let step = null;
      try {
        step = JSON.parse(trimmed);
      } catch {
        // Fallback when the very first USER_INPUT line is > maxBytes and truncated mid-JSON:
        if (trimmed.includes('"USER_INPUT"') && trimmed.includes('<USER_REQUEST>')) {
          const unescaped = trimmed.replace(/\\n/g, '\n').replace(/\\"/g, '"');
          const fallbackTitle = extractUserTitleFromContent(unescaped);
          if (fallbackTitle) return fallbackTitle;
        }
        continue;
      }
      if (step?.type !== 'USER_INPUT') continue;
      const title = extractUserTitleFromContent(step.content);
      if (title) return title;
    }
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
  return '';
}

/**
 * Prefers compact `transcript.jsonl` over `transcript_full.jsonl` (which hook payloads
 * report by default and can be 10x-50x larger due to inline tool outputs).
 */
export function findTranscriptPath(conversationId, hookEvents = []) {
  if (!isValidUuid(conversationId)) return null;

  for (let i = hookEvents.length - 1; i >= 0; i -= 1) {
    const p = hookEvents[i]?.transcriptPath;
    if (typeof p === 'string' && p) {
      if (/transcript_full\.jsonl$/i.test(p)) {
        const compactSibling = join(dirname(p), 'transcript.jsonl');
        if (existsSync(compactSibling)) return compactSibling;
      }
      if (existsSync(p)) return p;
    }
  }

  const appDataDir = getAppDataDir();
  const geminiDir = getGeminiDir();
  const candidates = [
    join(appDataDir, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    join(geminiDir, 'antigravity', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    join(geminiDir, 'antigravity-ide', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
    join(geminiDir, 'antigravity-cli', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

export function listRecentConversations(limit = 30) {
  const brainDir = join(getAppDataDir(), 'brain');
  if (!existsSync(brainDir)) return [];

  const entries = [];
  try {
    for (const dirent of readdirSync(brainDir, { withFileTypes: true })) {
      if (!dirent.isDirectory() || !isValidUuid(dirent.name)) continue;
      const transcriptPath = join(brainDir, dirent.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!existsSync(transcriptPath)) continue;
      try {
        const st = statSync(transcriptPath);
        entries.push({
          conversationId: dirent.name,
          transcriptPath,
          updatedAtMs: Number.isFinite(st.mtimeMs) ? st.mtimeMs : 0,
          size: safeNonNegInt(st.size),
        });
      } catch {
        // Ignore transient stat error.
      }
    }
  } catch {
    return [];
  }

  entries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return entries.slice(0, Math.max(1, safePositiveInt(limit, 30))).map(({ transcriptPath, ...rest }) => ({
    ...rest,
    title: readTranscriptTitlePreview(transcriptPath),
  }));
}

export function parseIsoMs(iso) {
  if (typeof iso !== 'string' || !iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > 0 ? t : null;
}

function deduplicateStepsByIndex(steps = []) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const byIdx = new Map();
  let syntheticIdx = 0;
  for (const s of steps) {
    if (!s || typeof s !== 'object') continue;
    const rawIdx = Number(s.step_index);
    const key = Number.isInteger(rawIdx) && rawIdx >= 0 ? rawIdx : `syn-${syntheticIdx++}`;
    byIdx.set(key, s);
  }
  return [...byIdx.values()].sort((a, b) => (Number(a.step_index) || 0) - (Number(b.step_index) || 0));
}

function detectActiveModel({ orderedSteps = [], plannerSteps = [], hookEvents = [], merged = {} }) {
  const lastPlannerIdx =
    plannerSteps.length > 0 ? Number(plannerSteps[plannerSteps.length - 1]?.step_index ?? -1) : -1;

  // 1. Check if the user switched Model Selection in UI after the latest planner response.
  for (let i = orderedSteps.length - 1; i >= 0; i -= 1) {
    const s = orderedSteps[i];
    if (Number(s?.step_index ?? -1) <= lastPlannerIdx) break;
    if (s?.type === 'USER_INPUT' && typeof s.content === 'string') {
      const m = s.content.match(MODEL_SETTING_RE);
      if (m && m[1]) {
        const switchedName = m[1].trim();
        if (switchedName.toLowerCase() !== 'none') {
          const fam = resolveModelFamily(switchedName, merged);
          return {
            modelId: switchedName,
            familyId: fam.familyId,
            familyName: fam.familyName,
            displayName: switchedName,
            maxTokens: fam.maxTokens,
            source: 'transcript',
          };
        }
      }
    }
  }

  // 2. Read exact model identifier recorded on the latest PLANNER_RESPONSE step.
  for (let i = plannerSteps.length - 1; i >= 0; i -= 1) {
    const stepModel = String(plannerSteps[i]?.model || '').trim();
    if (stepModel && stepModel.toLowerCase() !== 'auto') {
      const fam = resolveModelFamily(stepModel, merged);
      return {
        modelId: stepModel,
        familyId: fam.familyId,
        familyName: fam.familyName,
        displayName: fam.displayName,
        maxTokens: fam.maxTokens,
        source: 'transcript',
      };
    }
  }

  // 3. Fallback to lifecycle hook modelName.
  for (let i = hookEvents.length - 1; i >= 0; i -= 1) {
    const hookModel = String(hookEvents[i]?.modelName || '').trim();
    if (hookModel && hookModel.toLowerCase() !== 'auto') {
      const fam = resolveModelFamily(hookModel, merged);
      return {
        modelId: hookModel,
        familyId: fam.familyId,
        familyName: fam.familyName,
        displayName: fam.displayName,
        maxTokens: fam.maxTokens,
        source: 'hook+catalog',
      };
    }
  }

  return {
    modelId: 'auto',
    familyId: 'unknown',
    familyName: 'Auto',
    displayName: 'Auto (默认 1M)',
    maxTokens: DEFAULT_CONTEXT_LIMIT,
    source: 'default',
  };
}

function matchPreInvocations(plannerSteps, preInvocations) {
  const matched = new Map();
  if (!preInvocations.length || !plannerSteps.length) return matched;

  for (let k = 0; k < preInvocations.length; k += 1) {
    const pre = preInvocations[k];
    const startIdx = Number.isFinite(Number(pre.initialNumSteps))
      ? Number(pre.initialNumSteps)
      : 0;
    const nextPre = preInvocations[k + 1];
    const endIdx = nextPre && Number.isFinite(Number(nextPre.initialNumSteps))
      ? Number(nextPre.initialNumSteps)
      : Number.POSITIVE_INFINITY;

    const candidate = plannerSteps.find(
      (s) => Number(s.step_index) >= startIdx && Number(s.step_index) < endIdx && !matched.has(Number(s.step_index))
    );
    if (candidate) {
      matched.set(Number(candidate.step_index), pre);
    }
  }
  return matched;
}

export function summarizeStepList(historySteps = [], { userTurns = 0, limitTokens = DEFAULT_CONTEXT_LIMIT } = {}) {
  let totalNetInput = 0;
  let totalCacheRead = 0;
  let totalOutput = 0;
  let measuredOutput = 0;
  let measuredDurationMs = 0;
  let measuredCalls = 0;
  let peakTokPerSec = null;

  let inputCostUsd = 0;
  let cacheCostUsd = 0;
  let outputCostUsd = 0;
  let totalCostUsd = 0;
  let cacheSavedUsd = 0;

  for (const h of historySteps) {
    totalNetInput += safeNonNegInt(h.inputTokens);
    totalCacheRead += safeNonNegInt(h.cacheReadTokens);
    totalOutput += safeNonNegInt(h.outputTokens);

    inputCostUsd += Number.isFinite(h.cost?.inputCostUsd) ? h.cost.inputCostUsd : 0;
    cacheCostUsd += Number.isFinite(h.cost?.cacheCostUsd) ? h.cost.cacheCostUsd : 0;
    outputCostUsd += Number.isFinite(h.cost?.outputCostUsd) ? h.cost.outputCostUsd : 0;
    totalCostUsd += Number.isFinite(h.cost?.totalCostUsd) ? h.cost.totalCostUsd : 0;
    cacheSavedUsd += Number.isFinite(h.cost?.cacheSavedUsd) ? h.cost.cacheSavedUsd : 0;

    if (Number.isFinite(h.tokPerSec) && Number.isFinite(h.durationMs) && h.durationMs > 0) {
      measuredCalls += 1;
      measuredOutput += safeNonNegInt(h.outputTokens);
      measuredDurationMs += h.durationMs;
      if (peakTokPerSec == null || h.tokPerSec > peakTokPerSec) {
        peakTokPerSec = h.tokPerSec;
      }
    }
  }

  const measuredEntries = historySteps.filter((h) => Number.isFinite(h.tokPerSec));
  const latestMeasured = measuredEntries[measuredEntries.length - 1] || null;
  const lastStep = historySteps[historySteps.length - 1] || null;

  const totalPromptTokens = totalNetInput + totalCacheRead;
  const sessionCacheHitRate =
    totalPromptTokens > 0 ? (totalCacheRead / totalPromptTokens) * 100 : null;

  const safeLimit = safePositiveInt(limitTokens, DEFAULT_CONTEXT_LIMIT);
  const currentContextTokens = lastStep ? safeNonNegInt(lastStep.promptTokens) : 0;
  const projectedNextTokens = lastStep
    ? safeNonNegInt(lastStep.promptTokens) + safeNonNegInt(lastStep.outputTokens)
    : 0;
  const contextPercent = safeLimit > 0 ? (currentContextTokens / safeLimit) * 100 : 0;
  const projectedPercent = safeLimit > 0 ? (projectedNextTokens / safeLimit) * 100 : 0;

  return {
    speed: {
      latestTokPerSec: latestMeasured?.tokPerSec ?? null,
      latestDurationMs: latestMeasured?.durationMs ?? null,
      latestOutputTokens: latestMeasured?.outputTokens ?? null,
      latestTimingQuality: latestMeasured?.timingQuality ?? 'unmeasured',
      latestStepIndex: latestMeasured?.stepIndex ?? null,
      avgTokPerSec:
        measuredDurationMs > 0 && measuredOutput > 0
          ? measuredOutput / (measuredDurationMs / 1000)
          : null,
      peakTokPerSec,
      measuredCalls,
      totalCalls: historySteps.length,
    },
    cache: {
      latestHitRate: lastStep?.cacheHitRate ?? null,
      latestCacheRead: lastStep?.cacheReadTokens ?? 0,
      latestNetInput: lastStep?.inputTokens ?? 0,
      sessionHitRate: sessionCacheHitRate,
      totalCacheRead,
      totalNetInput,
    },
    totals: {
      totalAllTokens: totalPromptTokens + totalOutput,
      totalNetInput,
      totalCacheRead,
      totalPromptTokens,
      totalOutput,
      userTurns: safeNonNegInt(userTurns),
      plannerCalls: historySteps.length,
    },
    cost: {
      totalCostUsd,
      inputCostUsd,
      cacheCostUsd,
      outputCostUsd,
      cacheSavedUsd,
      latestStepCostUsd: Number.isFinite(lastStep?.cost?.totalCostUsd) ? lastStep.cost.totalCostUsd : 0,
    },
    context: {
      currentTokens: currentContextTokens,
      projectedNextTokens,
      limitTokens: safeLimit,
      percent: contextPercent,
      projectedPercent,
    },
  };
}

export function buildFamilyBreakdown(historySteps = []) {
  const byFam = new Map();
  for (const h of historySteps) {
    const fid = h.familyId || 'unknown';
    let bucket = byFam.get(fid);
    if (!bucket) {
      bucket = {
        familyId: fid,
        familyName: h.familyName || '未知 / Auto',
        shortName: h.familyShortName || 'Auto',
        maxTokens: safePositiveInt(h.familyMaxTokens, DEFAULT_CONTEXT_LIMIT),
        pricing: h.pricing || DEFAULT_PRICING,
        steps: [],
      };
      byFam.set(fid, bucket);
    }
    bucket.steps.push(h);
  }

  const rows = [];
  for (const bucket of byFam.values()) {
    const summary = summarizeStepList(bucket.steps, {
      userTurns: 0,
      limitTokens: bucket.maxTokens,
    });
    rows.push({
      familyId: bucket.familyId,
      familyName: bucket.familyName,
      shortName: bucket.shortName,
      maxTokens: bucket.maxTokens,
      pricing: bucket.pricing,
      calls: summary.totals.plannerCalls,
      avgTokPerSec: summary.speed.avgTokPerSec,
      peakTokPerSec: summary.speed.peakTokPerSec,
      inputTokens: summary.totals.totalNetInput,
      cacheReadTokens: summary.totals.totalCacheRead,
      outputTokens: summary.totals.totalOutput,
      totalTokens: summary.totals.totalAllTokens,
      cacheHitRate: summary.cache.sessionHitRate,
      costUsd: summary.cost.totalCostUsd,
      savedUsd: summary.cost.cacheSavedUsd,
    });
  }

  rows.sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);
  return rows;
}

export function computeConversationMetrics({
  conversationId,
  steps = [],
  hookEvents = [],
  observedDoneMap = new Map(),
  modelCatalog = {},
  familyFilter = '',
  customLimit = null,
  nowMs = Date.now(),
}) {
  const mergedCatalog = { ...FALLBACK_MODELS, ...(modelCatalog && typeof modelCatalog === 'object' ? modelCatalog : {}) };
  const orderedSteps = deduplicateStepsByIndex(steps);
  const validHooks = Array.isArray(hookEvents)
    ? hookEvents.filter((e) => e && typeof e === 'object' && Number.isFinite(Number(e.tsMs)))
    : [];
  const sortedHooks = [...validHooks].sort((a, b) => Number(a.tsMs) - Number(b.tsMs));

  const preInvocations = sortedHooks.filter((e) => e.event === 'PreInvocation');
  const postInvocations = sortedHooks.filter((e) => e.event === 'PostInvocation');
  const stopEvents = sortedHooks.filter((e) => e.event === 'Stop');

  const userTurns = orderedSteps.filter((s) => s.type === 'USER_INPUT').length;
  const plannerSteps = orderedSteps.filter((s) => s.type === 'PLANNER_RESPONSE');
  const preMatchMap = matchPreInvocations(plannerSteps, preInvocations);

  const detectedActive = detectActiveModel({
    orderedSteps,
    plannerSteps,
    hookEvents: sortedHooks,
    merged: mergedCatalog,
  });

  const safeObservedMap = observedDoneMap instanceof Map ? observedDoneMap : new Map();
  const allHistory = [];

  for (let idx = 0; idx < plannerSteps.length; idx += 1) {
    const step = plannerSteps[idx];
    const stepIndex = Number.isInteger(Number(step.step_index)) ? Number(step.step_index) : idx;
    const inputTokens = safeNonNegInt(step.input_tokens);
    const cacheReadTokens = safeNonNegInt(step.cache_read_tokens);
    const outputTokens = safeNonNegInt(step.output_tokens);
    const promptTokens = inputTokens + cacheReadTokens;
    const cacheHitRate = promptTokens > 0 ? (cacheReadTokens / promptTokens) * 100 : null;

    const preHook = preMatchMap.get(stepIndex);
    const rawStepModel = String(step.model || preHook?.modelName || detectedActive.modelId || '').trim();
    const fam = resolveModelFamily(rawStepModel, mergedCatalog);
    const stepCost = computeTokenCostUsd({ inputTokens, cacheReadTokens, outputTokens }, fam.pricing);

    const createdAtMs = parseIsoMs(step.created_at);
    const hookStartMs = Number.isFinite(Number(preHook?.tsMs)) ? Number(preHook.tsMs) : null;
    const startMs = hookStartMs ?? createdAtMs;
    const hasHookStart = hookStartMs != null;

    const nextPlanner = plannerSteps[idx + 1];
    const nextUser = orderedSteps.find(
      (s) => Number(s.step_index) > stepIndex && s.type === 'USER_INPUT'
    );
    const boundaryStepIdx = Math.min(
      nextPlanner ? Number(nextPlanner.step_index) : Number.POSITIVE_INFINITY,
      nextUser ? Number(nextUser.step_index) : Number.POSITIVE_INFINITY
    );

    const nextPre = preInvocations.find((e) => Number(e.tsMs) > (startMs ?? 0));
    const isFinalBeforeStopBoundary = boundaryStepIdx === (nextUser ? Number(nextUser.step_index) : Number.POSITIVE_INFINITY);

    const intermediateToolSteps = orderedSteps.filter(
      (s) =>
        Number(s.step_index) > stepIndex &&
        Number(s.step_index) < boundaryStepIdx &&
        s.type === 'GENERIC'
    );

    let endMs = null;
    let timingQuality = 'unmeasured';

    // 1. Exact Stop hook right after this final response (before any next PreInvocation).
    if (startMs != null && (idx === plannerSteps.length - 1 || isFinalBeforeStopBoundary)) {
      const stop = stopEvents.find(
        (e) => Number(e.tsMs) >= startMs && (!nextPre || Number(e.tsMs) <= Number(nextPre.tsMs))
      );
      if (stop) {
        endMs = Number(stop.tsMs);
        timingQuality = hasHookStart ? 'hook' : 'watch';
      }
    }

    // 2. Live watcher timestamp captured when this step transitioned to DONE.
    if (endMs == null && startMs != null && safeObservedMap.has(stepIndex)) {
      const watchedMs = Number(safeObservedMap.get(stepIndex));
      if (Number.isFinite(watchedMs) && watchedMs >= startMs) {
        endMs = watchedMs;
        timingQuality = hasHookStart ? 'hook+watch' : 'watch';
      }
    }

    // 3. PostInvocation hook when no intermediate tool execution occurred (pure model response).
    if (endMs == null && startMs != null && intermediateToolSteps.length === 0) {
      const post = postInvocations.find(
        (e) => Number(e.tsMs) >= startMs && (!nextPre || Number(e.tsMs) <= Number(nextPre.tsMs))
      );
      if (post) {
        endMs = Number(post.tsMs);
        timingQuality = hasHookStart ? 'hook' : 'watch';
      }
    }

    // 4. Fallback for historical tool-calling responses: first GENERIC tool step creation time.
    if (endMs == null && startMs != null && intermediateToolSteps.length > 0) {
      const toolCreatedMs = parseIsoMs(intermediateToolSteps[0]?.created_at);
      if (toolCreatedMs != null && toolCreatedMs - startMs >= 1000 && toolCreatedMs - startMs <= 600000) {
        endMs = toolCreatedMs;
        timingQuality = 'estimated';
      }
    }

    let durationMs = null;
    let tokPerSec = null;
    if (startMs != null && endMs != null && step.status === 'DONE') {
      const rawDt = endMs - startMs;
      if (Number.isFinite(rawDt) && rawDt >= 50 && rawDt <= 600000) {
        durationMs = rawDt;
        if (outputTokens > 0) {
          const rate = outputTokens / (durationMs / 1000);
          if (Number.isFinite(rate) && rate > 0 && rate <= 10000) {
            tokPerSec = rate;
          }
        }
      }
    }

    allHistory.push({
      stepIndex,
      status: String(step.status || 'UNKNOWN'),
      createdAt: typeof step.created_at === 'string' ? step.created_at : null,
      model: rawStepModel || null,
      modelDisplayName: fam.displayName,
      familyId: fam.familyId,
      familyName: fam.familyName,
      familyShortName: fam.shortName,
      familyMaxTokens: fam.maxTokens,
      pricing: fam.pricing,
      inputTokens,
      cacheReadTokens,
      promptTokens,
      outputTokens,
      totalTokens: promptTokens + outputTokens,
      cacheHitRate,
      durationMs,
      tokPerSec,
      timingQuality,
      cost: stepCost,
    });
  }

  const byModel = buildFamilyBreakdown(allHistory);

  const normalizedFilter = String(familyFilter || '').trim();
  const filteredHistory = normalizedFilter
    ? allHistory.filter((h) => h.familyId === normalizedFilter)
    : allHistory;

  const filterFamilyInfo = normalizedFilter ? FAMILY_BY_ID.get(normalizedFilter) : null;
  const numericCustom = Number(customLimit);
  const effectiveLimit =
    Number.isFinite(numericCustom) && numericCustom > 0
      ? Math.floor(numericCustom)
      : safePositiveInt(filterFamilyInfo?.maxTokens || detectedActive.maxTokens, DEFAULT_CONTEXT_LIMIT);

  const summary = summarizeStepList(filteredHistory, {
    userTurns,
    limitTokens: effectiveLimit,
  });

  // Detect whether an invocation is currently in flight.
  const latestPre = preInvocations[preInvocations.length - 1];
  const latestStop = stopEvents[stopEvents.length - 1];
  const latestPlanner = plannerSteps[plannerSteps.length - 1];
  const latestPlannerHasDone =
    latestPlanner &&
    latestPre &&
    Number(latestPlanner.step_index) >= Number(latestPre.initialNumSteps ?? 0) &&
    latestPlanner.status === 'DONE';

  const hasRunningPlanner = plannerSteps.some((s) => s.status === 'RUNNING');
  const hookGenerating =
    Boolean(latestPre) &&
    (!latestStop || Number(latestPre.tsMs) > Number(latestStop.tsMs)) &&
    !latestPlannerHasDone;

  const activeStartMs = hookGenerating
    ? Number(latestPre.tsMs)
    : hasRunningPlanner
      ? parseIsoMs(plannerSteps.find((s) => s.status === 'RUNNING')?.created_at)
      : null;

  const generating = Boolean(hookGenerating || hasRunningPlanner);
  const activeElapsedMs =
    generating && Number.isFinite(activeStartMs) ? Math.max(0, nowMs - activeStartMs) : 0;

  return {
    conversationId: String(conversationId || ''),
    scope: 'single',
    familyFilter: normalizedFilter || 'all',
    updatedAtMs: nowMs,
    generating,
    activeElapsedMs,
    hookActive: sortedHooks.length > 0,
    hookEventsCount: sortedHooks.length,
    model: {
      ...detectedActive,
      maxTokens: effectiveLimit,
    },
    ...summary,
    byModel,
    history: filteredHistory,
  };
}
