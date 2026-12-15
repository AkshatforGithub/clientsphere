import Link from "next/link";
import type { ReactNode } from "react";
import { stageColor } from "@/lib/client";

export function PageHead({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-4 mb-6 border-b border-line">
      <div className="min-w-0">
        <h1 className="text-[28px] md:text-[32px] leading-tight">{title}</h1>
        {sub && <p className="text-mute mt-1">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <p className="text-mute py-10 text-center animate-pulse" role="status">{label}</p>;
}

export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="border border-rose/40 bg-blush text-rose px-4 py-3 flex items-center justify-between gap-4 text-sm">
      <span>{message}</span>
      {retry && <button className="btn-quiet text-rose" onClick={retry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel px-6 py-10 text-center">
      <h3 className="text-lg mb-1">{title}</h3>
      <div className="text-mute text-sm">{children}</div>
    </div>
  );
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: ReactNode }) {
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`px-3 py-2 text-sm border ${kind === "ok" ? "bg-mint border-emerald/30 text-emerald" : "bg-blush border-rose/30 text-rose"}`}>
      {children}
    </p>
  );
}

export function StageDot({ name, className = "" }: { name: string; className?: string }) {
  return <i aria-hidden className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${className}`} style={{ background: stageColor[name] ?? "var(--color-mute)" }} />;
}

export function Section({ title, aside, children, className = "" }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="flex items-baseline justify-between gap-3 mb-2">
        <h2 className="text-[17px]">{title}</h2>
        {aside && <div className="text-sm text-mute">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

const tagTone: Record<string, string> = {
  green: "bg-mint text-emerald",
  red: "bg-blush text-rose",
  amber: "bg-sand text-amber",
  blue: "bg-[#e3ecf6] text-sky",
  grey: "bg-line-soft text-mute",
  navy: "bg-navy text-white",
};

export function Tag({ tone = "grey", children }: { tone?: keyof typeof tagTone; children: ReactNode }) {
  return <span className={`tag ${tagTone[tone]}`}>{children}</span>;
}

export const statusTone: Record<string, keyof typeof tagTone> = {
  new: "blue", working: "amber", qualified: "green", converted: "grey", disqualified: "red",
  succeeded: "green", failed: "red", pending: "amber", running: "blue", skipped: "grey",
  open: "blue", won: "green", lost: "red", logged: "green", created: "green", unmatched: "amber", duplicate: "grey", sent: "green", received: "blue",
};

export function Score({ value }: { value: number }) {
  const tone = value >= 70 ? "text-emerald" : value >= 45 ? "text-amber" : "text-mute";
  return <span className={`figure font-medium ${tone}`}>{value}</span>;
}

export function RecordLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="text-ink hover:text-sky underline-offset-2 hover:underline">{children}</Link>;
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center gap-3 mt-3 text-sm">
      <button className="btn-quiet" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-mute figure">{page} / {pages}</span>
      <button className="btn-quiet" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}

export function Avatar({ name, className = "" }: { name: string; className?: string }) {
  const init = name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <span title={name} className={`inline-grid place-items-center w-6 h-6 rounded-full bg-navy text-white text-[10px] font-semibold ring-2 ring-card ${className}`}>
      {init}
    </span>
  );
}
