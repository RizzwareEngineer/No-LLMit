'use client';

import type { CSSProperties } from 'react';
import DeskSeat from './DeskSeat';
import DeskFelt from './DeskFelt';
import { FarContext } from './StackGlyph';
import { SEATS_AT } from './deskPlaces';
import type { Felt } from './felt';
import type { Seat } from './seats';
import { FAR_LOGO, SEAT, SEAT_LOGO, TABLE_W, boxStyle } from '@/lib/tableSizes';

const cell = (edges: string) => ({ className: `border-line ${edges}`, style: boxStyle(SEAT) });
const FAR_SIZES = { '--lod-g': FAR_LOGO.near / SEAT_LOGO, '--lod-f': 1.3, '--lod-b': 1.3, '--lod-bd': '8px', '--lod-pu': '6px' } as CSSProperties;

export default function DeskTable({ seats, felt, thinking, lod }: { seats: Seat[]; felt: Felt; thinking: number | undefined; lod: 'far' | 'morph' | undefined }) {
  const seatAt = (i: number) => felt.blank ? <div data-seat={i} className="h-full w-full rounded bg-white shadow-panel" />
    : seats[i] && <DeskSeat {...seats[i]} thinking={i === thinking} />;
  return (
    <FarContext.Provider value={!!lod}>
      <div data-desk-table data-lod={lod} data-lod-pot={lod ? 'hide' : undefined} className="hidden md:block relative bg-white shrink-0 self-stretch rounded shadow-panel" style={{ width: TABLE_W, ...(lod && FAR_SIZES) }}>
        <table role="presentation" className="table-fixed w-full h-full" style={{ borderCollapse: 'collapse', borderSpacing: 0 }}>
          <tbody>
            <tr>
              <td {...cell('border-r border-b')} />
              {SEATS_AT.top.map((seat, i) => (
                <td key={seat} {...cell(`border-b ${i < SEATS_AT.top.length - 1 ? 'border-r' : ''}`)}>{seatAt(seat)}</td>
              ))}
              <td {...cell('border-l border-b')} />
            </tr>
            {SEATS_AT.left.map((seat, row) => (
              <tr key={seat}>
                <td {...cell('border-r border-b')}>
                  <div className="flex justify-end h-full">{seatAt(seat)}</div>
                </td>
                {row === 0 && (
                  <td colSpan={SEATS_AT.top.length} rowSpan={SEATS_AT.left.length} className="border-b border-line">
                    <div className="flex items-center justify-center h-full"><DeskFelt felt={felt} /></div>
                  </td>
                )}
                <td {...cell('border-l border-b')}>
                  <div className="flex justify-start h-full">{seatAt(SEATS_AT.right[row])}</div>
                </td>
              </tr>
            ))}
            <tr>
              <td {...cell('border-r')} />
              <td colSpan={SEATS_AT.top.length} className="p-0" style={{ height: SEAT.h }}>
                <div className="flex h-full">
                  {SEATS_AT.bottom.map((seat, i) => (
                    <div key={seat} className={`flex-1 border-line ${i < SEATS_AT.bottom.length - 1 ? 'border-r' : ''}`}>{seatAt(seat)}</div>
                  ))}
                </div>
              </td>
              <td {...cell('border-l')} />
            </tr>
          </tbody>
        </table>
      </div>
    </FarContext.Provider>
  );
}
