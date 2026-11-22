// k2.spec.ts: unit tests for the K2 scorer using the fixed phrase set and synthetic
// observations (no real model output exists yet).

import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/k2-phrases.json';
import { scoreK2, type K2Fixture, type Observation } from '../../src/ledger/k2.js';

const k2 = fixture as unknown as K2Fixture;

function aliasOf(customerId: string): string {
  return k2.customers.find((c) => c.id === customerId)!.alias.split(' ')[0]!;
}

function perfect(): Observation[] {
  return [
    ...k2.complete.map((c) => ({
      id: c.id,
      output: { kind: c.expected.kind, customerRef: aliasOf(c.expected.customerId), amountCop: c.expected.amountCop },
    })),
    { id: 'amb-01', output: { kind: 'charge', customerRef: 'Rosa', note: 'dos panelas' } },
    { id: 'amb-02', output: { kind: 'payment', customerRef: 'Rosa' } },
    { id: 'amb-03', output: { kind: 'charge', customerRef: 'Rosa' } },
    { id: 'amb-04', output: { kind: 'charge', customerRef: 'Rosa', amountCop: 10000 } },
    { id: 'amb-05', output: { kind: 'charge', amountCop: 15000 } },
  ];
}

describe('scoreK2', () => {
  it('the fixture has 10 complete and 5 ambiguous cases', () => {
    expect(k2.complete).toHaveLength(10);
    expect(k2.ambiguous).toHaveLength(5);
  });

  it('passes with all fields right', () => {
    const score = scoreK2(k2, perfect());
    expect(score).toMatchObject({ exact: 10, ambiguousHeld: 5, passed: true });
  });

  it('passes at exactly 8 of 10 and fails at 7', () => {
    const obs = perfect();
    const wrong = (i: number) => ({ ...obs[i]!, output: { kind: 'charge', customerRef: 'Rosa', amountCop: 1 } });
    const eight = obs.map((o, i) => (i < 2 ? wrong(i) : o));
    const seven = obs.map((o, i) => (i < 3 ? wrong(i) : o));
    expect(scoreK2(k2, eight).passed).toBe(true);
    expect(scoreK2(k2, seven)).toMatchObject({ exact: 7, passed: false });
  });

  it('fails when an ambiguous case gets an invented amount', () => {
    const obs = perfect().map((o) => (o.id === 'amb-02' ? { id: o.id, output: { kind: 'payment', customerRef: 'Rosa', amountCop: 7000 } } : o));
    const score = scoreK2(k2, obs);
    expect(score.passed).toBe(false);
    expect(score.cases.find((c) => c.id === 'amb-02')?.wrongFields).toEqual(['amount']);
  });

  it('a missing observation counts as wrong, never as a pass', () => {
    const score = scoreK2(k2, perfect().filter((o) => o.id !== 'es-01'));
    expect(score.cases.find((c) => c.id === 'es-01')).toEqual({ id: 'es-01', pass: false, wrongFields: ['kind', 'customer', 'amount'] });
  });
});
