// Same rules as backend/utils/mailText.js: turns <br>, <p> ... into plain new lines so a draft
// never shows raw HTML tags and the score is not changed by markup.
const NAMED = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function cleanMailText(value) {
  let text = String(value ?? "").replace(/\r\n?/g, "\n");
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/gi, "");
  text = text.replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/gi, (m, name) =>
    name === "#39" ? "'" : (NAMED[name.toLowerCase()] ?? m),
  );
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
