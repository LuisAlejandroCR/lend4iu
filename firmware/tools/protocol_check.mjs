// protocol_check.mjs: validates a captured serial log (JSON lines) against the lend4iu box protocol.
// Usage: node firmware/tools/protocol_check.mjs <log-file> [--allow-noise]. Exit 0 = every line valid, 1 = violations, 2 = usage.
import { readFileSync } from 'node:fs';

const STATES = ['idle', 'listening', 'thinking', 'review', 'saving', 'saved', 'warn', 'error'];
const MAX_LINE = 64 * 1024;
const MAX_CHUNK_BYTES = 3200;
const MAX_CLIP_BYTES = 16000 * 2 * 15;
const MAX_CHUNKS = 150;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const args = process.argv.slice(2);
const allowNoise = args.includes('--allow-noise');
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('usage: node protocol_check.mjs <log-file> [--allow-noise]');
  process.exit(2);
}

const lines = readFileSync(file, 'utf8').split('\n');
const errors = [];
const counts = {};
const fail = (n, msg) => errors.push(`line ${n}: ${msg}`);
const cps = (s) => [...s].length;

let sawWebCommands = false; // log contains web->box lines, so "listen" gating can be checked
let recording = false; // between listen and audio_end (only enforced when web commands are present)
let nextSeq = 0; // next expected chunk seq
let clipBytes = 0;
let clipOpen = false; // at least one chunk since the last audio_end

const isSeq = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;

lines.forEach((raw, i) => {
  const n = i + 1;
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (line.trim() === '') return;
  if (line.length > MAX_LINE) return fail(n, `line longer than ${MAX_LINE} chars`);
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    if (allowNoise && !line.trimStart().startsWith('{')) return;
    return fail(n, 'not valid JSON');
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return fail(n, 'not a JSON object');
  counts[o.t] = (counts[o.t] ?? 0) + 1;

  switch (o.t) {
    case 'hello':
      if (typeof o.fw !== 'string' || o.fw.length === 0 || o.fw.length > 64) fail(n, 'hello.fw must be a string of 1..64 chars');
      break;
    case 'btn':
      if (o.press !== 'short' && o.press !== 'long') fail(n, 'btn.press must be "short" or "long"');
      break;
    case 'audio': {
      if (!isSeq(o.seq)) return fail(n, 'audio.seq must be a non-negative integer');
      if (typeof o.pcm !== 'string' || !BASE64.test(o.pcm) || o.pcm.length % 4 !== 0) return fail(n, 'audio.pcm is not valid base64');
      const bytes = Buffer.from(o.pcm, 'base64').length;
      if (bytes === 0 || bytes % 2 !== 0) fail(n, `audio.pcm decodes to ${bytes} bytes (must be a positive even number: s16le)`);
      if (bytes > MAX_CHUNK_BYTES) fail(n, `audio chunk ${bytes} bytes > ${MAX_CHUNK_BYTES}`);
      if (sawWebCommands && !recording) fail(n, 'audio sent without a preceding listen');
      if (o.seq !== nextSeq) fail(n, `audio.seq ${o.seq}, expected ${nextSeq} (clips start at 0 and increase by 1)`);
      nextSeq = o.seq + 1;
      clipBytes += bytes;
      clipOpen = true;
      if (nextSeq > MAX_CHUNKS) fail(n, `clip exceeds ${MAX_CHUNKS} chunks (15 s)`);
      if (clipBytes > MAX_CLIP_BYTES) fail(n, `clip exceeds ${MAX_CLIP_BYTES} bytes (15 s)`);
      break;
    }
    case 'audio_end': {
      if (!isSeq(o.seq)) return fail(n, 'audio_end.seq must be a non-negative integer');
      const last = clipOpen ? nextSeq - 1 : 0;
      if (o.seq !== last) fail(n, `audio_end.seq ${o.seq}, expected ${last} (seq of the last chunk, or 0 when empty)`);
      nextSeq = 0;
      clipBytes = 0;
      clipOpen = false;
      recording = false;
      break;
    }
    case 'listen':
      sawWebCommands = true;
      recording = true;
      nextSeq = 0;
      clipBytes = 0;
      clipOpen = false;
      break;
    case 'stop':
      sawWebCommands = true;
      break;
    case 'show':
      sawWebCommands = true;
      if (!STATES.includes(o.state)) fail(n, `show.state "${o.state}" is not one of ${STATES.join('|')}`);
      if (typeof o.title !== 'string' || cps(o.title) > 18) fail(n, 'show.title must be a string of at most 18 characters');
      if (typeof o.body !== 'string' || cps(o.body) > 60) fail(n, 'show.body must be a string of at most 60 characters');
      if (o.draftId !== undefined && typeof o.draftId !== 'string') fail(n, 'show.draftId must be a string when present');
      break;
    default:
      fail(n, `unknown message type ${JSON.stringify(o.t)}`);
  }
});

if (clipOpen) errors.push('end of log: audio chunks without a closing audio_end');

const summary = Object.entries(counts)
  .map(([k, v]) => `${k}=${v}`)
  .join(' ');
if (errors.length === 0) {
  console.log(`PASS ${file}: ${summary || 'no messages'}`);
  process.exit(0);
}
console.error(`FAIL ${file}: ${errors.length} violation(s); ${summary}`);
for (const e of errors.slice(0, 50)) console.error(`  ${e}`);
process.exit(1);
