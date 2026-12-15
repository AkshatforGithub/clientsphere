"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** Accessible modal on the native <dialog> element: focus trap, Esc to close. */
export default function Modal({ open, title, onClose, children, wide = false }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-label={title}
      className={`m-auto bg-card border border-line p-0 w-[calc(100%-2rem)] ${wide ? "max-w-2xl" : "max-w-md"} backdrop:bg-navy/40`}>
      <div className="flex items-center justify-between px-5 py-3 border-b border-line">
        <h2 className="text-lg">{title}</h2>
        <button className="text-mute hover:text-ink text-sm" onClick={onClose}>Close</button>
      </div>
      <div className="px-5 py-4">{open && children}</div>
    </dialog>
  );
}
