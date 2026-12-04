#!/usr/bin/env node
/**
 * Cross-platform lifecycle hook (Windows / macOS / Linux) for recording
 * exact millisecond invocation timing without requiring Python.
 *
 * Hardened against broken pipes (EPIPE), oversized stdin payloads,
 * unclosed stdin descriptors, and malformed JSON.
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_STDIN_BYTES = 256 * 1024;
const STDIN_TIMEOUT_MS = 1500;

process.stdout.on('error', () => {
  // Ignore EPIPE if caller closed stdout early.
});

function readStdinBounded() {
  return new Promise((resolveInput) => {
    if (process.stdin.isTTY) {
      resolveInput({ raw: '', truncated: false });
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    let truncated = false;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        process.stdin.removeAllListeners('data');
        process.stdin.removeAllListeners('end');
        process.stdin.removeAllListeners('error');
        process.stdin.pause();
      } catch {
        // Ignore stream cleanup errors.
      }
      resolveInput({
        raw: Buffer.concat(chunks).toString('utf-8'),
        truncated,
      });
    };

    const timer = setTimeout(finish, STDIN_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();

    process.stdin.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf-8');
      const remaining = MAX_STDIN_BYTES - totalBytes;
      if (remaining > 0) {
        chunks.push(buf.length <= remaining ? buf : buf.subarray(0, remaining));
      }
      totalBytes += buf.length;
      if (totalBytes > MAX_STDIN_BYTES) {
        truncated = true;
      }
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

function parsePayloadResilient(raw, truncated) {
  if (!raw || !raw.trim()) return {};
  if (!truncated) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      // Fall through to regex field extraction.
    }
  }

  const pickStr = (key) => {
    const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`);
    const m = raw.match(re);
    if (!m) return null;
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch {
      return m[1];
    }
  };

  const pickInt = (key) => {
    const re = new RegExp(`"${key}"\\s*:\\s*(-?\\d+)`);
    const m = raw.match(re);
    return m ? Number(m[1]) : null;
  };

  return {
    conversationId: pickStr('conversationId'),
    invocationNum: pickInt('invocationNum'),
    initialNumSteps: pickInt('initialNumSteps'),
    executionNum: pickInt('executionNum'),
    terminationReason: pickStr('terminationReason'),
    modelName: pickStr('modelName'),
    transcriptPath: pickStr('transcriptPath'),
  };
}

function cleanStr(val, maxLen = 512) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function cleanInt(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isInteger(n) ? n : null;
}

async function main() {
  const event = cleanStr(process.argv[2], 64) || 'Unknown';
  let payload = {};
  try {
    const { raw, truncated } = await readStdinBounded();
    payload = parsePayloadResilient(raw, truncated);
  } catch {
    payload = {};
  }

  const convId = String(payload?.conversationId || '').trim();
  if (UUID_RE.test(convId)) {
    const here = dirname(fileURLToPath(import.meta.url));
    const pluginRoot = process.env.PLUGIN_ROOT || resolve(here, '..');
    const timingsDir = join(pluginRoot, '.data', 'timings');
    try {
      mkdirSync(timingsDir, { recursive: true });
      const record = {
        event,
        tsMs: Date.now(),
        conversationId: convId,
        invocationNum: cleanInt(payload.invocationNum),
        initialNumSteps: cleanInt(payload.initialNumSteps),
        executionNum: cleanInt(payload.executionNum),
        terminationReason: cleanStr(payload.terminationReason, 128),
        modelName: cleanStr(payload.modelName, 128),
        transcriptPath: cleanStr(payload.transcriptPath, 1024),
      };
      const outPath = join(timingsDir, `${convId}.jsonl`);
      appendFileSync(outPath, `${JSON.stringify(record)}\n`, 'utf-8');
    } catch {
      // Never fail or block the agent loop on telemetry I/O errors.
    }
  }

  if (event === 'Stop') {
    process.stdout.write(`${JSON.stringify({ decision: 'stop' })}\n`);
  } else {
    process.stdout.write('{}\n');
  }
}

main().catch(() => {
  const event = String(process.argv[2] || '').trim();
  process.stdout.write(event === 'Stop' ? '{"decision":"stop"}\n' : '{}\n');
});
