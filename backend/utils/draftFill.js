// Emails sent before the Inbox kept their text have no saved body. For those the Inbox shows the
// campaign draft, with the common placeholders ({{name}}, {first_name}, [Company] ...) filled from
// the lead. Placeholders it does not know are left as they are.
const fillPlaceholders = (text, { name, company, jobTitle } = {}) => {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  const map = {
    name: String(name || "").trim(),
    first_name: first,
    firstname: first,
    company: String(company || "").trim(),
    job_title: String(jobTitle || "").trim(),
  };
  return String(text || "").replace(/(?:\{\{|\{|\[)\s*([a-z_ ]+?)\s*(?:\}\}|\}|\])/gi, (m, key) => {
    const v = map[String(key).toLowerCase().replace(/\s+/g, "_")];
    return v || m;
  });
};

module.exports = { fillPlaceholders };
