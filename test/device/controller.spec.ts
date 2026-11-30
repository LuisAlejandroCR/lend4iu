// controller.spec.ts: box state machine — listening flow, privacy, offline, single confirm, stale drafts, cancel,
// and the timed return to the start screen after an ending card.

import { describe, expect, it } from 'vitest';
import { createBoxController, SETTLE_MS, type BoxContext, type Effect } from '../../src/device/controller.js';

const clip = { mimeType: 'audio/wav', data: 'AAAA' } as const;
const base: BoxContext = {
  book: 'demo',
  hasDraft: false,
  draftId: null,
  confirmable: false,
  online: true,
  transcribeAvailable: true,
};
const withDraft = (id: string, over: Partial<BoxContext> = {}): BoxContext => ({
  ...base,
  hasDraft: true,
  draftId: id,
  confirmable: true,
  summary: 'Fiado $ 12.000 · Rosa Pérez',
  ...over,
});
const short = { t: 'button', press: 'short' } as const;
const long = { t: 'button', press: 'long' } as const;
const kinds = (e: Effect[]) => e.map((x) => x.t);
const titleKey = (e: Effect[]) => e.find((x) => x.t === 'show' && 'title' in x);
const settle = expect.objectContaining({ t: 'settle', ms: SETTLE_MS });
const idleCard = { t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } };
const tokenOf = (e: Effect[]) => {
  const s = e.find((x) => x.t === 'settle');
  if (!s || s.t !== 'settle') throw new Error('no settle effect');
  return s.token;
};

describe('listening flow', () => {
  it('short press idle -> listen; again -> stop; audio -> transcribe', () => {
    const c = createBoxController();
    const a = c.handle(short, base);
    expect(a[0]).toEqual({ t: 'send', cmd: 'listen' });
    expect(c.phase).toBe('listening');
    expect(c.handle(short, base)[0]).toEqual({ t: 'send', cmd: 'stop' });
    expect(c.handle(short, base)).toEqual([]);
    const b = c.handle({ t: 'audio', clip }, base);
    expect(b).toContainEqual({ t: 'transcribe', clip });
    expect(c.phase).toBe('transcribing');
  });

  it('failure paths return to idle with an error text', () => {
    const c = createBoxController();
    c.handle(short, base);
    c.handle({ t: 'audioFailed' }, base);
    expect(c.phase).toBe('idle');
    c.handle(short, base);
    c.handle({ t: 'audio', clip }, base);
    const e = c.handle({ t: 'failed' }, base);
    expect(e).toEqual([{ t: 'show', state: 'error', title: { key: 'box.notUnderstood' } }, settle]);
    expect(c.phase).toBe('idle');
  });
});

describe('unusable speech', () => {
  it('a transcribed clip that yields no draft shows the not-understood error card, not the blocked warn', () => {
    const c = createBoxController();
    c.handle(short, base);
    c.handle({ t: 'audio', clip }, base);
    const e = c.handle({ t: 'failed' }, base);
    expect(e).toEqual([{ t: 'show', state: 'error', title: { key: 'box.notUnderstood' } }, settle]);
    expect(JSON.stringify(e)).not.toContain('box.blocked');
  });

  it('a draft with real content that needs a human choice still shows blocked', () => {
    const c = createBoxController();
    const e = c.handle({ t: 'context' }, withDraft('d1', { confirmable: false }));
    expect(e).toEqual([{ t: 'show', state: 'warn', title: { key: 'box.blocked' } }]);
  });
});

describe('privacy and connectivity', () => {
  it('private book never emits listen or transcribe', () => {
    const c = createBoxController();
    const priv = { ...base, book: 'private' } as const;
    const press = c.handle(short, priv);
    expect(kinds(press)).toEqual(['show', 'settle']);
    expect(press[0]).toMatchObject({ state: 'warn', title: { key: 'box.private' } });
    expect(c.phase).toBe('idle');
  });

  it('book switched to private mid-listening: audio is discarded, never transcribed', () => {
    const c = createBoxController();
    c.handle(short, base);
    const e = c.handle({ t: 'audio', clip }, { ...base, book: 'private' });
    expect(kinds(e)).toEqual(['show', 'settle']);
    expect(e).not.toContainEqual(expect.objectContaining({ t: 'transcribe' }));
    expect(c.phase).toBe('idle');
  });

  it('offline warns and does not listen; going offline before audio skips transcribe', () => {
    const c = createBoxController();
    const e = c.handle(short, { ...base, online: false });
    expect(e).toEqual([{ t: 'show', state: 'warn', title: { key: 'box.offline' } }, settle]);
    c.handle(short, base);
    const f = c.handle({ t: 'audio', clip }, { ...base, online: false });
    expect(kinds(f)).toEqual(['show', 'settle']);
  });

  it('missing transcribe support warns', () => {
    const c = createBoxController();
    const e = c.handle(short, { ...base, transcribeAvailable: false });
    expect(e[0]).toMatchObject({ title: { key: 'box.noTranscribe' } });
  });

  it('audio outside listening is ignored', () => {
    expect(createBoxController().handle({ t: 'audio', clip }, base)).toEqual([]);
  });
});

