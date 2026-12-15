// Pure normalization helpers shared by the API, the import pipeline and the setup script.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function cleanText(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v == null ? "" : String(v).trim();
}

export function emailKey(v: unknown): string | null {
  const s = cleanText(v).toLowerCase();
  return s && EMAIL_RE.test(s) ? s : null;
}

/** Phone numbers as +<digits>. 10-digit numbers are treated as North American. */
export function phoneKey(v: unknown): string | null {
  const s = cleanText(v);
  if (!s) return null;
  let digits = s.replace(/\D/g, "");
  if (!s.startsWith("+") && digits.length === 10) digits = `1${digits}`;
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function titleCase(v: unknown): string {
  return cleanText(v)
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** Company names compared without case, punctuation or legal suffixes. */
export function companyKey(v: unknown): string | null {
  const s = cleanText(v)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(inc|ltd|llc|co|corp|corporation|gmbh|plc|limited|company)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || null;
}

export function domainKey(v: unknown): string | null {
  const s = cleanText(v).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return s && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}

export const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "aol.com", "proton.me", "protonmail.com", "live.com",
]);

export function emailDomain(email: string | null): string | null {
  if (!email) return null;
  return email.split("@")[1] ?? null;
}
