export const gazeModes = {
  high: { buttons: 9, dwellMs: 1200 },
  medium: { buttons: 6, dwellMs: 1800 },
  low: { buttons: 4, dwellMs: 2500 },
} as const;

export type GazeMode = keyof typeof gazeModes;

export function recommendGazeMode(error: number): GazeMode {
  if (error <= 0.035) return 'high';
  if (error <= 0.06) return 'medium';
  return 'low';
}
