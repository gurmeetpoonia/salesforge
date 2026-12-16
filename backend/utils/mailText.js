// AI drafts sometimes contain HTML line breaks (<br>, <p>...</p>). Campaign emails are escaped and
// their new lines are turned into <br> when they are sent, so a literal "<br>" would be shown to the
// lead as text. This turns that markup into plain new lines.
const NAMED = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const cleanMailText = (value) => {
  let text = String(value ?? "").replace(/\r\n?/g, "\n");
  text = text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/gi, "");
  text = text.replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/gi, (m, name) =>
    name === "#39" ? "'" : NAMED[name.toLowerCase()] ?? m
  );
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

module.exports = { cleanMailText };
