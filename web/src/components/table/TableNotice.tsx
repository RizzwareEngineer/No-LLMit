"use client";

import { useEffect, useState } from "react";
import { Moon } from "@phosphor-icons/react";
import type { TableNoticePayload } from "@/lib/contract";
import { noticeWords } from "./felt";

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export default function TableNotice({ notice, phone = false }: { notice: TableNoticePayload; phone?: boolean }) {
  const { headline, detail } = noticeWords(notice, useNow(30_000));
  return (
    <div role="status" data-lod-text className={`flex flex-col items-center bg-white px-s4 rounded text-center text-ink shadow-panel ${phone ? 'gap-s1 py-s3 max-w-[360px] text-body' : 'py-s1 max-w-full text-small leading-4'}`}>
      <div className="flex items-center gap-s2 font-bold"><Moon size={14} weight="bold" aria-hidden className="shrink-0" />{headline}</div>
      {detail && <div>{detail}</div>}
    </div>
  );
}
