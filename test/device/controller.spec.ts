// controller.spec.ts: box state machine — listening flow, privacy, offline, single confirm, stale drafts, cancel,
// and that every box-started flow ends on a held terminal card that returns to idle without ever confirming.

import { describe, expect, it } from 'vitest';
import { createBoxController, type BoxContext, type DraftIssue, type Effect } from '../../src/device/controller.js';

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
    expect(c.phase).toBe('result');
    c.handle({ t: 'resultDone' }, base);
    expect(c.phase).toBe('idle');
    c.handle(short, base);
    c.handle({ t: 'audio', clip }, base);
    const e = c.handle({ t: 'failed' }, base);
    expect(e).toEqual([{ t: 'show', state: 'error', title: { key: 'box.notUnderstood' }, body: { key: 'box.closerHint' }, hold: true }]);
    expect(c.phase).toBe('result');
  });
});

describe('no speech', () => {
  it('while listening: stops the box and shows not-understood at once; the late clip is ignored', () => {
    const c = createBoxController();
    c.handle(short, base);
    const e = c.handle({ t: 'noSpeech' }, base);
    expect(e[0]).toEqual({ t: 'send', cmd: 'stop' });
    expect(e[1]).toMatchObject({ t: 'show', state: 'error', title: { key: 'box.notUnderstood' }, hold: true });
    expect(kinds(e)).not.toContain('transcribe');
    expect(c.phase).toBe('result');
    expect(c.handle({ t: 'audio', clip }, base)).toEqual([]);
    expect(c.handle({ t: 'audioFailed' }, base)).toEqual([]);
    expect(c.handle({ t: 'resultDone' }, base)[0]).toMatchObject({ state: 'idle' });
  });

  it('outside listening it does nothing', () => {
    const c = createBoxController();
    expect(c.handle({ t: 'noSpeech' }, base)).toEqual([]);
    c.handle(short, base);
    c.handle(short, base);
    expect(c.handle({ t: 'noSpeech' }, base)).toEqual([]);
  });
});

describe('unusable speech', () => {
  it('a transcribed clip that yields no draft shows the not-understood error card, not the blocked warn', () => {
    const c = createBoxController();
    c.handle(short, base);
    c.handle({ t: 'audio', clip }, base);
    const e = c.handle({ t: 'failed' }, base);
    expect(e).toEqual([{ t: 'show', state: 'error', title: { key: 'box.notUnderstood' }, body: { key: 'box.closerHint' }, hold: true }]);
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
    expect(kinds(press)).toEqual(['show']);
    expect(press[0]).toMatchObject({ state: 'warn', title: { key: 'box.private' }, hold: true });
    expect(c.phase).toBe('result');
  });

  it('book switched to private mid-listening: audio is discarded, never transcribed', () => {
    const c = createBoxController();
    c.handle(short, base);
    const e = c.handle({ t: 'audio', clip }, { ...base, book: 'private' });
    expect(kinds(e)).toEqual(['show']);
    expect(e).not.toContainEqual(expect.objectContaining({ t: 'transcribe' }));
    expect(c.phase).toBe('result');
  });

  it('offline warns and does not listen; going offline before audio skips transcribe', () => {
    const c = createBoxController();
    const e = c.handle(short, { ...base, online: false });
    expect(e).toEqual([{ t: 'show', state: 'warn', title: { key: 'box.offline' }, hold: true }]);
    c.handle(short, base);
    const f = c.handle({ t: 'audio', clip }, { ...base, online: false });
    expect(kinds(f)).toEqual(['show']);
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
      hold: true,
    });
    expect(c.phase).toBe('result');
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
    expect(e).toEqual([{ t: 'show', state: 'error', title: { key: 'box.saveFailed' }, hold: true }]);
    const back = c.handle({ t: 'resultDone' }, ctx);
    expect(back[0]).toMatchObject({ state: 'review', draftId: 'd1' });
    expect(c.handle(short, ctx)[0]).toEqual({ t: 'confirm', draftId: 'd1' });
  });

  it('a short press on the error card re-shows the review instead of confirming', () => {
    const c = createBoxController();
    const ctx = withDraft('d1');
    c.handle({ t: 'context' }, ctx);
    c.handle(short, ctx);
    c.handle({ t: 'saveFailed' }, ctx);
    const e = c.handle(short, ctx);
    expect(e).not.toContainEqual(expect.objectContaining({ t: 'confirm' }));
    expect(e[0]).toMatchObject({ state: 'review' });
  });
});

