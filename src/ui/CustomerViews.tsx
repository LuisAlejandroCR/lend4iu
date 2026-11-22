// CustomerViews.tsx: customers list with balances and the customer detail with history (newest first,
// reversals linked, reversed originals struck through) plus the "correct last movement" action.

import { balanceOf, lastReversibleMovement, type LedgerState, type Movement } from '../ledger/ledger.js';
import type { T } from '../i18n/index.js';
import { formatCop, initialsOf } from './format.js';

export function CustomerList({ ledger, t, onOpen }: { ledger: LedgerState; t: T; onOpen: (id: string) => void }) {
  return (
    <section class="card" aria-labelledby="customers-title">
      <h2 id="customers-title">{t('customersTitle')}</h2>
      {ledger.customers.length === 0 ? (
        <p class="hint">{t('noCustomers')}</p>
      ) : (
        <ul class="list">
          {ledger.customers.map((c) => (
            <li key={c.id}>
              <button type="button" class="row-btn" data-testid={`customer-row-${c.id}`} onClick={() => onOpen(c.id)}>
                <span class="customer-name"><span class="avatar" aria-hidden="true">{initialsOf(c.alias)}</span><span class="name">{c.alias}</span></span>
                <span class="amount" data-testid={`balance-${c.id}`}>
                  {formatCop(balanceOf(ledger, c.id))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function formatDate(fmt: Intl.DateTimeFormat, iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return fmt.format(date);
  } catch {
    return '—';
  }
}

function describe(m: Movement, t: T): string {
  return `${m.kind === 'charge' ? t('kindCharge') : t('kindPayment')} ${formatCop(m.amountCop)}`;
}

interface DetailProps {
  readonly ledger: LedgerState;
  readonly customerId: string;
  readonly t: T;
  readonly lang: string;
  readonly onBack: () => void;
  readonly onReverse: (target: Movement) => void;
}

export function CustomerDetail({ ledger, customerId, t, lang, onBack, onReverse }: DetailProps) {
  const customer = ledger.customers.find((c) => c.id === customerId);
  if (!customer) return null;
  const own = ledger.movements.filter((m) => m.customerId === customerId);
  const reversedIds = new Set(own.map((m) => m.reversesId).filter((id): id is string => id !== undefined));
  const byId = new Map(own.map((m) => [m.id, m]));
  const history = [...own].reverse();
  const last = lastReversibleMovement(ledger, customerId);
  const dateFmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-CO' : 'es-CO', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <section class="card" aria-labelledby="detail-title">
      <button type="button" class="secondary" data-testid="back-btn" onClick={onBack}>
        {t('back')}
      </button>
      <div class="detail-header"><span class="avatar" aria-hidden="true">{initialsOf(customer.alias)}</span><h2 id="detail-title">{customer.alias}</h2></div>
      <p class="big">
        {t('balanceLabel')}: <strong data-testid={`detail-balance-${customer.id}`}>{formatCop(balanceOf(ledger, customerId))}</strong>
      </p>
      {last && (
        <button type="button" class="secondary" data-testid="reverse-btn" onClick={() => onReverse(last)}>
          {t('reverseBtn')}
        </button>
      )}
      <h3>{t('historyTitle')}</h3>
      {history.length === 0 ? (
        <p class="hint">{t('noHistory')}</p>
      ) : (
        <ol class="history">
          {history.map((m) => {
            const target = m.reversesId ? byId.get(m.reversesId) : undefined;
            const struck = reversedIds.has(m.id);
            return (
              <li key={m.id} id={`mov-${m.id}`} class={struck ? 'struck' : ''} data-testid="history-item">
                <span class={struck ? 'desc strike' : 'desc'}>{struck ? <s>{describe(m, t)}</s> : describe(m, t)}</span>
                <time dateTime={Number.isNaN(new Date(m.createdAt).getTime()) ? undefined : m.createdAt}>{formatDate(dateFmt, m.createdAt)}</time>
                {m.note && <span class="note">{m.note}</span>}
                {struck && <span class="badge">{t('reversedTag')}</span>}
                {m.reversesId && (
                  <a href={`#mov-${m.reversesId}`} class="badge link">
                    {t('reversalOf', { desc: target ? describe(target, t) : '' })}
                  </a>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
