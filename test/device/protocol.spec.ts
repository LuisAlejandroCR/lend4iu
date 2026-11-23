// protocol.spec.ts: LineDecoder chunking, UTF-8 boundaries, malformed and oversized lines; encode format.

import { describe, expect, it } from 'vitest';
import { encode, LineDecoder } from '../../src/device/protocol.js';

const enc = new TextEncoder();

describe('encode', () => {
  it('produces one JSON line', () => {
    expect(encode({ t: 'listen' })).toBe('{"t":"listen"}\n');
    const s = encode({ t: 'show', state: 'review', title: 'ñ', body: 'b', draftId: 'd1' });
    expect(s.endsWith('\n')).toBe(true);
    expect(JSON.parse(s)).toMatchObject({ t: 'show', draftId: 'd1' });
  });
});

describe('LineDecoder', () => {
  it('decodes merged lines in one chunk', () => {
    const d = new LineDecoder();
    const out = d.push(enc.encode('{"t":"hello","fw":"x"}\n{"t":"btn","press":"short"}\n'));
    expect(out).toEqual([{ t: 'hello', fw: 'x' }, { t: 'btn', press: 'short' }]);
  });

  it('reassembles a line split byte by byte', () => {
    const d = new LineDecoder();
    const bytes = enc.encode('{"t":"btn","press":"long"}\n');
    const out = [...bytes].flatMap((b) => d.push(new Uint8Array([b])));
    expect(out).toEqual([{ t: 'btn', press: 'long' }]);
  });

  it('handles UTF-8 split across chunk boundaries', () => {
    const d = new LineDecoder();
    const bytes = enc.encode('{"t":"hello","fw":"caja-ñ-€-😀"}\n');
    for (let cut = 1; cut < bytes.length; cut += 1) {
      const dd = new LineDecoder();
      const out = [...dd.push(bytes.slice(0, cut)), ...dd.push(bytes.slice(cut))];
      expect(out).toEqual([{ t: 'hello', fw: 'caja-ñ-€-😀' }]);
    }
    expect(d.droppedCount).toBe(0);
  });

  it('accepts CRLF and ignores blank lines', () => {
    const d = new LineDecoder();
    expect(d.push(enc.encode('\r\n\n{"t":"audio_end","seq":3}\r\n'))).toEqual([{ t: 'audio_end', seq: 3 }]);
    expect(d.droppedCount).toBe(0);
  });

  it('drops and counts malformed, unknown and invalid lines without throwing', () => {
    const d = new LineDecoder();
    const out = d.push(
      enc.encode(
        [
          'not json',
          '{"t":"nope"}',
          '[1,2]',
          'null',
          '{"t":"btn","press":"double"}',
          '{"t":"audio","seq":-1,"pcm":"AAAA"}',
          '{"t":"audio","seq":1,"pcm":"***"}',
          '{"t":"audio_end","seq":1.5}',
          '{"t":"btn","press":"short"}',
          '',
        ].join('\n'),
      ),
    );
    expect(out).toEqual([{ t: 'btn', press: 'short' }]);
    expect(d.droppedCount).toBe(8);
  });

  it('survives invalid UTF-8 bytes', () => {
    const d = new LineDecoder();
    const out = d.push(new Uint8Array([0xff, 0xfe, 0x0a, ...enc.encode('{"t":"hello","fw":"a"}\n')]));
    expect(out).toEqual([{ t: 'hello', fw: 'a' }]);
    expect(d.droppedCount).toBe(1);
  });

  it('drops an oversized line across chunks, then recovers at the next newline', () => {
    const d = new LineDecoder(100);
    expect(d.push(enc.encode('{"t":"audio","seq":0,"pcm":"' + 'A'.repeat(60)))).toEqual([]);
    expect(d.push(enc.encode('A'.repeat(60)))).toEqual([]);
    expect(d.push(enc.encode('A'.repeat(500)))).toEqual([]);
    const out = d.push(enc.encode('AAA"}\n{"t":"btn","press":"short"}\n'));
    expect(out).toEqual([{ t: 'btn', press: 'short' }]);
    expect(d.droppedCount).toBe(1);
  });

  it('drops an oversized line that arrives complete in one chunk', () => {
    const d = new LineDecoder(50);
    const big = '{"t":"hello","fw":"' + 'x'.repeat(100) + '"}\n';
    expect(d.push(enc.encode(big + '{"t":"hello","fw":"ok"}\n'))).toEqual([{ t: 'hello', fw: 'ok' }]);
    expect(d.droppedCount).toBe(1);
  });
});
