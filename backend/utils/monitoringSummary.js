function activity(audit = [], actions = []) {
  function entry(source) {
    return ({ id, action, entityType, user, metadata, createdAt }) => {
      const level = String(metadata?.severity ?? metadata?.level ?? "").toUpperCase();
      return { source, id, action, entityType, createdAt, actor: user?.name || "Unattributed",
        level: ["INFO", "WARN", "ERROR"].includes(level) ? level : "Unspecified" };
    };
  }
  return [...audit.map(entry("Audit")), ...actions.map(entry("Activity"))]
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
}

function messages(sent, events) {
  return sent.map(s => {
    const hit = events.find(e => s.messageId && e.messageId === s.messageId &&
      e.orgId === s.orgId && e.recipient === s.recipient && e.createdAt >= s.createdAt);
    return { id: s.id, createdAt: s.createdAt, recipient: s.recipient,
      status: !s.messageId ? "Unlinked" : hit?.type === "REPLIED" ? "Replied" :
        hit?.type === "BOUNCED" ? "Bounced" : "Waiting" };
  });
}

function performanceSummary(counts) {
  if (!counts) return null;
  const [failed, completed] = counts;
  const total = failed + completed;
  return { failed, total, rate: total ? (100 * failed / total).toFixed(1) + "%" : null };
}
module.exports = { activity, messages, performanceSummary };
