// ReviewForm.tsx: editable draft form — kind, customer, amount, note, origin badge and balance preview.
// Save is disabled until kind, customer and amount are valid; one draft id is reused across retries
// and a ref guard makes double clicks a no-op. The ledger, never the model, computes the preview.

import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { balanceOf, isValidAmount, MAX_AMOUNT_COP, MAX_MOVEMENT_NOTE_LENGTH, type LedgerState, type MovementKind } from '../ledger/ledger.js';
import type { LedgerStore } from '../storage/types.js';
import type { InferenceOrigin } from '../ai/types.js';
import type { T, MessageKey, Params } from '../i18n/index.js';
import { formatCop, initialsOf } from './format.js';
import type { VoiceReview } from '../voice/types.js';

export type DraftOrigin = InferenceOrigin | 'manual';

export interface DraftInit {
  readonly draftId: string;
  readonly kind: MovementKind | '';
  readonly customerId: string;
  readonly amountText: string;
  readonly note: string;
  readonly origin: DraftOrigin;
  readonly notFoundRef?: string;
}

export type StatusTone = 'ok' | 'error' | 'info';

interface Props {
  /** 'sheet': a short handwritten confirmation slip; the full fields open only when something is missing or on Corregir. */
  readonly variant?: 'card' | 'sheet';
  readonly init: DraftInit;
  readonly ledger: LedgerState;
  readonly store: LedgerStore;
  readonly t: T;
  readonly newId: () => string;
  readonly onLedger: (state: LedgerState) => void;
  readonly onStatus: (key: MessageKey, tone: StatusTone, params?: Params) => void;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onVoiceReview?: (review: VoiceReview | null) => void;
}

const ORIGIN_KEY = {
  on_device: 'originOn_device',
  in_cloud: 'originIn_cloud',
  unverified: 'originUnverified',
  manual: 'originManual',
} as const;

const AMOUNT_PATTERN = /^(?:\d{1,3}(?:\.\d{3})+|\d+)$/;

export type AmountParse =
  | { readonly status: 'empty' }
  | { readonly status: 'invalid' | 'too_large' }
  | { readonly status: 'ok'; readonly value: number };

export function parseAmountText(text: string): AmountParse {
  const trimmed = text.trim();
  if (trimmed === '') return { status: 'empty' };
  if (!AMOUNT_PATTERN.test(trimmed)) return { status: 'invalid' };
  const value = Number(trimmed.replace(/\./g, ''));
  if (!Number.isSafeInteger(value) || value > MAX_AMOUNT_COP) return { status: 'too_large' };
  return value > 0 ? { status: 'ok', value } : { status: 'invalid' };
}

