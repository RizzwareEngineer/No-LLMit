"use client";

import type { CSSProperties } from "react";
import DeskSeat from "@/components/Player";
import DeskFelt from "@/components/TableFelt";
import { FarContext } from "@/components/StackGlyph";
import { SEATS_AT } from "@/components/table/deskPlaces";
import type { Felt } from "@/components/table/felt";
import type { Seat } from "@/components/table/seats";
import { FAR_LOGO, SEAT_CELL_CLASS, SEAT_LOGO, SEAT_ROW_CLASS, TABLE_W } from "@/lib/sizes";
import { SHADOW } from "@/lib/tokens";

const LINE = '1px solid rgba(55, 53, 47, 0.09)';
const FAR_SIZES = { '--lod-g': FAR_LOGO.near / SEAT_LOGO, '--lod-f': 1.3, '--lod-b': 1.3, '--lod-bd': '8px', '--lod-pu': '6px' } as CSSProperties;

export default function DeskTable({ seats, felt, thinking, lod }: { seats: Seat[]; felt: Felt; thinking: number | undefined; lod: 'far' | 'morph' | undefined }) {
  const seatAt = (i: number) => felt.blank ? <div data-seat={i} className="h-full w-full rounded bg-white" style={{ boxShadow: SHADOW }} />
    : seats[i] && <DeskSeat {...seats[i]} thinking={i === thinking} />;
  return (
    <FarContext.Provider value={!!lod}>
      <div data-desk-table data-lod={lod} data-lod-pot={lod ? 'hide' : undefined} className="hidden md:block relative bg-white shrink-0 self-stretch rounded" style={{ width: TABLE_W, boxShadow: SHADOW, ...(lod && FAR_SIZES) }}>
        <table role="presentation" className="table-fixed w-full h-full" style={{ borderCollapse: 'collapse', borderSpacing: 0 }}>
          <tbody>
            <tr>
              <td className={SEAT_CELL_CLASS} style={{ borderRight: LINE, borderBottom: LINE }} />
              {SEATS_AT.top.map((seat, i) => (
                <td key={seat} className={SEAT_CELL_CLASS} style={{ borderBottom: LINE, borderRight: i < SEATS_AT.top.length - 1 ? LINE : undefined }}>{seatAt(seat)}</td>
              ))}
              <td className={SEAT_CELL_CLASS} style={{ borderLeft: LINE, borderBottom: LINE }} />
            </tr>
            {SEATS_AT.left.map((seat, row) => (
              <tr key={seat}>
                <td className={SEAT_CELL_CLASS} style={{ borderRight: LINE, borderBottom: LINE }}>
                  <div className="flex justify-end h-full">{seatAt(seat)}</div>
                </td>
                {row === 0 && (
                  <td colSpan={SEATS_AT.top.length} rowSpan={SEATS_AT.left.length} style={{ borderBottom: LINE }}>
                    <div className="flex items-center justify-center h-full"><DeskFelt felt={felt} /></div>
                  </td>
                )}
                <td className={SEAT_CELL_CLASS} style={{ borderLeft: LINE, borderBottom: LINE }}>
                  <div className="flex justify-start h-full">{seatAt(SEATS_AT.right[row])}</div>
                </td>
              </tr>
            ))}
            <tr>
              <td className={SEAT_CELL_CLASS} style={{ borderRight: LINE }} />
              <td colSpan={SEATS_AT.top.length} className={`${SEAT_ROW_CLASS} p-0`}>
                <div className="flex h-full">
                  {SEATS_AT.bottom.map((seat, i) => (
                    <div key={seat} className="flex-1" style={{ borderRight: i < SEATS_AT.bottom.length - 1 ? LINE : undefined }}>{seatAt(seat)}</div>
                  ))}
                </div>
              </td>
              <td className={SEAT_CELL_CLASS} style={{ borderLeft: LINE }} />
            </tr>
          </tbody>
        </table>
      </div>
    </FarContext.Provider>
  );
}
