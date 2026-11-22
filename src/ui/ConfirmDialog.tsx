// ConfirmDialog.tsx: confirmation modal built on the native <dialog> element (focus trap and Esc come free).
// Falls back to the open attribute where showModal is missing (jsdom).

import { useEffect, useRef } from 'preact/hooks';

interface Props {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({ open, title, body, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      class="confirm"
      aria-labelledby="confirm-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      {open && (
        <form method="dialog" onSubmit={(event) => event.preventDefault()}>
          <h2 id="confirm-title">{title}</h2>
          <p>{body}</p>
          <div class="row">
            <button type="button" class="secondary" data-testid="confirm-cancel" onClick={onCancel}>
              {cancelLabel}
            </button>
            <button type="button" class="primary" data-testid="confirm-ok" onClick={onConfirm}>
              {confirmLabel}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
