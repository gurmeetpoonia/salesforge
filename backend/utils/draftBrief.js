// The "What kind of draft do you need?" text from Campaign Studio.
// It is cleaned here and handed to the AI as the highest-priority instruction.
const MAX_BRIEF_LENGTH = 600;

const cleanDraftBrief = (value) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_BRIEF_LENGTH);

const briefInstruction = (brief) =>
  brief
    ? "DRAFT BRIEF (highest priority; the campaign owner described the kind of email they want): " +
      brief +
      "\nFollow the brief's audience, angle, tone and offer. Do not add claims the brief does not support."
    : "";

// Drafts are scored harshly, so the AI is told what the score rewards and punishes.
const PLAIN_TEXT_RULE =
  "Plain text only. Never output HTML or markup such as <br>, <p>, <b> or &nbsp;. Separate paragraphs with a blank line.";
const QUALITY_BAR =
  'Quality bar (drafts are scored harshly): subject 25-50 characters; body 55-110 words; mention the lead\'s company; one concrete benefit tied to the owner\'s value proposition (use a number only if the owner supplied one, never invent one); exactly ONE specific, low-effort ask such as a 15-minute call this week; no filler such as "I hope this finds you well", "wanted to connect" or "reaching out regarding"; no buzzwords (leverage, synergy, cutting-edge, innovative).';

module.exports = { MAX_BRIEF_LENGTH, cleanDraftBrief, briefInstruction, PLAIN_TEXT_RULE, QUALITY_BAR };
