// Reply intent helpers for the Inbox page.
// Rules only (no AI call), so the list can label hundreds of replies instantly.
// A reply that was analysed by AI keeps the AI intent; the Inbox user can also set a label by hand.

const INTENTS = [
  "INTERESTED",
  "MEETING_REQUEST",
  "FOLLOW_UP",
  "QUESTION",
  "NOT_INTERESTED",
  "OPT_OUT",
  "OUT_OF_OFFICE",
  "OTHER",
];

const has = (text, patterns) => patterns.some((p) => p.test(text));

const OPT_OUT = [
  /\bunsubscribe\b/,
  /\bremove (me|us|my)\b/,
  /\btake (me|us) off\b/,
  /\bstop (emailing|sending|contacting|messaging|mailing)\b/,
  /\bdo not (contact|email)\b/,
  /\bdon'?t (contact|email)\b/,
  /\bopt[- ]?out\b/,
];
const OUT_OF_OFFICE = [
  /out of (the )?office/,
  /auto[- ]?(reply|response|generated)/,
  /automatic reply/,
  /\bon (annual )?(leave|vacation|holiday)\b/,
  /\bwill (be )?(back|return)\b.*\b(on|by)\b/,
];
const NOT_INTERESTED = [
  /\bnot interested\b/,
  /\bno thanks?\b/,
  /\bnot (looking|a fit|relevant|required|needed)\b/,
  /\balready (have|use|using)\b/,
  /\bnot at this time\b/,
];
const MEETING = [
  /\b(schedule|reschedule|book|set up|arrange)\b.*\b(meeting|call|demo|chat|time|slot)\b/,
  /\b(meeting|demo|call|zoom|teams|calendly|google meet)\b/,
  /\bavailable (on|at|tomorrow|next|this)\b/,
  /\bcan we (talk|meet|connect|chat)\b/,
];
const FOLLOW_UP = [
  /\bnext (week|month)\b/,
  /\b(later|not now|after (diwali|the holidays?))\b/,
  /\b(get|reach|come) back to (me|us)\b/,
  /\bfollow[- ]?up\b/,
  /\b(contact|ping|reach out to|email) (me|us) (again|later|in)\b/,
  /\bplease contact me\b/,
];
const INTERESTED = [
  /\binterested\b/,
  /\bsounds (good|great|interesting)\b/,
  /\btell me more\b/,
  /\bmore (details|information|info)\b/,
  /\b(share|send) (me |us )?(the |your )?(pricing|price|details|proposal|brochure|quote|information|info)\b/,
  /\b(pricing|price|quote)\b.*\bplease\b|\bplease\b.*\b(pricing|price|quote)\b/,
  /\b(love|happy|glad) to\b/,
  /\bgreat offer\b/,
  /^\s*yes\b/,
];

// Returns one of INTENTS. Order matters: safety first (opt-out), then clear no, then positive signals.
const classifyReply = (rawText) => {
  const text = String(rawText || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!text) return "OTHER";
  if (has(text, OPT_OUT)) return "OPT_OUT";
  if (has(text, OUT_OF_OFFICE)) return "OUT_OF_OFFICE";
  if (has(text, NOT_INTERESTED)) return "NOT_INTERESTED";
  if (has(text, MEETING)) return "MEETING_REQUEST";
  if (has(text, FOLLOW_UP)) return "FOLLOW_UP";
  if (has(text, INTERESTED)) return "INTERESTED";
  if (text.includes("?") || /\b(how|what|which|can you|could you|do you|question)\b/.test(text)) return "QUESTION";
  return "OTHER";
};

// Final intent shown for a reply conversation.
// 1) label chosen by the user, 2) opt-out wording (always wins, it is a compliance signal),
// 3) intent saved by AI analysis, 4) the rules above.
const effectiveIntent = ({ label, analysis, text }) => {
  if (label && INTENTS.includes(label)) return label;
  const byRule = classifyReply(text);
  if (byRule === "OPT_OUT") return "OPT_OUT";
  const ai = analysis && typeof analysis === "object" ? String(analysis.intent || "").toUpperCase() : "";
  if (ai && INTENTS.includes(ai) && ai !== "OTHER") return ai;
  return byRule;
};

// Short suggested reply used when the AI did not supply one.
const fallbackSuggestedReply = ({ intent, leadName }) => {
  const first = String(leadName || "").trim().split(/\s+/)[0];
  const hi = first ? `Hi ${first},` : "Hello,";
  const bodies = {
    INTERESTED: "Thank you for your interest. I will share the details and pricing shortly. Would a short call this week help to walk you through them?",
    MEETING_REQUEST: "Thank you for getting back to me. I would be happy to set up a call. Please share a couple of time slots that suit you and I will confirm one.",
    FOLLOW_UP: "Thanks for letting me know. I will reach out again at the time you mentioned. Please tell me if a different date works better.",
    QUESTION: "Thank you for your question. I will send you a clear answer shortly. If it helps, we can also cover it on a quick call.",
    NOT_INTERESTED: "Thank you for the reply and for your time. I will not contact you about this again. Please reach out if anything changes.",
    OPT_OUT: "Understood. I have noted your request and you will not receive more emails from us. Thank you for letting me know.",
    OUT_OF_OFFICE: "Thank you. I will follow up again after you are back.",
    OTHER: "Thank you for your reply. Please let me know if there is anything I can help you with.",
  };
  return `${hi}\n\n${bodies[intent] || bodies.OTHER}\n\nBest regards`;
};

module.exports = { INTENTS, classifyReply, effectiveIntent, fallbackSuggestedReply };
