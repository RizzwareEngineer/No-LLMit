const shortName = (name: string) => name.split(' ').filter((w, i) => i === 0 || !/^V?\d+(\.\d+)*$/.test(w)).join(' ');
const SIZE = /^[A-Z]?\d+(\.\d+)?[BMK]$/i;
const shorterName = (name: string) => { const w = shortName(name).split(' '), rest = w.slice(1); return rest.length >= 2 && !rest.every(x => SIZE.test(x)) ? rest.join(' ') : w.join(' '); };
const fewerSizes = (name: string) => { const w = shortName(name).split(' '); return w.length >= 3 && SIZE.test(w.at(-1)!) && SIZE.test(w.at(-2)!) ? w.slice(0, -1).join(' ') : w.join(' '); };
export const nameForms = (name: string) => [...new Set([name, shortName(name), shorterName(name), fewerSizes(name)])].sort((a, b) => b.length - a.length);
