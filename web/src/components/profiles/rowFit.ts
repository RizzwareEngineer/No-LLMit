import { TYPE } from '@/lib/type';

const PHONE_ROW = 40, PHONE_ROW_MAX = 48;
export type PhoneRow = { model: boolean; above: number; height: number };
export function phoneRowHeight(room: number, rows: PhoneRow[]) {
  const models = rows.filter(r => r.model).length;
  let used = 0, shown = 0, rest = 0;
  for (const { model, above, height } of rows) {
    const taken = above + (model ? PHONE_ROW : height);
    if (used + taken > room + 0.5) break;
    used += taken;
    if (model) shown++;
    rest += model ? above : taken;
  }
  const share = (room - rest) / Math.max(1, shown);
  return models > Math.max(1, shown) ? share : Math.min(share, PHONE_ROW_MAX);
}

const CARD_ROW_MIN = 26, CARD_ROW_MAX = 52;
const floorTenth = (px: number) => Math.floor(px * 10) / 10;
export const cardRowHeight = (roomForRows: number, rows: number) => Math.max(CARD_ROW_MIN, Math.min(floorTenth(roomForRows / rows), CARD_ROW_MAX));

const LEAD_FROM = 50, LEAD_UNTIL = 46;
export type CardWidths = { room: number; table: number; columns: number; air: number; lead: boolean };
export function cardTextSize(row: number, { room, table, lead }: CardWidths) {
  const inLead = lead ? table : (table * TYPE.lead) / TYPE.body;
  return inLead < room - 2 && row >= (lead ? LEAD_UNTIL : LEAD_FROM) ? TYPE.lead : TYPE.body;
}
export function columnAir({ room, table, columns, air }: CardWidths) {
  const even = Math.max(0, floorTenth((room - table) / Math.max(1, columns)));
  return even < air || even - air > 0.5 ? even : air;
}
