import type { StreamFrame } from '../../src/lib/contract.ts';

export function blockReader() {
  let rest = '';
  return (text: string) => {
    const blocks = (rest + text).split('\n\n');
    rest = blocks.pop()!;
    return blocks.filter(block => block.startsWith('data: '));
  };
}

export const frameIn = (block: string) => JSON.parse(block.slice('data: '.length).split('\n')[0]) as StreamFrame;
