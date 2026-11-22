// ReviewForm.tsx: editable draft form — kind, customer, amount, note, origin badge and balance preview.
// Save is disabled until kind, customer and amount are valid; one draft id is reused across retries
// and a ref guard makes double clicks a no-op. The ledger, never the model, computes the preview.

import { useRef, useState } from 'preact/hooks';
import { balanceOf, isValidAmount, MAX_AMOUNT_COP, MAX_MOVEMENT_NOTE_LENGTH, type LedgerState, type MovementKind, type Rejection } from '../ledger/ledger.js';
import type { LedgerStore } from '../storage/types.js';
import type { InferenceOrigin } from '../ai/types.js';
import type { T } from '../i18n/index.js';
import { formatCop } from './format.js';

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
  readonly init: DraftInit;
  readonly ledger: LedgerState;
  readonly store: LedgerStore;
  readonly t: T;
  readonly newId: () => string;
  readonly onLedger: (state: LedgerState) => void;
  readonly onStatus: (text: string, tone: StatusTone) => void;
  readonly onDone: () => void;
  readonly onCancel: () => void;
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

export function ReviewForm({ init, ledger, store, t, newId, onLedger, onStatus, onDone, onCancel }: Props) {
  const [kind, setKind] = useState<MovementKind | ''>(init.kind);
  const [customerId, setCustomerId] = useState(init.customerId);
  const [amountText, setAmountText] = useState(init.amountText);
  const [note, setNote] = useState(init.note);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [failedBefore, setFailedBefore] = useState(false);
  const busy = useRef(false);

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
  let exceeds: string | null = null;
  if (customer && kind !== '' && amountValid) {
    const current = balanceOf(ledger, customer.id);
    const next = current + (kind === 'charge' ? amount : -amount);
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
    } catch {
      onStatus(t('storageError'), 'error');
    }
  }

  async function save() {
    if (busy.current || !canSave || kind === '' || !customer || amount === undefined) return;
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
        onStatus(t(key, { amount: formatCop(amount), name: customer.alias, balance }), 'ok');
        onDone();
      } else {
        onStatus(rejectionText(result.reason), 'error');
        setFailedBefore(true);
      }
    } catch {
      onStatus(t('storageError'), 'error');
      setFailedBefore(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  function rejectionText(reason: Rejection): string {
    const balance = customer ? formatCop(balanceOf(ledger, customer.id)) : formatCop(0);
    return t(`rej_${reason}`, { balance });
  }

  const saveLabel = saving ? t('saving') : failedBefore ? t('retry') : t('save');

  return (
    <form
      class="card review"
      aria-labelledby="review-title"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 id="review-title">{t('reviewTitle')}</h2>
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
        {init.notFoundRef && !customer && (
          <button type="button" class="secondary" data-testid="create-ref-btn" onClick={() => void createCustomer(init.notFoundRef!)}>
            {t('createCustomer', { name: init.notFoundRef })}
          </button>
        )}
      </div>

      <div class="field inline">
        <label for="new-customer">{t('newCustomerLabel')}</label>
        <div class="row">
          <input
            id="new-customer"
            type="text"
            autocomplete="off"
            data-testid="new-customer-input"
            value={newName}
            onInput={(event) => setNewName(event.currentTarget.value)}
          />
          <button type="button" class="secondary" data-testid="new-customer-btn" disabled={newName.trim() === ''} onClick={() => void createCustomer(newName)}>
            {t('newCustomerAdd')}
          </button>
        </div>
      </div>

      <div class="field">
        <label for="draft-amount">{t('amount')}</label>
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
        {amountError ? (
          <small id="amount-error" class="warn" data-testid="amount-error">
            {amountError}
          </small>
        ) : (
          <small id="amount-hint">{amountValid ? formatCop(amount) : t('amountHint')}</small>
        )}
      </div>

      <div class="field">
        <label for="draft-note">{t('note')}</label>
        <input id="draft-note" type="text" maxLength={MAX_MOVEMENT_NOTE_LENGTH} value={note} onInput={(event) => setNote(event.currentTarget.value)} />
      </div>

      {preview && (
        <p class="preview" data-testid="balance-preview">
          {preview}
        </p>
      )}
      {exceeds && <p class="warn">{exceeds}</p>}
      {missing.length > 0 && (
        <p class="hint" id="missing-hint" data-testid="missing-hint">
          {t('missingPrefix')} {missing.join(', ')}
        </p>
      )}

      <div class="row">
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
