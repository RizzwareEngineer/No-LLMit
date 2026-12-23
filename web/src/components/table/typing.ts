export const typingMs = (chars: number, pace?: number) => (pace && pace > 0 ? pace : 1) * Math.min(25, 15000 / Math.max(chars, 1));

export const typedSoFar = (text: string, key: string, began: { key: string; at: number } | null, now: number, pace?: number) => {
  if (!key || !began || began.key !== key) return 0;
  return Math.min(text.length + 1, Math.floor((now - began.at) / typingMs(text.length, pace)));
};
