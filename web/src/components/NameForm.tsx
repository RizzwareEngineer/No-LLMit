"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { nameForms } from "@/lib/names";

export default function NameForm({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [form, setForm] = useState(name);
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const fit = () => {
      const el = ref.current;
      if (!el || !(parseFloat(getComputedStyle(host).maxWidth) > 0)) { setForm(name); return; }
      const was = el.textContent, forms = nameForms(name);
      let pick = forms.at(-1)!;
      for (const f of forms) { el.textContent = f; if (host.scrollWidth <= host.clientWidth) { pick = f; break; } }
      el.textContent = was;
      setForm(pick);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host.closest(".card-chrome") ?? document.documentElement);
    ro.observe(host);
    return () => ro.disconnect();
  }, [name]);
  return <span ref={ref}>{form}</span>;
}
