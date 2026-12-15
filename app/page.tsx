"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ErrorBox, Loading } from "@/components/ui";
import { roleLabel, setCurrentUser, useApi, useCurrentUser, type DemoUser } from "@/lib/client";

const CAN: Record<string, string> = {
  riya: "Works Enterprise deals, including a shared deal with Jon from Mid-market.",
  arjun: "Enterprise rep. Collaborates on Riya's expansion deal.",
  jon: "Mid-market rep. Sees his team's deals, plus the Kestrel deal he joined.",
  maya: "Sees the whole Enterprise team, its forecast and audit trail. Can reopen closed deals.",
  nina: "Owns the lead queue: imports, scoring weights and automation rules. No deal amounts.",
  sam: "Read-only contacts and companies; deal amounts are hidden. Logs support calls.",
  dana: "Sees everything, including private records, integrations and the full audit log.",
};

export default function Login() {
  const router = useRouter();
  const user = useCurrentUser();
  const { data, error, reload } = useApi<{ items: DemoUser[] }>("/api/users");

  useEffect(() => {
    if (user) router.replace("/home");
  }, [user, router]);

  function pick(u: DemoUser) {
    setCurrentUser(u);
    router.push("/home");
  }

  return (
    <div className="min-h-screen md:grid md:grid-cols-[minmax(320px,38%)_1fr]">
      <section className="bg-navy text-[#c9d3e3] px-8 py-10 md:px-12 md:py-16 flex flex-col">
        <p className="font-serif text-white text-[28px] leading-none">ClientSphere</p>
        <h1 className="font-serif text-white text-[36px] md:text-[44px] leading-[1.08] mt-14 md:mt-24 max-w-[14ch]">
          Every deal, every contact, one ledger.
        </h1>
        <p className="mt-5 max-w-[42ch] leading-relaxed">
          Leads, companies and contacts, a shared pipeline, automations that follow up for you, and a forecast your manager can trust.
        </p>
        <div className="mt-auto pt-12 hidden md:flex gap-8 text-xs figure">
          <span><b className="text-white font-medium">14</b> deals</span>
          <span><b className="text-white font-medium">11</b> contacts</span>
          <span><b className="text-white font-medium">10</b> companies</span>
        </div>
      </section>

      <section className="px-6 py-10 md:px-14 md:py-16 max-w-[760px]">
        <h2 className="text-[24px]">Sign in as a demo user</h2>
        <p className="text-mute mt-1">No password. Each person sees only what their role and team allow.</p>
        <div className="mt-6">
          {error && <ErrorBox message={error} retry={reload} />}
          {!data && !error && <Loading label="Loading users…" />}
          {data && (
            <ul className="panel divide-y divide-line">
              {data.items.map((u) => (
                <li key={u.id}>
                  <button onClick={() => pick(u)} className="w-full text-left px-5 py-4 hover:bg-paper focus-visible:bg-paper flex gap-4 items-start group">
                    <span className="mt-0.5 inline-grid place-items-center w-9 h-9 rounded-full bg-navy text-white text-xs font-semibold shrink-0">
                      {u.name.split(" ").map((w) => w[0]).join("")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-3">
                        <b className="font-medium text-[15px] group-hover:text-sky">{u.name}</b>
                        <span className="text-mute text-[13px]">{roleLabel[u.role]}{u.team_name ? `, ${u.team_name}` : ""}</span>
                      </span>
                      <span className="block text-mute text-[13px] mt-0.5">{CAN[u.id]}</span>
                    </span>
                    <span className="text-sm text-navy self-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">Sign in</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="text-xs text-mute mt-6">
          API reference: <a className="underline underline-offset-2" href="/docs">/docs</a>
        </p>
      </section>
    </div>
  );
}