describe('confirmation', () => {
  it('context shows review; short press confirms that draftId exactly once', () => {
    const c = createBoxController();
    const ctx = withDraft('d1');
    const shown = c.handle({ t: 'context' }, ctx);
    expect(shown[0]).toMatchObject({
      state: 'review',
      draftId: 'd1',
      title: { key: 'box.review' },
      body: { key: 'box.reviewHint', params: { summary: 'Fiado $ 12.000 · Rosa Pérez' } },
    });
    const first = c.handle(short, ctx);
    expect(first[0]).toEqual({ t: 'confirm', draftId: 'd1' });
    expect(c.handle(short, ctx)).toEqual([]);
    expect(c.handle(short, ctx)).toEqual([]);
    expect(c.handle({ t: 'saved', balance: '$ 7.000' }, ctx)[0]).toEqual({
      t: 'show',
      state: 'saved',
      title: { key: 'box.saved', params: { balance: '$ 7.000' } },
    });
    expect(c.phase).toBe('idle');
  });

  it('a draft the box has not shown yet is not confirmed; it is shown instead', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    const e = c.handle(short, withDraft('d2'));
    expect(kinds(e)).toEqual(['show']);
    expect(e[0]).toMatchObject({ state: 'review', draftId: 'd2' });
    expect(c.handle(short, withDraft('d2'))[0]).toEqual({ t: 'confirm', draftId: 'd2' });
  });

  it('a stale draftId (draft gone) is ignored', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    const e = c.handle(short, { ...base });
    expect(kinds(e)).toContain('send');
    expect(e).not.toContainEqual(expect.objectContaining({ t: 'confirm' }));
  });

  it('non-confirmable draft is never confirmed', () => {
    const c = createBoxController();
    const ctx = withDraft('d1', { confirmable: false });
    expect(titleKey(c.handle({ t: 'context' }, ctx))).toMatchObject({ title: { key: 'box.blocked' } });
    const e = c.handle(short, ctx);
    expect(e).not.toContainEqual(expect.objectContaining({ t: 'confirm' }));
  });

  it('an already confirmed draftId is never confirmed again, even after saved', () => {
    const c = createBoxController();
    const ctx = withDraft('d1');
    c.handle({ t: 'context' }, ctx);
    c.handle(short, ctx);
    c.handle({ t: 'saved' }, ctx);
    c.handle({ t: 'context' }, ctx);
    expect(c.handle(short, ctx)).not.toContainEqual(expect.objectContaining({ t: 'confirm' }));
  });

  it('saveFailed allows a retry', () => {
    const c = createBoxController();
    const ctx = withDraft('d1');
    c.handle({ t: 'context' }, ctx);
    c.handle(short, ctx);
    const e = c.handle({ t: 'saveFailed' }, ctx);
    expect(e[0]).toMatchObject({ title: { key: 'box.saveFailed' } });
    expect(c.handle(short, ctx)[0]).toEqual({ t: 'confirm', draftId: 'd1' });
  });
});

