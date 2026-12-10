const seen = new Set<string>();

/** Предупреждение в консоль, одинаковое один раз на страницу. */
export function warnOnce(message: string): void {
  if (seen.has(message)) return;
  seen.add(message);
  console.warn(`[hintdata] ${message}`);
}
