// box.invariant.spec.ts: the box state machine under arbitrary event and context sequences — it never confirms
// a draft twice, confirms only on a short press for the draft the box is showing, and every terminal card holds
// and then returns to the idle card. Timers, hello and context never save anything.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createBoxController, type BoxContext, type ControllerEvent, type DraftIssue, type Effect } from '../../src/device/controller.js';

const clip = { mimeType: 'audio/wav', data: 'AAAA' } as const;
const issue: fc.Arbitrary<DraftIssue | null> = fc.constantFrom('customer', 'amount', 'ambiguous', 'notFound', 'kind', null);

const event: fc.Arbitrary<ControllerEvent> = fc.oneof(
  fc.constantFrom<ControllerEvent>(
    { t: 'button', press: 'short' },
    { t: 'button', press: 'long' },
    { t: 'audio', clip },
    { t: 'audioFailed' },
    { t: 'noSpeech' },
    { t: 'context' },
    { t: 'failed' },
    { t: 'resultDone' },
    { t: 'saveFailed' },
    { t: 'hello' },
    { t: 'disconnected' },
  ),
  issue.map((i): ControllerEvent => ({ t: 'proposed', issue: i })),
  fc.option(fc.constantFrom('$ 7.000', '$ 12.000'), { nil: undefined }).map((b): ControllerEvent => (b === undefined ? { t: 'saved' } : { t: 'saved', balance: b })),
);

const context: fc.Arbitrary<BoxContext> = fc
  .record({
    draftId: fc.constantFrom(null, 'd1', 'd2'),
    confirmable: fc.boolean(),
    online: fc.boolean(),
    book: fc.constantFrom('demo', 'private') as fc.Arbitrary<'demo' | 'private'>,
    transcribeAvailable: fc.boolean(),
    ended: fc.option(fc.record({ draftId: fc.constantFrom('d1', 'd2'), outcome: fc.constantFrom('saved', 'cancelled') as fc.Arbitrary<'saved' | 'cancelled'> }), { nil: undefined }),
  })
  .map(({ draftId, confirmable, online, book, transcribeAvailable, ended }) => ({
    book,
    hasDraft: draftId !== null,
    draftId,
    confirmable: draftId !== null && confirmable,
    online,
    transcribeAvailable,
    summary: 'Fiado $ 12.000 · Rosa',
    ...(ended ? { ended } : {}),
  }));

const steps = fc.array(fc.tuple(event, context), { maxLength: 60 });
const TERMINAL_KEYS = new Set(['box.saved', 'box.cancelled', 'box.notUnderstood', 'box.saveFailed', 'box.offline', 'box.private', 'box.noTranscribe', 'box.missingCustomer', 'box.missingAmount', 'box.whichCustomer', 'box.unknownCustomer', 'box.missingKind', 'box.cantSave']);

type Show = Extract<Effect, { t: 'show' }>;

describe('box controller invariants', () => {
  it('never confirms a draft twice without a failed save in between, and only on a short press for the draft on screen', () => {
    fc.assert(
      fc.property(steps, (run) => {
        const c = createBoxController();
        const outstanding = new Set<string>();
        let onScreen: string | null = null;
        for (const [ev, ctx] of run) {
          const out = c.handle(ev, ctx);
          if (ev.t === 'saveFailed' && ctx.draftId !== null) outstanding.delete(ctx.draftId);
          for (const fx of out) {
            if (fx.t === 'confirm') {
              expect(ev).toEqual({ t: 'button', press: 'short' });
              expect(fx.draftId).toBe(ctx.draftId);
              expect(ctx.confirmable).toBe(true);
              expect(onScreen).toBe(fx.draftId);
              expect(outstanding.has(fx.draftId)).toBe(false);
              outstanding.add(fx.draftId);
            }
            if (fx.t === 'show') onScreen = fx.state === 'review' ? (fx.draftId ?? null) : null;
          }
        }
      }),
      { numRuns: 500 },
    );
  });

  it('with one steady draft: confirm, failed save and retry each happen, and a save is never sent twice in flight', () => {
    const d1: BoxContext = { book: 'demo', hasDraft: true, draftId: 'd1', confirmable: true, online: true, transcribeAvailable: true, summary: 'Fiado $ 12.000 · Rosa' };
    const focused = fc.array(
      fc.constantFrom<ControllerEvent>({ t: 'button', press: 'short' }, { t: 'button', press: 'long' }, { t: 'context' }, { t: 'saveFailed' }, { t: 'saved' }, { t: 'resultDone' }, { t: 'hello' }),
      { maxLength: 40 },
    );
    let confirms = 0;
    let retries = 0;
    fc.assert(
      fc.property(focused, (run) => {
        const c = createBoxController();
        let inFlight = false;
        let failedOnce = false;
        for (const ev of run) {
          const out = c.handle(ev, d1);
          if (ev.t === 'saveFailed' && inFlight) {
            inFlight = false;
            failedOnce = true;
          }
          if (ev.t === 'saved' && inFlight) inFlight = false;
          for (const fx of out) {
            if (fx.t !== 'confirm') continue;
            expect(inFlight).toBe(false);
            inFlight = true;
            confirms += 1;
            if (failedOnce) retries += 1;
          }
        }
      }),
      { numRuns: 2000 },
    );
    // Coverage guard: the runs must really exercise saving and the retry after a failed save.
    expect(confirms).toBeGreaterThan(100);
    expect(retries).toBeGreaterThan(0);
  });

  it('timers, hello, context and the mic events never save; resultDone never cancels either', () => {
    fc.assert(
      fc.property(steps, (run) => {
        const c = createBoxController();
        for (const [ev, ctx] of run) {
          const out = c.handle(ev, ctx);
          if (ev.t !== 'button') expect(out.some((fx) => fx.t === 'confirm')).toBe(false);
          if (ev.t === 'resultDone') expect(out.some((fx) => fx.t === 'cancel')).toBe(false);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('every terminal card holds, and resultDone right after it with no draft shows the idle card', () => {
    fc.assert(
      fc.property(steps, (run) => {
        const c = createBoxController();
        const noDraft: BoxContext = { book: 'demo', hasDraft: false, draftId: null, confirmable: false, online: true, transcribeAvailable: true };
        for (const [ev, ctx] of run) {
          const out = c.handle(ev, ctx);
          const last = out.filter((fx): fx is Show => fx.t === 'show').pop();
          if (last && TERMINAL_KEYS.has(last.title.key)) {
            expect(last.hold).toBe(true);
            expect(c.phase).toBe('result');
          }
          if (last?.hold) expect(c.phase).toBe('result');
        }
        if (c.phase === 'result') {
          const back = c.handle({ t: 'resultDone' }, noDraft);
          expect(back).toEqual([{ t: 'show', state: 'idle', title: { key: 'box.idle' }, body: { key: 'box.idleHint' } }]);
          expect(c.phase).toBe('idle');
        }
      }),
      { numRuns: 500 },
    );
  });

  it('the private book never opens the mic or transcribes', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(event, context), { maxLength: 60 }), (run) => {
        const c = createBoxController();
        for (const [ev, ctx] of run) {
          const priv: BoxContext = { ...ctx, book: 'private' };
          const out = c.handle(ev, priv);
          expect(out.some((fx) => fx.t === 'transcribe' || (fx.t === 'send' && fx.cmd === 'listen'))).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });
});