describe('cancel', () => {
  it('long press cancels the current draft', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    const e = c.handle(long, withDraft('d1'));
    expect(e).toContainEqual({ t: 'cancel', draftId: 'd1' });
    expect(e).toContainEqual({ t: 'show', state: 'idle', title: { key: 'box.cancelled' }, hold: true });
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

const idleCard = { t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } } as const;
const holds = (e: Effect[]) => e.filter((x) => x.t === 'show' && x.hold === true);

/** Drives a controller to the transcribing phase through the real press / audio path. */
function transcribing(ctx: BoxContext = base) {
  const c = createBoxController();
  c.handle(short, ctx);
  c.handle({ t: 'audio', clip }, ctx);
  expect(c.phase).toBe('transcribing');
  return c;
}

describe('terminal cards hold and return to idle', () => {
  const expectResult = (c: ReturnType<typeof createBoxController>, e: Effect[], title: string) => {
    expect(c.phase).toBe('result');
    expect(holds(e)).toHaveLength(1);
    expect(e[e.length - 1]).toMatchObject({ t: 'show', title: { key: title }, hold: true });
    expect(c.handle({ t: 'resultDone' }, base)).toEqual([idleCard]);
    expect(c.phase).toBe('idle');
  };

  it('saved', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    expectResult(c, c.handle({ t: 'saved', balance: '$ 1' }, withDraft('d1')), 'box.saved');
  });

  it('long-press cancel', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    expectResult(c, c.handle(long, withDraft('d1')), 'box.cancelled');
  });

  it('failed and audioFailed', () => {
    const t = transcribing();
    expectResult(t, t.handle({ t: 'failed' }, base), 'box.notUnderstood');
    const c = createBoxController();
    c.handle(short, base);
    expectResult(c, c.handle({ t: 'audioFailed' }, base), 'box.notUnderstood');
  });

  it('offline, private and no-transcribe, on press and on audio', () => {
    const offline = { ...base, online: false };
    const priv = { ...base, book: 'private' } as const;
    const noTr = { ...base, transcribeAvailable: false };
    for (const [ctx, key] of [[offline, 'box.offline'], [priv, 'box.private'], [noTr, 'box.noTranscribe']] as const) {
      const onPress = createBoxController();
      expectResult(onPress, onPress.handle(short, ctx), key);
      const onAudio = createBoxController();
      onAudio.handle(short, base);
      expectResult(onAudio, onAudio.handle({ t: 'audio', clip }, ctx), key);
    }
  });

  it('saveFailed', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    expectResult(c, c.handle({ t: 'saveFailed' }, withDraft('d1')), 'box.saveFailed');
  });

  it('web-ended draft the box was showing: saved with balance, cancelled', () => {
    const saved = createBoxController();
    saved.handle({ t: 'context' }, withDraft('d1'));
    const e = saved.handle({ t: 'context' }, { ...base, ended: { draftId: 'd1', outcome: 'saved', balance: '$ 12.000' } });
    expect(e).toEqual([{ t: 'show', state: 'saved', title: { key: 'box.saved', params: { balance: '$ 12.000' } }, hold: true }]);
    expect(saved.phase).toBe('result');
    expect(saved.handle({ t: 'resultDone' }, base)).toEqual([idleCard]);

    const cancelled = createBoxController();
    cancelled.handle({ t: 'context' }, withDraft('d1'));
    expectResult(cancelled, cancelled.handle({ t: 'context' }, { ...base, ended: { draftId: 'd1', outcome: 'cancelled' } }), 'box.cancelled');
  });

  it('an ended draft the box never showed is just idle', () => {
    const c = createBoxController();
    expect(c.handle({ t: 'context' }, { ...base, ended: { draftId: 'zz', outcome: 'saved' } })).toEqual([idleCard]);
  });

  it('context in result phase with no draft keeps the card; a different draft ends it', () => {
    const c = createBoxController();
    c.handle(short, { ...base, online: false });
    expect(c.handle({ t: 'context' }, base)).toEqual([]);
    expect(c.phase).toBe('result');
    const e = c.handle({ t: 'context' }, withDraft('d9'));
    expect(e[0]).toMatchObject({ state: 'review', draftId: 'd9' });
    expect(c.phase).toBe('idle');
  });

  it('resultDone outside a result phase does nothing and never confirms', () => {
    const c = createBoxController();
    expect(c.handle({ t: 'resultDone' }, withDraft('d1'))).toEqual([]);
    c.handle({ t: 'context' }, withDraft('d1'));
    expect(c.handle({ t: 'resultDone' }, withDraft('d1'))).toEqual([]);
    c.handle(long, withDraft('d1'));
    expect(kinds(c.handle({ t: 'resultDone' }, withDraft('d1')))).not.toContain('confirm');
  });

  it('short and long press in a result phase behave like idle', () => {
    const c = createBoxController();
    c.handle(short, { ...base, online: false });
    expect(c.handle(short, base)[0]).toEqual({ t: 'send', cmd: 'listen' });
    const d = createBoxController();
    d.handle(short, { ...base, online: false });
    expect(d.handle(long, base)).toContainEqual({ t: 'cancel', draftId: null });
  });
});

