export const HISTORY_LIMIT = 500;

export function predictNext(history: readonly string[], current: string, available: ReadonlySet<string>) {
  const counts = new Map<string, number>();
  let total = 0;
  for (let i = 1; i < history.length; i += 1) {
    const next = history[i];
    if (history[i - 1] !== current || !available.has(next)) continue;
    counts.set(next, (counts.get(next) ?? 0) + 1);
    total += 1;
  }
  return Array.from(counts, ([id, count]) => ({ id, probability: count / total }))
    .sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id)).slice(0, 3);
}
