"use client";
import { useState } from "react";
import { ErrorBox, Loading, Notice, PageHead, Section, Tag } from "@/components/ui";
import { post, relTime, useApi, useCurrentUser } from "@/lib/client";

type Status = {
  providers: { provider: string; events_24h: number; needs_attention: number; last_event_at: string | null; mode: string; status: string; endpoint: string }[];
  email_outage: boolean;
  events: { id: number; provider: string; external_id: string; status: string; detail: Record<string, unknown>; created_at: string }[];
  outbox: { id: number; channel: string; to_address: string; subject: string; starts_at: string | null; created_at: string }[];
};
const NAME: Record<string, string> = { telephony: "Phone system", lead_capture: "Website form", email: "Email", calendar: "Calendar" };

export default function Integrations() {
  const me = useCurrentUser();
  const { data, error, reload } = useApi<Status>("/api/integrations");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: (r: unknown) => string) => {
    try {
      const r = await fn();
      setNotice({ kind: "ok", text: ok(r) });
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
    reload();
  };
  const call = (callId = `demo-${crypto.randomUUID().slice(0, 8)}`) => post<{ status: string; duplicate: boolean; activity_id?: number }>("/api/integrations/telephony", {
    call_id: callId, direction: "inbound", from: "+1 555 010 0103", to: "+1 555 000 0000", status: "completed", duration_s: 340, agent_email: "riya@clientsphere.test",
  });
  const form = () => post<{ status: string }>("/api/public/leads", {
    first_name: "Demo", last_name: "Visitor", email: `visitor.${Date.now()}@example.org`, company: "Example Org", title: "Head of Operations", consent: true,
  });

  return (
    <div className="page">
      <PageHead title="Integrations" sub="Connected services run against sandbox providers. Repeated deliveries from a provider are recognised and ignored." />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}
      {error ? <ErrorBox message={error} retry={reload} /> : !data ? <Loading /> : (
        <div className="space-y-10">
          <ul className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {data.providers.map((p) => {
              const down = p.provider === "email" && data.email_outage;
              return (
                <li key={p.provider} className="panel px-5 py-4">
                  <div className="flex justify-between items-start gap-2"><h2 className="text-[17px]">{NAME[p.provider] ?? p.provider}</h2><Tag tone={down ? "red" : "green"}>{down ? "outage" : p.status}</Tag></div>
                  <p className="text-xs text-mute figure mt-1">{p.endpoint}</p>
                  <p className="text-sm mt-3"><span className="figure">{p.events_24h}</span> events today{p.needs_attention ? <>, <span className="text-rose">{p.needs_attention} need attention</span></> : ""}</p>
                  <p className="text-xs text-mute">{p.last_event_at ? `Last ${relTime(p.last_event_at)}` : "No events yet"}</p>
                </li>
              );
            })}
          </ul>

          <Section title="Try it">
            <div className="flex flex-wrap gap-2">
              <button className="btn-ghost" onClick={() => run(() => call(), (r) => `Call received: ${(r as { status: string }).status}. It is on Elena Ruiz's timeline and the Kestrel deal.`)}>Simulate an inbound call</button>
              <button className="btn-ghost" onClick={() => run(async () => { const id = `demo-${crypto.randomUUID().slice(0, 8)}`; await call(id); return call(id); }, (r) => (r as { duplicate: boolean }).duplicate ? "Sent the same call twice. The second delivery was recognised as a repeat and logged nothing new." : "Unexpected: the repeat was not recognised.")}>Send a duplicate call</button>
              <button className="btn-ghost" onClick={() => run(form, () => "Website form received. A new web lead was created and the welcome automation ran.")}>Submit the website form</button>
              {me?.role === "admin" && (
                <button className={data.email_outage ? "btn" : "btn-danger"} onClick={() => run(() => post("/api/integrations/outage", { email_outage: !data.email_outage }), () => data.email_outage ? "Email provider restored." : "Email provider is now failing. Sends return an error and automations retry.")}>
                  {data.email_outage ? "End email outage" : "Simulate email outage"}
                </button>
              )}
            </div>
          </Section>

          <div className="grid lg:grid-cols-2 gap-10">
            <Section title="Sent email and invites">
              {!data.outbox.length ? <p className="text-sm text-mute">Nothing sent yet.</p> : (
                <ul className="panel divide-y divide-line text-sm">{data.outbox.map((o) => (
                  <li key={o.id} className="px-4 py-2.5"><Tag tone={o.channel === "email" ? "blue" : "navy"}>{o.channel}</Tag> <span className="ml-1">{o.subject}</span>
                    <div className="text-xs text-mute">to {o.to_address}{o.starts_at ? `, starts ${relTime(o.starts_at)}` : ""}, {relTime(o.created_at)}</div></li>
                ))}</ul>
              )}
            </Section>
            <Section title="Incoming events">
              {!data.events.length ? <p className="text-sm text-mute">No events yet. Try a call above.</p> : (
                <ul className="panel divide-y divide-line text-sm">{data.events.map((e) => (
                  <li key={e.id} className="px-4 py-2.5"><span className="font-medium">{NAME[e.provider] ?? e.provider}</span> <span className="figure text-xs text-mute">{e.external_id}</span>
                    <div className="text-xs"><Tag tone={e.status === "unmatched" ? "amber" : "green"}>{e.status}</Tag> <span className="text-mute">{relTime(e.created_at)}</span></div></li>
                ))}</ul>
              )}
            </Section>
          </div>
        </div>
      )}
    </div>
  );
}
