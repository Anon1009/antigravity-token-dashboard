import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
  computeConversationMetrics,
  computeTokenCostUsd,
  findTranscriptPath,
  parseJsonLines,
  readTranscriptTitlePreview,
  resolveModelFamily,
} from '../sidecars/token_dashboard/metrics.mjs';

const PLUGIN_ROOT = resolve(import.meta.dirname, '..');
const HOOK_SCRIPT = join(PLUGIN_ROOT, 'hooks', 'record_timing.mjs');

test('resolveModelFamily collapses thinking tiers and aliases into clean base families', () => {
  assert.equal(resolveModelFamily('gemini-4-neon-low').familyId, 'gemini-4-neon');
  assert.equal(resolveModelFamily('gemini-4-neon-xhigh').familyName, 'Gemini 4 Neon');
  assert.equal(resolveModelFamily('gemini-4-hydrogen-tiered-high').familyId, 'gemini-4-hydrogen');
  assert.equal(resolveModelFamily('gemini-flash-worker-agy').familyId, 'gemini-4-hydrogen');
  assert.equal(resolveModelFamily('gemini-pro-orchestrator-neon').familyId, 'orchestrator');
  assert.equal(resolveModelFamily('claude-opus-5-5-high').maxTokens, 1000000);
  assert.equal(resolveModelFamily('claude-sonnet-5-5-medium').familyName, 'Claude Sonnet 5.5');
  assert.equal(resolveModelFamily('').familyId, 'unknown');
});

test('computeTokenCostUsd clamps negative/NaN inputs and computes cache savings accurately', () => {
  const cost = computeTokenCostUsd(
    { inputTokens: 100_000, cacheReadTokens: 1_000_000, outputTokens: 50_000 },
    { input: 4.0, cacheRead: 0.2, output: 20.0 }
  );
  // 0.40 + 0.20 + 1.00 = 1.60; cache saved = 1.0M * (4.0 - 0.2) = 3.80
  assert.ok(Math.abs(cost.totalCostUsd - 1.6) < 1e-9);
  assert.ok(Math.abs(cost.cacheSavedUsd - 3.8) < 1e-9);

  const malformed = computeTokenCostUsd(
    { inputTokens: -500, cacheReadTokens: Number.NaN, outputTokens: Number.POSITIVE_INFINITY },
    { input: -1, cacheRead: 'bad', output: null }
  );
  assert.equal(malformed.totalCostUsd, 0);
  assert.equal(malformed.cacheSavedUsd, 0);
});

test('computeConversationMetrics deduplicates step_index, handles malformed fields, and filters by family', () => {
  const convId = '11111111-2222-3333-4444-555555555555';
  const steps = [
    null,
    'invalid',
    { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>Hello</USER_REQUEST>' },
    // Duplicate step_index 1 (simulating RUNNING -> DONE append/retry): must NOT double count!
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'RUNNING',
      model: 'gemini-4-neon-low',
      input_tokens: 10000,
      cache_read_tokens: 0,
      output_tokens: 0,
    },
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      model: 'gemini-4-neon-low',
      created_at: '2026-12-04T00:00:00Z',
      input_tokens: 10000,
      cache_read_tokens: 90000,
      output_tokens: 500,
    },
    {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      model: 'gemini-4-carbon-high',
      created_at: '2026-12-04T00:00:10Z',
      input_tokens: -100, // corrupted negative must clamp to 0
      cache_read_tokens: 50000,
      output_tokens: 1000,
    },
  ];

  const hookEvents = [
    { event: 'PreInvocation', tsMs: Date.parse('2026-12-04T00:00:00Z'), initialNumSteps: 1 },
    { event: 'PostInvocation', tsMs: Date.parse('2026-12-04T00:00:05Z'), initialNumSteps: 1 },
    { event: 'PreInvocation', tsMs: Date.parse('2026-12-04T00:00:10Z'), initialNumSteps: 2 },
    { event: 'Stop', tsMs: Date.parse('2026-12-04T00:00:20Z') },
  ];

  const all = computeConversationMetrics({ conversationId: convId, steps, hookEvents });
  assert.equal(all.totals.plannerCalls, 2);
  assert.equal(all.totals.totalNetInput, 10000);
  assert.equal(all.totals.totalCacheRead, 140000);
  assert.equal(all.totals.totalOutput, 1500);
  assert.equal(all.byModel.length, 2);
  assert.ok(Number.isFinite(all.speed.avgTokPerSec) && all.speed.avgTokPerSec > 0);

  const onlyCarbon = computeConversationMetrics({
    conversationId: convId,
    steps,
    hookEvents,
    familyFilter: 'gemini-4-carbon',
  });
  assert.equal(onlyCarbon.totals.plannerCalls, 1);
  assert.equal(onlyCarbon.totals.totalOutput, 1000);
  // Unfiltered byModel breakdown must still retain both families for dropdown switching:
  assert.equal(onlyCarbon.byModel.length, 2);
});

test('findTranscriptPath prefers compact transcript.jsonl over transcript_full.jsonl', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'td-test-'));
  try {
    const convId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const fullPath = join(tmp, 'transcript_full.jsonl');
    const compactPath = join(tmp, 'transcript.jsonl');
    writeFileSync(fullPath, '{"step_index":0}\n', 'utf-8');
    writeFileSync(compactPath, '{"step_index":0}\n', 'utf-8');

    const chosen = findTranscriptPath(convId, [{ transcriptPath: fullPath }]);
    assert.equal(chosen, compactPath);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('readTranscriptTitlePreview survives truncated oversized first line and multi-byte UTF-8 split', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'td-title-'));
  try {
    const p = join(tmp, 'transcript.jsonl');
    const hugeTail = 'A'.repeat(20000);
    const line = JSON.stringify({
      step_index: 0,
      type: 'USER_INPUT',
      content: `<USER_REQUEST>\n测试超长首条中文标题健壮性 ${hugeTail}\n</USER_REQUEST>`,
    });
    writeFileSync(p, `${line}\n`, 'utf-8');

    // Force a tiny 256-byte read window that truncates mid-JSON:
    const title = readTranscriptTitlePreview(p, 256);
    assert.ok(title.startsWith('测试超长首条中文标题健壮性'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('record_timing.mjs handles malformed, oversized, and Stop hook payloads safely', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'td-hook-'));
  try {
    const convId = '99999999-8888-7777-6666-555555555555';
    const env = { ...process.env, PLUGIN_ROOT: tmp };

    // 1. Oversized (>300KB) payload should still extract conversationId and return valid Stop JSON
    const giantPayload = JSON.stringify({
      conversationId: convId,
      invocationNum: 3,
      modelName: 'gemini-4-carbon-medium',
      lastUserInput: 'X'.repeat(320 * 1024),
    });
    const outStop = execFileSync(process.execPath, [HOOK_SCRIPT, 'Stop'], {
      input: giantPayload,
      env,
      encoding: 'utf-8',
    });
    assert.deepEqual(JSON.parse(outStop.trim()), { decision: 'stop' });

    // 2. Corrupted non-JSON stdin must not fail or exit non-zero
    const outBad = execFileSync(process.execPath, [HOOK_SCRIPT, 'PreInvocation'], {
      input: '{not valid json',
      env,
      encoding: 'utf-8',
    });
    assert.deepEqual(JSON.parse(outBad.trim()), {});

    const written = parseJsonLines(readFileSync(join(tmp, '.data', 'timings', `${convId}.jsonl`), 'utf-8'));
    assert.equal(written.length, 1);
    assert.equal(written[0].event, 'Stop');
    assert.equal(written[0].modelName, 'gemini-4-carbon-medium');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