describe('proposed', () => {
  const issues: Array<[DraftIssue, string]> = [
    ['customer', 'box.missingCustomer'],
    ['amount', 'box.missingAmount'],
    ['ambiguous', 'box.whichCustomer'],
    ['notFound', 'box.unknownCustomer'],
    ['kind', 'box.missingKind'],
  ];

  it.each(issues)('issue %s closes the draft and shows %s with the retry hint', (issue, key) => {
    const c = transcribing();
    const e = c.handle({ t: 'proposed', issue }, withDraft('d1', { confirmable: false }));
    expect(e).toEqual([
      { t: 'cancel', draftId: 'd1' },
      { t: 'show', state: 'error', title: { key }, body: { key: 'box.retryHint' }, hold: true },
    ]);
    expect(c.phase).toBe('result');
    expect(kinds(e)).not.toContain('confirm');
  });

  it('null issue means cantSave', () => {
    const c = transcribing();
    const e = c.handle({ t: 'proposed', issue: null }, withDraft('d1', { confirmable: false }));
    expect(e[1]).toMatchObject({ title: { key: 'box.cantSave' }, hold: true });
  });

  it('without a draft there is nothing to cancel', () => {
    const c = transcribing();
    const e = c.handle({ t: 'proposed', issue: 'amount' }, base);
    expect(kinds(e)).toEqual(['show']);
  });

  it('a confirmable draft goes to review, and a short press confirms it', () => {
    const c = transcribing();
    const e = c.handle({ t: 'proposed', issue: null }, withDraft('d1'));
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ state: 'review', draftId: 'd1' });
    expect(c.phase).toBe('idle');
    expect(c.handle(short, withDraft('d1'))[0]).toEqual({ t: 'confirm', draftId: 'd1' });
  });

  it('is ignored outside the transcribing phase', () => {
    expect(createBoxController().handle({ t: 'proposed', issue: 'amount' }, withDraft('d1'))).toEqual([]);
  });

  it('context while transcribing: confirmable draft shows review, otherwise nothing (never blocked)', () => {
    const c = transcribing();
    expect(c.handle({ t: 'context' }, withDraft('d1', { confirmable: false }))).toEqual([]);
    expect(c.phase).toBe('transcribing');
    const e = c.handle({ t: 'context' }, withDraft('d1'));
    expect(e[0]).toMatchObject({ state: 'review', draftId: 'd1' });
    expect(c.phase).toBe('idle');
  });
});

describe('save failures by origin', () => {
  it('a box-started draft is cancelled and the error card shown', () => {
    const c = transcribing();
    c.handle({ t: 'proposed', issue: null }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    const e = c.handle({ t: 'saveFailed' }, withDraft('d1'));
    expect(e).toEqual([
      { t: 'cancel', draftId: 'd1' },
      { t: 'show', state: 'error', title: { key: 'box.saveFailed' }, hold: true },
    ]);
  });

  it('a web-started draft is not cancelled', () => {
    const c = createBoxController();
    c.handle({ t: 'context' }, withDraft('d1'));
    c.handle(short, withDraft('d1'));
    const e = c.handle({ t: 'saveFailed' }, withDraft('d1'));
    expect(kinds(e)).toEqual(['show']);
  });
});

describe('hello while transcribing', () => {
  it('cancels the draft and shows idle', () => {
    const c = transcribing();
    const e = c.handle({ t: 'hello' }, withDraft('d1', { confirmable: false }));
    expect(e).toEqual([{ t: 'cancel', draftId: 'd1' }, idleCard]);
    expect(c.phase).toBe('idle');
  });
});
