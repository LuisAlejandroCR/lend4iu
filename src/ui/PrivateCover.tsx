// PrivateCover.tsx: overlay showing a closed leather notebook with elastic band, brass padlock and torn label.
// After a hold it swings the cover open and calls onDone; click/Enter/Escape skips; reduced motion skips the swing.
import { useEffect, useRef, useState } from 'preact/hooks';
import './private-cover.css';

export const COVER_OPEN_MS = 900;

export type PrivateCoverLabels = { label: string; tag: string; caption: string };

export function PrivateCover({
  labels,
  onDone,
  holdMs = 1400,
}: {
  labels: PrivateCoverLabels;
  onDone: () => void;
  holdMs?: number;
}) {
  const [opening, setOpening] = useState(false);
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const timers = useRef<number[]>([]);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    onDoneRef.current();
  };

  useEffect(() => {
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      timers.current.push(window.setTimeout(finish, holdMs));
    } else {
      timers.current.push(
        window.setTimeout(() => {
          setOpening(true);
          timers.current.push(window.setTimeout(finish, COVER_OPEN_MS));
        }, holdMs),
      );
    }
    return () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [];
    };
  }, [holdMs]);

  return (
    <div
      class={`private-cover${opening ? ' opening' : ''}`}
      role="img"
      aria-label={labels.label}
      data-testid="private-cover"
      tabIndex={0}
      onClick={finish}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          finish();
        }
      }}
    >
      <div class="pc-stage">
        <div class="pc-book">
          <div class="pc-pages" />
          <div class="pc-cover">
            <div class="pc-band" />
            <div class="pc-label">
              <span>{labels.tag}</span>
            </div>
            <div class="pc-clasp" />
            <svg class="pc-lock" viewBox="0 0 40 64" aria-hidden="true">
              <path d="M20 2 V14" stroke="#8a6a2a" stroke-width="2" fill="none" />
              <path d="M11 30 V22 a9 9 0 0 1 18 0 V30" stroke="#d6b45e" stroke-width="4" fill="none" />
              <rect x="5" y="30" width="30" height="28" rx="5" fill="#b8923c" stroke="#8a6a2a" stroke-width="2" />
              <circle cx="20" cy="42" r="3.5" fill="#5a421a" />
              <rect x="18.5" y="43" width="3" height="8" rx="1.5" fill="#5a421a" />
            </svg>
          </div>
        </div>
        <p class="pc-caption">{labels.caption} 🔒</p>
      </div>
    </div>
  );
}
