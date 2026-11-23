// boxtexts.spec.ts: every text sent to the box card fits its limits (title <= 18, body <= 60 code points) in es and en.
// Also checks the review summary keeps the amount whole and truncates only the customer name.

import { describe, expect, it } from 'vitest';
import { makeT, type Lang } from '../../src/i18n/index.js';
import { boxSummary } from '../../src/ui/useBox.js';

const TITLE_MAX = 18;
const BODY_MAX = 60;
const len = (s: string) => [...s].length;
const langs: Lang[] = ['es', 'en'];
const amounts = [500, 12000, 1250000, 12000000];
const names = ['Rosa Pérez', 'Carlos Díaz', 'Marta Ruiz', 'Maria Fernanda Rodríguez de la Cruz'];

describe.each(langs)('box texts (%s)', (lang) => {
  const t = makeT(lang);

  it('fixed cards fit', () => {
    for (const key of ['box.idle', 'box.listening', 'box.thinking', 'box.review', 'box.saving', 'box.cancelled', 'box.offline', 'box.private', 'box.noTranscribe', 'box.blocked', 'box.notUnderstood', 'box.saveFailed', 'box.missingCustomer', 'box.missingAmount', 'box.whichCustomer', 'box.unknownCustomer', 'box.missingKind', 'box.cantSave'] as const) {
      expect(len(t(key)), key).toBeLessThanOrEqual(TITLE_MAX);
    }
    for (const key of ['box.idleHint', 'box.listeningHint', 'box.retryHint', 'box.closerHint'] as const) expect(len(t(key)), key).toBeLessThanOrEqual(BODY_MAX);
  });

  it('saved title fits for large balances', () => {
    for (const balance of ['$ 7.000', '$ 1.250.000', '$ 12.000.000']) expect(len(t('box.saved', { balance })), balance).toBeLessThanOrEqual(TITLE_MAX);
  });

  it('review body fits, keeps the amount whole and shortens only the name', () => {
    for (const kind of ['charge', 'payment'] as const) {
      for (const amountCop of amounts) {
        for (const customer of names) {
          const summary = boxSummary(t, { kind, amountCop, customer });
          const body = t('box.reviewHint', { summary });
          expect(len(body), body).toBeLessThanOrEqual(BODY_MAX);
          expect(body).toMatch(/\$ \d{1,3}(\.\d{3})*/);
          const digits = new Intl.NumberFormat('es-CO').format(amountCop);
          expect(body).toContain(`$ ${digits}`);
        }
      }
    }
    expect(t('box.reviewHint', { summary: boxSummary(t, { kind: 'charge', amountCop: 12000, customer: 'Rosa Pérez' }) })).toContain('Rosa Pérez');
  });
});
