"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api, money, roleLabel, setCurrentUser, useCurrentUser, type DemoUser, type Role } from "@/lib/client";

type NavItem = [href: string, label: string];
const NAV: Record<Role, { work: NavItem[]; ops: NavItem[] }> = {
  rep: {
    work: [["/home", "Overview"], ["/deals", "Pipeline"], ["/leads", "Leads"], ["/contacts", "Contacts"], ["/companies", "Companies"]],
    ops: [["/forecast", "Forecast"], ["/automations", "Automations"]],
  },
  manager: {
    work: [["/home", "Overview"], ["/deals", "Pipeline"], ["/leads", "Leads"], ["/contacts", "Contacts"], ["/companies", "Companies"]],
    ops: [["/forecast", "Forecast"], ["/imports", "Imports"], ["/automations", "Automations"], ["/integrations", "Integrations"], ["/audit", "Audit log"]],
  },
  marketing: {
    work: [["/home", "Overview"], ["/leads", "Leads"], ["/contacts", "Contacts"], ["/companies", "Companies"]],
    ops: [["/imports", "Imports"], ["/automations", "Automations"], ["/integrations", "Integrations"]],
  },
  support: {
    work: [["/home", "Overview"], ["/contacts", "Contacts"], ["/companies", "Companies"], ["/deals", "Deals"]],
    ops: [],
  },
  admin: {
    work: [["/home", "Overview"], ["/deals", "Pipeline"], ["/leads", "Leads"], ["/contacts", "Contacts"], ["/companies", "Companies"]],
    ops: [["/forecast", "Forecast"], ["/imports", "Imports"], ["/automations", "Automations"], ["/integrations", "Integrations"], ["/audit", "Audit log"]],
  },
};

type Forecast = {
  pipeline: { open_amount: number; weighted: number; open_count: number };
  win_rate: { rate: number };
  velocity: { per_day: number };
  months: { month: string; best_case: number; weighted: number }[];
};
type LeadStats = { by_status: { status: string; n: number }[]; priority: { score: number }[] };

/** The strip across the top: live sales numbers for sales roles, lead numbers for marketing. */
function Ticker({ user }: { user: DemoUser }) {
  const pathname = usePathname();
  const [items, setItems] = useState<[string, string, string?][] | null>(null);
  useEffect(() => {
    let alive = true;
    if (["rep", "manager", "admin"].includes(user.role)) {
      api<Forecast>("/api/analytics/forecast")
        .then((f) => alive && setItems([
          ["Open pipeline", money(f.pipeline.open_amount)],
          ["Weighted", money(f.pipeline.weighted)],
          ["Win rate", `${Math.round(f.win_rate.rate * 100)}%`],
          ["Velocity", `${money(f.velocity.per_day)}/day`],
          ["Open deals", String(f.pipeline.open_count)],
        ]))
        .catch(() => alive && setItems(null));
    } else if (user.role === "marketing") {
      api<LeadStats>("/api/analytics/leads")
        .then((l) => {
          const n = (s: string) => l.by_status.find((x) => x.status === s)?.n ?? 0;
          if (alive) setItems([["New leads", String(n("new"))], ["Working", String(n("working"))], ["Qualified", String(n("qualified"))], ["Converted", String(n("converted"))], ["Top score", String(l.priority[0]?.score ?? 0)]]);
        })
        .catch(() => alive && setItems(null));
    }
    return () => {
      alive = false;
    };
  }, [user.role, pathname]);
  if (user.role === "support") return null;
  return (
    <div className="bg-navy-2 text-[#c9d3e3] text-xs h-9 flex items-center gap-8 px-4 md:px-8 overflow-x-auto whitespace-nowrap" aria-label="Key numbers">
      {(items ?? [["Loading", "…"]]).map(([k, v]) => (
        <span key={k} className="flex items-baseline gap-2">
          <span>{k}</span>
          <b className="figure font-medium text-white text-[13px]">{v}</b>
        </span>
      ))}
    </div>
  );
}

function NavLinks({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  return (
    <>
      {items.map(([href, label]) => {
        const on = pathname === href || (href !== "/home" && pathname.startsWith(href));
        return (
          <Link key={href} href={href} onClick={onNavigate} aria-current={on ? "page" : undefined}
            className={`block px-3 py-2 rounded-[4px] text-[14px] ${on ? "bg-navy-2 text-white shadow-[inset_3px_0_0_var(--color-amber)]" : "text-[#c9d3e3] hover:text-white hover:bg-navy-2/60"}`}>
            {label}
          </Link>
        );
      })}
    </>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const user = useCurrentUser();
  const pathname = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const isPublic = pathname === "/" || pathname === "/docs";

  useEffect(() => {
    if (user === null && !isPublic) router.replace("/");
  }, [user, isPublic, router]);

  // there is no background worker: process due automation runs when people use the app
  useEffect(() => {
    if (user) api("/api/automations/run-due", { method: "POST" }).catch(() => null);
  }, [user, pathname]);

  if (pathname === "/" || (pathname === "/docs" && !user)) return <>{children}</>;
  if (!user) return <div className="min-h-screen bg-paper" />;

  const nav = NAV[user.role];
  const signOut = () => {
    setCurrentUser(null);
    router.replace("/");
  };

  const sidebar = (onNavigate?: () => void) => (
    <>
      <nav aria-label="Main" className="space-y-0.5">
        <p className="px-3 mb-1 text-[12px] text-[#7d8ca5]">Work</p>
        <NavLinks items={nav.work} pathname={pathname} onNavigate={onNavigate} />
        {nav.ops.length > 0 && (
          <>
            <p className="px-3 mt-5 mb-1 text-[12px] text-[#7d8ca5]">Operations</p>
            <NavLinks items={nav.ops} pathname={pathname} onNavigate={onNavigate} />
          </>
        )}
        <p className="px-3 mt-5 mb-1 text-[12px] text-[#7d8ca5]">Reference</p>
        <NavLinks items={[["/docs", "API docs"]]} pathname={pathname} onNavigate={onNavigate} />
      </nav>
      <div className="mt-8 pt-4 border-t border-navy-2 px-3 text-xs text-[#9aa8bf]">
        <b className="block text-white text-sm font-medium">{user.name}</b>
        {roleLabel[user.role]}{user.team_name ? `, ${user.team_name}` : ""}
        <button onClick={signOut} className="block mt-3 text-[#c9d3e3] hover:text-white underline underline-offset-4">Switch user</button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[224px_1fr] md:bg-[linear-gradient(to_right,var(--color-navy)_224px,transparent_224px)]">
      <aside className="hidden md:block bg-navy px-3 py-6 sticky top-0 h-screen overflow-y-auto">
        <Link href="/home" className="block px-3 mb-7 font-serif text-[21px] text-white leading-none">ClientSphere</Link>
        {sidebar()}
      </aside>
      <div className="min-w-0">
        <div className="md:hidden bg-navy text-white flex items-center justify-between px-4 h-12">
          <Link href="/home" className="font-serif text-lg">ClientSphere</Link>
          <button className="text-sm border border-white/30 rounded-[4px] px-3 h-8" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {menu ? "Close" : "Menu"}
          </button>
        </div>
        {menu && <div className="md:hidden bg-navy px-3 pb-5">{sidebar(() => setMenu(false))}</div>}
        <Ticker user={user} />
        <main id="main">{children}</main>
      </div>
    </div>
  );
}
