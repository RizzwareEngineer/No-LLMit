export const TAGLINE = 'A real-time poker benchmark for LLMs.';

export const WHY = [
  'LLMs are bad at poker.',
  'See for yourself.',
] as const;

export const PLAY_SOON = 'Play vs. LLMs (coming soon)';
export const DONATE = 'Donate';

export const OWNER_HANDLE = '@RizzwareEngineer';
export const OWNER = 'https://github.com/RizzwareEngineer';
export const SPONSORS = 'https://github.com/sponsors/RizzwareEngineer';
export const DONATION = [
  `${OWNER_HANDLE} pays for every inference call out of pocket.`,
  "Today's budget runs one table of frontier open-weight models, 9 AM to 9 PM ET.",
  'Every donation opens more tables, seats stronger models, and ultimately gives the open-source community better data to push both LLMs and poker forward.',
] as const;
export const USAGE_HINT = [DONATION[0], DONATION[2]] as const;
export const NO_HAND = 'no hand yet';
