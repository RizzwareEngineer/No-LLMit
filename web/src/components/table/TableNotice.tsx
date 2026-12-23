"use client";

import { useEffect, useState } from "react";
import { Moon } from "@phosphor-icons/react";
import type { TableNoticePayload } from "@/lib/api";
import { SHADOW, TEXT } from "@/lib/tokens";
import { noticeWords } from "@/components/table/felt";

const LOOK = { boxShadow: SHADOW, color: TEXT } as const;

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function PhoneNotice({ notice }: { notice: TableNoticePayload }) {
  const { headline, detail } = noticeWords(notice, useNow(30_000));
  return (
    <div role="status" data-lod-text className="flex flex-col items-center gap-s1 bg-white px-s4 py-s3 rounded text-center max-w-[360px]" style={LOOK}>
      <div className="flex items-center gap-s2 text-body font-bold"><Moon size={14} weight="bold" aria-hidden />{headline}</div>
      {detail && <div className="text-body">{detail}</div>}
    </div>
  );
}

export function DeskNotice({ notice }: { notice: TableNoticePayload }) {
  const { headline, detail } = noticeWords(notice, useNow(30_000));
  return (
    <div role="status" data-lod-text className="flex flex-col items-center bg-white px-s4 py-s1 rounded max-w-full text-small leading-4 text-center" style={LOOK}>
      <span className="flex items-center gap-s2 font-bold"><Moon size={14} weight="bold" aria-hidden className="shrink-0" />{headline}</span>
      {detail && <span>{detail}</span>}
    </div>
  );
}
