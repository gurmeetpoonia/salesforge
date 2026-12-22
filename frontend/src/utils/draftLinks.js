// Same rules as backend/utils/draftLinks.js (the server checks again). Used to validate the
// Destination URL field and to turn links inside a draft into real, clickable links.
const MAX_URL_LENGTH = 2000;
const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;
const LINK_WORDS = /\b(link|url|website|web\s?site|web\s?page|landing\s?page|register|registration|sign[\s-]?up|download|visit|click|brochure|catalogue|catalog)\b/i;

// Returns { url, error }. Empty is fine (the link is optional).
export function normalizeDestinationUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return { url: "", error: null };
  if (raw.length > MAX_URL_LENGTH) return { url: "", error: `The link must be ${MAX_URL_LENGTH} characters or fewer.` };
  if (/\s/.test(raw)) return { url: "", error: "The link must not contain spaces." };
  if (!/^https?:\/\//i.test(raw)) return { url: "", error: "Enter the full link, starting with http:// or https://" };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { url: "", error: "This is not a valid link." };
  }
  if (parsed.username || parsed.password) return { url: "", error: "Links with a username or password are not allowed." };
  if (!parsed.hostname.includes(".") || PRIVATE_HOST.test(parsed.hostname)) {
    return { url: "", error: "Enter a public website link (not localhost or a private address)." };
  }
  return { url: raw.replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29"), error: null };
}

export const promptNeedsLink = (...texts) => texts.some((t) => LINK_WORDS.test(String(t ?? "")));

// Splits text into plain parts and safe http(s) links: [{ type: "text" | "link", value }].
export function splitTextWithLinks(text) {
  const source = String(text ?? "");
  const parts = [];
  const re = /https?:\/\/[^\s<>"'()]+/gi;
  let last = 0;
  let m;
  while ((m = re.exec(source))) {
    const trailing = (m[0].match(/[.,;:!?\]]+$/) || [""])[0];
    const clean = trailing ? m[0].slice(0, -trailing.length) : m[0];
    let ok = false;
    try {
      const u = new URL(clean);
      ok = (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password;
    } catch {
      ok = false;
    }
    if (m.index > last) parts.push({ type: "text", value: source.slice(last, m.index) });
    parts.push({ type: ok ? "link" : "text", value: clean });
    if (trailing) parts.push({ type: "text", value: trailing });
    last = m.index + m[0].length;
  }
  if (last < source.length) parts.push({ type: "text", value: source.slice(last) });
  return parts;
}
