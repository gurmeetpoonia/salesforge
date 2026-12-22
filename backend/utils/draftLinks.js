// Links inside AI campaign drafts. Rules:
//  - the only link an email may contain is the one the campaign owner typed (never an invented one);
//  - that link must be a plain, safe http(s) URL;
//  - it is written into the email exactly as typed, so the recipient lands on the intended page.
const MAX_URL_LENGTH = 2000;
const URL_RE = /https?:\/\/[^\s<>"'()]+/gi;
const TRAILING = /[.,;:!?\]]+$/;

const PRIVATE_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;

// Returns { url, error }. An empty value is allowed (the link is optional).
const normalizeDestinationUrl = (value) => {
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
  // Characters that would break the email HTML or end the link early are written in their encoded form.
  const url = raw.replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29");
  return { url, error: null };
};

const extractUrls = (text) => {
  const found = new Set();
  for (const m of String(text ?? "").matchAll(URL_RE)) found.add(m[0].replace(TRAILING, ""));
  return [...found];
};

// True when the owner's own words ask for a link ("add the registration link", "send them to our website").
const LINK_WORDS = /\b(link|url|website|web\s?site|web\s?page|landing\s?page|register|registration|sign[\s-]?up|download|visit|click|brochure|catalogue|catalog)\b/i;
const promptNeedsLink = (...texts) => texts.some((t) => LINK_WORDS.test(String(t ?? "")));

// Removes every URL that is not in allowedUrls, and makes sure each URL in `required`
// (default: all allowed URLs) is present.
const sanitizeDraftLinks = (body, allowedUrls = [], { required = allowedUrls } = {}) => {
  const allowed = new Set(allowedUrls);
  let out = String(body ?? "").replace(URL_RE, (m) => {
    const clean = m.replace(TRAILING, "");
    return allowed.has(clean) ? m : "";
  });
  out = out
    .replace(/(\S) {2,}/g, "$1 ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^[ \t]*(more details|details|link|visit|learn more|read more|register here|sign up here)\s*[:\-–]?\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  for (const url of new Set(required)) {
    if (out.includes(url)) continue;
    const paragraphs = out.split(/\n\s*\n/);
    const line = `More details: ${url}`;
    if (paragraphs.length >= 3) paragraphs.splice(paragraphs.length - 1, 0, line); // before the closing / signature
    else paragraphs.push(line);
    out = paragraphs.join("\n\n");
  }
  return out;
};

// For HTML that has already been escaped: turns bare http(s) URLs into clickable links.
// (When click tracking is on, trackLinks() does this instead.)
const linkifyEscapedHtml = (html) =>
  String(html ?? "").replace(/(^|[\s>(])(https?:\/\/[^\s<"')]+)/gi, (m, pre, url) => {
    const trailing = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = trailing ? url.slice(0, -trailing.length) : url;
    return `${pre}<a href="${clean}">${clean}</a>${trailing}`;
  });

module.exports = { normalizeDestinationUrl, extractUrls, promptNeedsLink, sanitizeDraftLinks, linkifyEscapedHtml, MAX_URL_LENGTH };