export function ReviewForm({ init, ledger, store, t, newId, onLedger, onStatus, onDone, onCancel, onVoiceReview, variant = 'card' }: Props) {
  const [kind, setKind] = useState<MovementKind | ''>(init.kind);
  const [customerId, setCustomerId] = useState(init.customerId);
  const [amountText, setAmountText] = useState(init.amountText);
  const [note, setNote] = useState(init.note);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [failedBefore, setFailedBefore] = useState(false);
  const [showNewCustomer, setShowNewCustomer] = useState(!ledger.customers.length || !!init.notFoundRef);
  const busy = useRef(false);
  const [editing, setEditing] = useState(variant === 'card');

  const parsed = parseAmountText(amountText);
  const amount = parsed.status === 'ok' ? parsed.value : undefined;
  const amountValid = amount !== undefined && isValidAmount(amount);
  const amountError =
    parsed.status === 'invalid' ? t('amountInvalid') : parsed.status === 'too_large' ? t('amountTooLarge') : null;
  const customer = ledger.customers.find((c) => c.id === customerId);
  const missing: string[] = [];
  if (kind === '') missing.push(t('missingKind'));
  if (!customer) missing.push(t('missingCustomer'));
  if (!amountValid) missing.push(t('missingAmount'));
  const canSave = missing.length === 0 && !saving;

  let preview: string | null = null;
  let currentBalance: number | null = null;
  let nextBalance: number | null = null;
  let exceeds: string | null = null;
  if (customer && kind !== '' && amountValid) {
    const current = balanceOf(ledger, customer.id);
    const next = current + (kind === 'charge' ? amount : -amount);
    currentBalance = current;
    nextBalance = next;
    preview = t('balancePreview', { name: customer.alias, current: formatCop(current), next: formatCop(next) });
    if (next < 0) exceeds = t('exceedsWarning', { balance: formatCop(current) });
  }

  async function createCustomer(alias: string) {
    const name = alias.trim();
    if (!name) return;
    try {
      const id = newId();
      const next = await store.addCustomer({ id, alias: name });
      onLedger(next);
      setCustomerId(id);
      setNewName('');
      setShowNewCustomer(false);
    } catch {
      onStatus('storageError', 'error');
    }
  }

  async function save(): Promise<number | null> {
    if (busy.current || !canSave || kind === '' || !customer || amount === undefined) return null;
    busy.current = true;
    setSaving(true);
    try {
      const result = await store.confirm(
        {
          draftId: init.draftId,
          customerId: customer.id,
          kind,
          amountCop: amount,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        new Date().toISOString(),
      );
      if (result.ok) {
        onLedger(result.state);
        const balance = formatCop(balanceOf(result.state, customer.id));
        const key = result.duplicate ? 'savedDuplicate' : kind === 'charge' ? 'savedCharge' : 'savedPayment';
        onStatus(key, 'ok', { amount: formatCop(amount), name: customer.alias, balance });
        onDone();
        return balanceOf(result.state, customer.id);
      } else {
        onStatus(`rej_${result.reason}`, 'error', { balance: formatCop(balanceOf(ledger, customer.id)) });
        setFailedBefore(true);
        return null;
      }
    } catch {
      onStatus('storageError', 'error');
      setFailedBefore(true);
      return null;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  useLayoutEffect(() => {
    if (!onVoiceReview) return;
    if (!canSave || kind === '' || !customer || amount === undefined || nextBalance === null || nextBalance < 0 || !Number.isSafeInteger(nextBalance) || note.trim().length > MAX_MOVEMENT_NOTE_LENGTH) {
      onVoiceReview(null);
      return;
    }
    onVoiceReview({
      fingerprint: JSON.stringify([init.draftId, kind, customer.id, amount, note.trim(), currentBalance, ledger.movements.length]),
      customer: customer.alias,
      kind,
      amountCop: amount,
      balanceCop: nextBalance,
      confirm: save,
    });
    return () => onVoiceReview(null);
  }, [onVoiceReview, canSave, kind, customer, amount, note, nextBalance, currentBalance, ledger, store, t]);

  useLayoutEffect(() => {
    if (missing.length > 0 && !editing) setEditing(true);
  }, [missing.length, editing]);

  const saveLabel = saving ? t('saving') : failedBefore ? t('retry') : t('save');

  if (!editing && kind !== '' && customer && amountValid && currentBalance !== null && nextBalance !== null) {
    return (
      <form class="review sheet" aria-labelledby="review-title" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h2 class="sr-only" id="review-title">{t('reviewTitle')}</h2>
        <span class={`sheet-stamp badge origin-${init.origin}`} data-testid="origin-badge">{t(ORIGIN_KEY[init.origin])}</span>
        <p class="sheet-heard">{init.origin === 'manual' ? t('sheetManual') : t('sheetHeard')}</p>
        <p class="sheet-line">{t(kind === 'charge' ? 'sheetLineCharge' : 'sheetLinePayment', { amount: formatCop(amount), name: customer.alias })}</p>
        {note.trim() && <p class="sheet-note">{note.trim()}</p>}
        <p class="sheet-balance" role="group" aria-label={preview ?? ''} data-testid="balance-preview">
          {t('notebookBalance')}: {formatCop(currentBalance)} → <strong>{nextBalance < 0 ? '—' : formatCop(nextBalance)}</strong>
        </p>
        {exceeds && <p class="warn">{exceeds}</p>}
        <p class="sheet-ask">{t('sheetAsk')}</p>
        <div class="sheet-actions">
          <button type="button" class="secondary" data-testid="edit-btn" onClick={() => setEditing(true)}>{t('sheetEdit')}</button>
          <button type="button" class="ghost" data-testid="cancel-btn" onClick={onCancel}>{t('cancel')}</button>
          <button type="submit" class="primary" data-testid="save-btn" disabled={!canSave}>{saving ? t('saving') : failedBefore ? t('retry') : t('confirm')}</button>
        </div>
      </form>
    );
  }

  return (
    <form
      class={variant === 'sheet' ? 'review sheet editing' : 'card review'}
      aria-labelledby="review-title"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 class="review-heading" id="review-title">{t('reviewTitle')}</h2>
      <p class="hint">{t('reviewSubtitle')}</p>
      <p class="origin">
        {t('originLabel')}: <span class={`badge origin-${init.origin}`} data-testid="origin-badge">{t(ORIGIN_KEY[init.origin])}</span>
      </p>

      <fieldset class="segmented">
        <legend>{t('kind')}</legend>
        <label class={kind === 'charge' ? 'on' : ''}>
          <input
            type="radio"
            name="kind"
            value="charge"
            checked={kind === 'charge'}
            data-testid="draft-kind-charge"
            onChange={() => setKind('charge')}
          />
          {t('kindCharge')}
        </label>
        <label class={kind === 'payment' ? 'on' : ''}>
          <input
            type="radio"
            name="kind"
            value="payment"
            checked={kind === 'payment'}
            data-testid="draft-kind-payment"
            onChange={() => setKind('payment')}
          />
          {t('kindPayment')}
        </label>
      </fieldset>

      <div class="field">
        <label for="draft-customer">{t('customer')}</label>
        <div class="customer-select">
        {customer && <span class="avatar" aria-hidden="true">{initialsOf(customer.alias)}</span>}
        <select
          id="draft-customer"
          data-testid="draft-customer"
          value={customerId}
          onChange={(event) => setCustomerId(event.currentTarget.value)}
        >
          <option value="">{t('customerPlaceholder')}</option>
          {ledger.customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.alias}
            </option>
          ))}
        </select>
        </div>
        {init.notFoundRef && !customer && (
          <button type="button" class="secondary" data-testid="create-ref-btn" onClick={() => void createCustomer(init.notFoundRef!)}>
            {t('createCustomer', { name: init.notFoundRef })}
          </button>
        )}
      </div>

      <div class="field amount-field">
        <label for="draft-amount">{t('amount')}</label>
        <div class="amount-input">
        <span aria-hidden="true">$</span>
        <input
          id="draft-amount"
          type="text"
          inputMode="numeric"
          autocomplete="off"
          enterkeyhint="done"
          data-testid="draft-amount"
          aria-describedby={amountError ? 'amount-error' : 'amount-hint'}
          aria-invalid={amountError ? 'true' : undefined}
          value={amountText}
          onInput={(event) => setAmountText(event.currentTarget.value)}
        />
        <small aria-hidden="true">COP</small>
        </div>
        {amountError ? (
          <small id="amount-error" class="warn" data-testid="amount-error">
            {amountError}
          </small>
        ) : (
          <small id="amount-hint">{amountValid ? formatCop(amount) : t('amountHint')}</small>
        )}
      </div>

      {preview && currentBalance !== null && nextBalance !== null && (
        <div class="balance-summary" role="group" aria-label={preview} data-testid="balance-preview">
          <div><span>{t('currentBalance')}</span><span class="amount">{formatCop(currentBalance)}</span></div>
          <div><span>{t(kind === 'charge' ? 'balanceAfterCharge' : 'balanceAfterPayment')}</span><strong class="amount">{nextBalance < 0 ? '—' : formatCop(nextBalance)}</strong></div>
        </div>
      )}
      {exceeds && <p class="warn">{exceeds}</p>}

      <details class="extra-field" data-testid="new-customer-details" open={showNewCustomer} onToggle={(event) => setShowNewCustomer(event.currentTarget.open)}>
        <summary>{t('newCustomerLabel')}</summary>
        <label for="new-customer">{t('newCustomerLabel')}</label>
        <div class="row">
          <input id="new-customer" type="text" autocomplete="off" data-testid="new-customer-input" value={newName} onInput={(event) => setNewName(event.currentTarget.value)} />
          <button type="button" class="secondary" data-testid="new-customer-btn" disabled={newName.trim() === ''} onClick={() => void createCustomer(newName)}>{t('newCustomerAdd')}</button>
        </div>
      </details>

      <details class="extra-field" open={init.note !== ''}>
        <summary>{t('note')}</summary>
        <label for="draft-note">{t('note')}</label>
        <input id="draft-note" type="text" maxLength={MAX_MOVEMENT_NOTE_LENGTH} value={note} onInput={(event) => setNote(event.currentTarget.value)} />
      </details>
      {missing.length > 0 && (
        <p class="hint" id="missing-hint" data-testid="missing-hint">
          {t('missingPrefix')} {missing.join(', ')}
        </p>
      )}

      <div class="row review-actions">
        <button type="button" class="secondary" data-testid="cancel-btn" onClick={onCancel}>
          {t('cancel')}
        </button>
        <button type="submit" class="primary" data-testid="save-btn" disabled={!canSave} aria-describedby={missing.length > 0 ? 'missing-hint' : undefined}>
          {saveLabel}
        </button>
      </div>
    </form>
  );
}
