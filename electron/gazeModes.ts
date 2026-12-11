export const gazeModes = {
  high: { buttons: 9, dwellMs: 2000 },
  medium: { buttons: 6, dwellMs: 2000 },
  low: { buttons: 4, dwellMs: 2000 },
} as const;

export type GazeMode = keyof typeof gazeModes;

export function recommendGazeMode(error: number): GazeMode {
  if (error <= 0.035) return 'high';
  if (error <= 0.06) return 'medium';
  return 'low';
}
