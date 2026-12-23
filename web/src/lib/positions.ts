export const POSITIONS = [
  { id: 'UTG', name: 'Under The Gun', word: 'under the gun', tone: 'bg-red-700 text-white' },
  { id: 'UTG+1', name: 'Under The Gun +1', word: 'under the gun +1', tone: 'bg-red-600 text-white' },
  { id: 'MP', name: 'Middle Position', word: 'middle position', tone: 'bg-orange-700 text-white' },
  { id: 'MP+1', name: 'Middle Position +1', word: 'middle position +1', tone: 'bg-purple-700 text-white' },
  { id: 'HJ', name: 'Hijack', word: 'hijack', tone: 'bg-purple-600 text-white' },
  { id: 'CO', name: 'Cutoff', word: 'cutoff', tone: 'bg-green-700 text-white' },
  { id: 'BTN', name: 'Button (Dealer)', word: 'button', tone: 'bg-amber-700 text-white' },
  { id: 'SB', name: 'Small Blind', word: 'small blind', tone: 'bg-blue-600 text-white' },
  { id: 'BB', name: 'Big Blind', word: 'big blind', tone: 'bg-blue-700 text-white' },
] as const;
export const positionOf = (id: string) => POSITIONS.find(p => p.id === id) ?? { id, name: id, word: id.toLowerCase(), tone: 'bg-gray-600 text-white' };