describe('cancel', () => {
  it('long press cancels the current draft', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    const e = c.handle(long, withDraft('d1'));
    expect(e).toContainEqual({ t: 'cancel', draftId: 'd1' });
    expect(e).toContainEqual({ t: 'show', state: 'idle', title: { key: 'box.cancelled' } });
  });

  it('long press while listening stops the box and drops the audio that follows', () => {
    const c = createBoxController();
    c.handle(short, base);
    const e = c.handle(long, base);
    expect(e[0]).toEqual({ t: 'send', cmd: 'stop' });
    expect(c.handle({ t: 'audio', clip }, base)).toEqual([]);
  });

  it('long press while saving is ignored; a late failure after cancelling transcribe is ignored', () => {
    const c = createBoxController();
    const ctx = withDraft('d1');
    c.handle({ t: 'context' }, ctx);
    c.handle(short, ctx);
    expect(c.handle(long, ctx)).toEqual([]);
    const d = createBoxController();
    d.handle(short, base);
    d.handle({ t: 'audio', clip }, base);
    d.handle(long, base);
    expect(d.handle({ t: 'failed' }, base)).toEqual([]);
  });

  it('disconnect resets to idle', () => {
    const c = createBoxController();
    c.handle(short, base);
    c.handle({ t: 'disconnected' }, base);
    expect(c.phase).toBe('idle');
  });

  it('hello while listening resets to idle and redraws without save or cancel', () => {
    const c = createBoxController();
    c.handle(short, base);
    const out = c.handle({ t: 'hello' }, base);
    expect(c.phase).toBe('idle');
    expect(out).toEqual([{ t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } }]);
    expect(kinds(out)).not.toContain('confirm');
    expect(kinds(out)).not.toContain('cancel');
  });

  it('hello while saving changes nothing and never confirms twice', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    expect(c.phase).toBe('saving');
    expect(c.handle({ t: 'hello' }, withDraft('d1'))).toEqual([]);
    expect(c.phase).toBe('saving');
    expect(c.handle(short, withDraft('d1'))).toEqual([]);
  });

  it('hello with a draft redraws the review card for the same draft', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    const out = c.handle({ t: 'hello' }, withDraft('d1'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ t: 'show', state: 'review', draftId: 'd1' });
  });
});

describe('return to the start screen', () => {
  it('not understood, offline, private, no voice, cancelled and saved each schedule a return', () => {
    const endings: Effect[][] = [];
    const a = createBoxController();
    a.handle(short, base);
    a.handle({ t: 'audio', clip }, base);
    endings.push(a.handle({ t: 'failed' }, base));
    const b = createBoxController();
    b.handle(short, base);
    endings.push(b.handle({ t: 'audioFailed' }, base));
    endings.push(createBoxController().handle(short, { ...base, online: false }));
    endings.push(createBoxController().handle(short, { ...base, book: 'private' }));
    endings.push(createBoxController().handle(short, { ...base, transcribeAvailable: false }));
    endings.push(createBoxController().handle(long, base));
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    endings.push(c.handle({ t: 'saved', balance: '$ 7.000' }, withDraft('d1')));
    for (const e of endings) expect(e).toContainEqual(settle);
  });

  it('the return shows the start screen without a button press', () => {
    const c = createBoxController();
    c.handle(short, base);
    c.handle({ t: 'audio', clip }, base);
    const token = tokenOf(c.handle({ t: 'failed' }, base));
    expect(c.handle({ t: 'settle', token }, base)).toEqual([idleCard]);
    expect(c.phase).toBe('idle');
  });

  it('after saving, the return goes to the start screen', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    const token = tokenOf(c.handle({ t: 'saved', balance: '$ 7.000' }, withDraft('d1')));
    expect(c.handle({ t: 'settle', token }, base)).toEqual([idleCard]);
  });

  it('a press before the return wins and the stale return is ignored', () => {
    const c = createBoxController();
    const token = tokenOf(c.handle(short, { ...base, online: false }));
    expect(c.handle(short, base)[0]).toEqual({ t: 'send', cmd: 'listen' });
    expect(c.handle({ t: 'settle', token }, base)).toEqual([]);
    expect(c.phase).toBe('listening');
  });

  it('a disconnect drops the pending return', () => {
    const c = createBoxController();
    const token = tokenOf(c.handle(long, base));
    c.handle({ t: 'disconnected' }, base);
    expect(c.handle({ t: 'settle', token }, base)).toEqual([]);
  });

  it('screens that wait for the person never schedule a return', () => {
    const c = createBoxController();
    expect(c.handle({ t: 'context' }, base)).not.toContainEqual(settle);
    expect(c.handle({ t: 'context' }, withDraft('d1'))).not.toContainEqual(settle);
    expect(c.handle({ t: 'context' }, withDraft('d2', { confirmable: false }))).not.toContainEqual(settle);
    expect(c.handle(short, base)).not.toContainEqual(settle);
  });
});
