"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import Modal from "@/components/Modal";
import Assistant from "@/components/deals/Assistant";
import Timeline, { LogActivity } from "@/components/Timeline";
import { Avatar, ErrorBox, Loading, Notice, PageHead, Section, StageDot, Tag } from "@/components/ui";
import { money, newKey, post, relTime, shortDate, useApi, useCurrentUser } from "@/lib/client";
import type { Activity, Deal, Stage } from "@/lib/types";

type Detail = Deal & {
  can_edit: boolean;
  stages: Stage[];
  history: { id: number; from_stage: string | null; to_stage: string; changed_at: string; changed_by: string | null }[];
  activities: Activity[];
  company_contacts: { id: number; first_name: string; last_name: string; title: string | null; role: string }[];
};
type User = { id: string; name: string; role: string; team_name: string | null };

export default function DealPage() {
  const { id } = useParams<{ id: string }>();
  const me = useCurrentUser();
  const { data: d, error, reload } = useApi<Detail>(`/api/opportunities/${id}`);
  const users = useApi<{ items: User[] }>("/api/users");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [lost, setLost] = useState<Stage | null>(null);
  const [mail, setMail] = useState<"email" | "meeting" | null>(null);

  if (error) return <div className="page"><ErrorBox message={error} retry={reload} /></div>;
  if (!d) return <div className="page"><Loading /></div>;

  const say = (kind: "ok" | "error", text: string) => setNotice({ kind, text });

  async function move(s: Stage, lost_reason?: string) {
    if (s.kind === "lost" && !lost_reason) return setLost(s);
    try {
      await post(`/api/opportunities/${d!.id}/stage`, { stage_id: s.id, version: d!.version, lost_reason });
      say("ok", `Moved to ${s.name}.`);
    } catch (e) {
      say("error", (e as Error).message);
    }
    reload();
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await post(`/api/opportunities/${d!.id}`, {
        version: d!.version,
        name: f.get("name"),
        amount: Number(f.get("amount") || 0),
        close_date: f.get("close_date") || null,
        primary_contact_id: f.get("contact") ? Number(f.get("contact")) : null,
        visibility: f.get("visibility"),
        ...(f.get("owner") && f.get("owner") !== d!.owner_id ? { owner_id: f.get("owner") } : {}),
      }, "PATCH");
      setEditing(false);
      say("ok", "Deal saved.");
    } catch (err) {
      say("error", (err as Error).message);
    }
    reload();
  }

  async function member(userId: string, remove = false) {
    try {
      if (remove) await post(`/api/opportunities/${d!.id}/members?user_id=${userId}`, undefined, "DELETE");
      else await post(`/api/opportunities/${d!.id}/members`, { user_id: userId });
    } catch (e) {
      say("error", (e as Error).message);
    }
    reload();
  }

  async function send(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      if (mail === "email") {
        await post("/api/integrations/email", { contact_id: Number(f.get("contact")), opportunity_id: d!.id, subject: f.get("subject"), body: f.get("body"), idempotency_key: String(f.get("key")) });
        say("ok", "Email sent and logged.");
      } else {
        await post("/api/integrations/calendar", { contact_id: Number(f.get("contact")), opportunity_id: d!.id, title: f.get("subject"), starts_at: new Date(String(f.get("starts_at"))).toISOString(), duration_min: Number(f.get("duration")), idempotency_key: String(f.get("key")) });
        say("ok", "Invite sent and the meeting is on the timeline.");
      }
      setMail(null);
      reload();
    } catch (err) {
      say("error", (err as Error).message);
    }
  }

  const open = d.stage_kind === "open";
  const isManager = me?.role === "manager" || me?.role === "admin";
  const memberIds = new Set(d.members.map((m) => m.id));
  const addable = (users.data?.items ?? []).filter((u) => ["rep", "manager"].includes(u.role) && !memberIds.has(u.id));

  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className="text-sm text-mute mb-3"><Link href="/deals" className="hover:underline">Pipeline</Link> / {d.name}</nav>
      <PageHead
        title={d.name}
        sub={<>
          <Link className="hover:underline" href={`/companies/${d.company_id}`}>{d.company_name}</Link>
          {d.primary_contact_id && <>, main contact <Link className="hover:underline" href={`/contacts/${d.primary_contact_id}`}>{d.primary_contact_name}</Link></>}
        </>}
        actions={d.can_edit ? <>
          <button className="btn-ghost" onClick={() => setMail("meeting")}>Schedule meeting</button>
          <button className="btn-ghost" onClick={() => setMail("email")}>Send email</button>
          <button className="btn" onClick={() => setEditing(true)}>Edit deal</button>
        </> : undefined}
      />
      {notice && <div className="mb-4"><Notice kind={notice.kind}>{notice.text}</Notice></div>}

      <div role="group" aria-label="Stage" className="flex flex-wrap gap-1 mb-6">
        {d.stages.map((s) => {
          const current = s.id === d.stage_id;
          const allowed = d.can_edit && !current && (open || (isManager && s.kind === "open"));
          return (
            <button key={s.id} disabled={!allowed} onClick={() => move(s)} aria-current={current ? "step" : undefined}
              className={`inline-flex items-center gap-2 px-3 h-9 text-sm border ${current ? "bg-navy text-white border-navy" : "border-line bg-card enabled:hover:border-navy disabled:text-mute disabled:cursor-default"}`}>
              <StageDot name={s.name} />{s.name}{s.kind === "open" && <span className="figure text-xs opacity-70">{s.probability}%</span>}
            </button>
          );
        })}
      </div>
      {!open && <p className="text-sm text-mute -mt-3 mb-6">{d.stage_kind === "won" ? "Won" : "Lost"} {shortDate(d.closed_at)}{d.lost_reason ? `: ${d.lost_reason}` : ""}. {isManager ? "You can reopen it to an open stage." : "Only a manager can reopen it."}</p>}

      <div className="grid lg:grid-cols-[1fr_380px] gap-8">
        <div className="space-y-8 min-w-0">
          <dl className="panel grid grid-cols-2 sm:grid-cols-4 divide-x divide-line">
            {[
              ["Amount", d.amount_hidden ? "hidden" : money(d.amount)],
              ["Weighted", d.amount_hidden ? "hidden" : money(((d.amount ?? 0) * d.probability) / 100)],
              ["Expected close", d.close_date ? shortDate(d.close_date) : "not set"],
              ["In stage since", relTime(d.stage_changed_at)],
            ].map(([k, v]) => (
              <div key={k} className="px-4 py-3"><dt className="text-xs text-mute">{k}</dt><dd className="figure text-[18px] mt-0.5">{v}</dd></div>
            ))}
          </dl>

          <Section title="Timeline">
            {d.can_edit && <LogActivity links={{ opportunity_id: d.id }} kinds={["call", "email", "meeting", "note", "task"]} onSaved={reload} />}
            <Timeline items={d.activities} onChange={reload} canTick={d.can_edit} />
          </Section>

          <Section title="Stage history">
            <ol className="text-sm space-y-1">
              {d.history.map((h) => (
                <li key={h.id} className="flex gap-3"><span className="figure text-xs text-mute w-16 shrink-0 pt-0.5">{shortDate(h.changed_at)}</span>
                  <span>{h.from_stage ? `${h.from_stage} to ${h.to_stage}` : `Created in ${h.to_stage}`}{h.changed_by ? `, by ${h.changed_by}` : ""}</span></li>
              ))}
            </ol>
          </Section>
        </div>

        <div className="space-y-6">
          {me?.role !== "support" && <Assistant dealId={d.id} canAct={d.can_edit} onTaskCreated={reload} />}

          <Section title="Deal team" aside={d.visibility === "private" ? <Tag tone="navy">private</Tag> : <span>visible to {d.visibility === "org" ? "all of sales" : "the team"}</span>}>
            <ul className="panel divide-y divide-line">
              {d.members.map((m) => (
                <li key={m.id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
                  <Avatar name={m.name} /><span className="flex-1">{m.name}</span><span className="text-xs text-mute">{m.role}</span>
                  {d.can_edit && m.role !== "owner" && <button className="btn-quiet text-xs text-rose" onClick={() => member(m.id, true)} aria-label={`Remove ${m.name}`}>Remove</button>}
                </li>
              ))}
            </ul>
            {d.can_edit && addable.length > 0 && (
              <form className="flex gap-2 mt-2" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("u")); if (v) member(v); }}>
                <select name="u" className="input" aria-label="Add a collaborator">
                  {addable.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.team_name})</option>)}
                </select>
                <button className="btn-ghost">Add</button>
              </form>
            )}
          </Section>

          <Section title={`People at ${d.company_name}`}>
            <ul className="panel divide-y divide-line text-sm">
              {d.company_contacts.map((c) => (
                <li key={c.id} className="px-4 py-2.5">
                  <Link href={`/contacts/${c.id}`} className="hover:underline">{c.first_name} {c.last_name}</Link>
                  {c.id === d.primary_contact_id && <span className="ml-2"><Tag tone="green">main contact</Tag></span>}
                  <div className="text-xs text-mute">{[c.title, c.role].filter(Boolean).join(", ")}</div>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>

      <Modal open={editing} title="Edit deal" onClose={() => setEditing(false)}>
        <form onSubmit={save} className="grid gap-3">
          <label className="field">Name<input name="name" className="input" defaultValue={d.name} required /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="field">Amount<input name="amount" type="number" min={0} className="input figure" defaultValue={d.amount ?? 0} /></label>
            <label className="field">Expected close<input name="close_date" type="date" className="input" defaultValue={d.close_date ?? ""} /></label>
          </div>
          <label className="field">Main contact
            <select name="contact" className="input" defaultValue={d.primary_contact_id ?? ""}>
              <option value="">None</option>
              {d.company_contacts.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
            </select>
          </label>
          <label className="field">Who can see it
            <select name="visibility" className="input" defaultValue={d.visibility}>
              <option value="team">The owner's team</option><option value="private">Only the deal team</option><option value="org">Everyone in sales</option>
            </select>
          </label>
          {isManager && (
            <label className="field">Owner
              <select name="owner" className="input" defaultValue={d.owner_id}>
                {(users.data?.items ?? []).filter((u) => ["rep", "manager"].includes(u.role)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          )}
          <p className="text-xs text-mute">If someone else saves this deal first, you'll be asked to reload instead of overwriting their change.</p>
          <div className="flex justify-end"><button className="btn">Save deal</button></div>
        </form>
      </Modal>

      <Modal open={!!lost} title="Mark deal as lost" onClose={() => setLost(null)}>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); const r = String(new FormData(e.currentTarget).get("reason")).trim(); if (lost && r) move(lost, r); setLost(null); }}>
          <label className="field">Reason<input name="reason" className="input" required maxLength={300} autoFocus placeholder="e.g. Budget cut" /></label>
          <div className="flex justify-end"><button className="btn">Mark as lost</button></div>
        </form>
      </Modal>

      <Modal open={!!mail} title={mail === "email" ? "Send email" : "Schedule meeting"} onClose={() => setMail(null)}>
        <form onSubmit={send} className="grid gap-3">
          <input type="hidden" name="key" value={newKey()} />
          <label className="field">To
            <select name="contact" className="input" defaultValue={d.primary_contact_id ?? ""} required>
              {d.company_contacts.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>)}
            </select>
          </label>
          <label className="field">{mail === "email" ? "Subject" : "Title"}<input name="subject" className="input" required maxLength={200} /></label>
          {mail === "email" ? (
            <label className="field">Message<textarea name="body" rows={5} className="textarea" maxLength={5000} /></label>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <label className="field">Starts<input name="starts_at" type="datetime-local" className="input" required /></label>
              <label className="field">Length<select name="duration" className="input" defaultValue="30"><option value="15">15 min</option><option value="30">30 min</option><option value="60">1 hour</option></select></label>
            </div>
          )}
          <p className="text-xs text-mute">Sent through the sandbox {mail === "email" ? "mail" : "calendar"} provider. {mail === "email" ? "Only contacts who opted in to email can be emailed." : ""}</p>
          <div className="flex justify-end"><button className="btn">{mail === "email" ? "Send email" : "Send invite"}</button></div>
        </form>
      </Modal>
    </div>
  );
}
