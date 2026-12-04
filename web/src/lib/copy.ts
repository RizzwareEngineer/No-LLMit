export const TAGLINE = 'A real-time poker benchmark for LLMs.';

export const WHY = [
  'LLMs are bad at poker.',
  'See for yourself.',
] as const;

export const PLAY_SOON = 'Play vs. LLMs (coming soon)';
export const DONATE = 'Donate';

export const OWNER_HANDLE = '@RizzwareEngineer';
export const DONATION = [
  `${OWNER_HANDLE} pays for every inference call out of pocket.`,
  'Today that allows for nine small, low-cost models, at about $0.50 a day.',
  "To benchmark a SOTA model, we'd need about $10 a day.",
  'Donations add better models to the player pool.',
  'Any amount goes a long way!',
] as const;
export const USAGE_HINT = [DONATION[0], DONATION[DONATION.length - 1]] as const;
export const NO_HAND = 'no hand yet';
