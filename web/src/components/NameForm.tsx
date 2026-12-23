"use client";

import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { nameForms } from "@/lib/names";

function longestThatFits(name: string, text: HTMLElement, host: HTMLElement) {
  if (!(parseFloat(getComputedStyle(host).maxWidth) > 0)) return name;
  const shown = text.textContent, forms = nameForms(name);
  const fitting = forms.find(form => { text.textContent = form; return host.scrollWidth <= host.clientWidth; });
  text.textContent = shown;
  return fitting ?? forms.at(-1)!;
}

function useFittingName(name: string, ref: RefObject<HTMLElement | null>) {
  const [form, setForm] = useState(name);
  useLayoutEffect(() => {
    const text = ref.current, host = text?.parentElement;
    if (!text || !host) return;
    const fit = () => setForm(longestThatFits(name, text, host));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host.closest(".card-chrome") ?? document.documentElement);
    ro.observe(host);
    return () => ro.disconnect();
  }, [name, ref]);
  return form;
}

export default function NameForm({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  return <span ref={ref}>{useFittingName(name, ref)}</span>;
}
