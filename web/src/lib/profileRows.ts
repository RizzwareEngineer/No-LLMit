export function dashRows(noHands: string[], pending: string[], seated: string[] | undefined, all: boolean): string[] {
  return [...new Set([...noHands, ...pending])].filter(name => all || !seated || seated.includes(name));
}
