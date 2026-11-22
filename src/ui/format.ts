// format.ts: COP money formatting (es-CO, no decimals) shared by both languages, and id helper.
// Output looks like "$ 12.000" (with a non-breaking space between symbol and digits).

const cop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });

export function formatCop(value: number): string {
  return cop.format(value);
}

export function initialsOf(alias: string): string {
  return alias.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toLocaleUpperCase();
}

export function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
