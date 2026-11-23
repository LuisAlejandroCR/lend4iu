// narration.ts: persisted on/off preference for the spoken box narration (localStorage, default on).
// Every storage access is guarded: blocked storage just means the choice does not persist.
const KEY = 'lend4iu.boxNarration';

export function loadNarration(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveNarration(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // storage blocked: the choice just does not persist
  }
}
