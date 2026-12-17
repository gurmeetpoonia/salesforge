// Placeholders such as [Your Name] must never reach a lead. AI drafts and the fallback template
// sometimes leave them in the signature. fillSenderName() puts the real sender name there, or removes
// the token when the sender name is not known. findPlaceholders() lists tokens that are still unresolved.
const SENDER_TOKEN = /(?:\[|\{\{|\{|<)\s*(?:your[\s_-]*(?:full[\s_-]*)?name|sender(?:'s)?[\s_-]*name|name[\s_-]*of[\s_-]*sender)\s*(?:\]|\}\}|\}|>)/gi;
// [Company], [Link] ... ({{name}}-style merge fields are valid personalization and are not listed here).
const BRACKET_TOKEN = /\[[A-Za-z][A-Za-z _'-]{1,30}\]/g;

const fillSenderName = (text, senderName) => {
  const name = String(senderName || "").trim();
  const value = String(text == null ? "" : text);
  if (name) return value.replace(SENDER_TOKEN, name);
  // Unknown sender: drop the token, and drop the line if nothing else is left on it.
  return value
    .split("\n")
    .map((line) => line.replace(SENDER_TOKEN, "").replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const findPlaceholders = (text) => {
  const value = String(text == null ? "" : text);
  const found = new Set();
  for (const m of value.match(SENDER_TOKEN) || []) found.add(m);
  for (const m of value.match(BRACKET_TOKEN) || []) found.add(m);
  return [...found];
};

// Fills the lead placeholders used in approved drafts ({{first_name}}, {{company_name}}, ...).
const fillLeadPlaceholders = (text, lead = {}) => {
  const fullName = String(lead?.name || "").trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  const first = parts[0] || "there";
  const last = parts.slice(1).join(" ");
  const company = String(lead?.companyName || lead?.company || "your company").trim();
  return String(text || "")
    .replace(/\{\{\s*first_name\s*\}\}/gi, first)
    .replace(/\{\{\s*last_name\s*\}\}/gi, last)
    .replace(/\{\{\s*(full_name|name)\s*\}\}/gi, fullName || first)
    .replace(/\{\{\s*(company_name|company)\s*\}\}/gi, company)
    .replace(/\{\{\s*email\s*\}\}/gi, String(lead?.email || ""));
};

// Drops a closing line that the AI wrote twice in a row ("Best regards," / "Best regards,").
const dedupeClosing = (text) =>
  String(text || "").replace(/^((?:best regards|regards|thanks|thank you|sincerely|warm regards)[,!]?)[ \t]*(\r?\n)(?:[ \t]*\r?\n)*\1[ \t]*$/gim, "$1");

module.exports = { fillSenderName, findPlaceholders, fillLeadPlaceholders, dedupeClosing };
