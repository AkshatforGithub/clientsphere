import { FREE_EMAIL_DOMAINS, emailDomain } from "./normalize.ts";

export type Weights = {
  senior_title: number;
  business_email: number;
  has_phone: number;
  has_company: number;
  consent: number;
  source: Record<string, number>;
};

export const DEFAULT_WEIGHTS: Weights = {
  senior_title: 25,
  business_email: 15,
  has_phone: 10,
  has_company: 10,
  consent: 5,
  source: { referral: 25, event: 15, web: 15, import: 5, manual: 5 },
};

export type ScoreInput = {
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  company_name?: string | null;
  consent_email?: boolean;
  source?: string;
};

export type Factor = { factor: string; points: number; detail: string };

const SENIOR = /\b(chief|ceo|cfo|cto|cio|coo|ciso|cmo|vp|vice president|head|director|founder|owner|partner|president)\b/i;

/** Lead score 0-100 with the reasons behind every point, so reps can see why a lead ranks high. */
export function scoreLead(lead: ScoreInput, w: Weights = DEFAULT_WEIGHTS): { score: number; factors: Factor[] } {
  const factors: Factor[] = [];
  if (lead.title && SENIOR.test(lead.title)) factors.push({ factor: "senior_title", points: w.senior_title, detail: `Title "${lead.title}" is senior` });
  const domain = emailDomain(lead.email?.toLowerCase() ?? null);
  if (domain && !FREE_EMAIL_DOMAINS.has(domain))
    factors.push({ factor: "business_email", points: w.business_email, detail: `Business email domain ${domain}` });
  if (lead.phone) factors.push({ factor: "has_phone", points: w.has_phone, detail: "Phone number on file" });
  if (lead.company_name) factors.push({ factor: "has_company", points: w.has_company, detail: `Works at ${lead.company_name}` });
  if (lead.consent_email) factors.push({ factor: "consent", points: w.consent, detail: "Opted in to email" });
  const src = lead.source ?? "manual";
  const srcPoints = w.source[src] ?? 0;
  if (srcPoints) factors.push({ factor: "source", points: srcPoints, detail: `Came from ${src}` });
  const total = factors.reduce((n, f) => n + f.points, 0);
  return { score: Math.max(0, Math.min(100, total)), factors };
}

export function validateWeights(v: unknown): Weights | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const nums = ["senior_title", "business_email", "has_phone", "has_company", "consent"] as const;
  for (const k of nums) {
    const n = o[k];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 100) return null;
  }
  if (!o.source || typeof o.source !== "object") return null;
  for (const n of Object.values(o.source as Record<string, unknown>)) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 100) return null;
  }
  return o as unknown as Weights;
}
