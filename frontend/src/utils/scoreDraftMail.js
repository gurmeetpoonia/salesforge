import { cleanMailText } from "./mailText.js";

/*
  Brutal draft scorer.

  Starts from 0 and has to EARN points (max 100):
    Subject 15 · Opening 8 · Length 12 · Value 22 · Personalization 13 · CTA 14 · Readability 16
  Then it subtracts for filler, buzzwords, spam, shouting, links and brief mismatch,
  and applies HARD CAPS so a draft with a serious flaw can never look good.

  Markup (<br>, <p> ...) is removed first, so it never changes the score.
  Fine, continuous terms (word count, sentence length, you/we ratio) make equal scores rare;
  `precise` (one decimal) and `tieBreaker` settle the few that remain.
*/

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
// 1 at `ideal`, falling to 0 at `width` away from it.
const closeness = (v, ideal, width) => clamp(1 - Math.abs(v - ideal) / width, 0, 1);
// 1 between lo and hi, falling to 0 at minV (below) and maxV (above).
const plateau = (v, lo, hi, minV, maxV) =>
  v < lo ? clamp((v - minV) / (lo - minV), 0, 1) : v > hi ? clamp((maxV - v) / (maxV - hi), 0, 1) : 1;

const GENERIC_PHRASES = [
  /reaching out (regarding|to see|to connect)/i,
  /relevant information/i,
  /useful to your team/i,
  /hope this (email |message |note |)finds you well/i,
  /touching base/i,
  /just checking in/i,
  /wanted to connect/i,
  /i was reviewing your (company )?profile/i,
  /i came across your (company|profile|website)/i,
  /\b(explored|exploring) ways to\b/i,
  /let me know if you('| a)re interested/i,
  /pick your brain/i,
  /circle back/i,
  /a possible next step/i,
];
const BUZZWORDS =
  /\b(synergy|leverage|cutting[- ]edge|revolutionary|game[- ]chang(er|ing)|best[- ]in[- ]class|world[- ]class|innovative|next[- ]gen(eration)?|state[- ]of[- ]the[- ]art|seamless(ly)?|robust|holistic|turnkey|disruptive|unlock)\b/gi;
const SPAM_WORDS =
  /\b(free|guarantee|guaranteed|urgent|act now|winner|buy now|click here|risk[- ]free|limited time|no obligation|100% free)\b/gi;
const FILLER_WORDS = /\b(very|really|just|actually|basically|simply|literally|honestly)\b/gi;
const BENEFIT_WORDS =
  /\b(save|saves|saving|reduce|reduces|cut|cuts|increase|boost|automate|automates|streamline|revenue|pipeline|meetings|leads|roi|hours|faster|improve|improves|grow|growth|conversion|response rate|reply rate|cost|costs|time)\b/i;
const CONCRETE_PROOF =
  /(\b\d+(\.\d+)?\s?(%|x\b|×)|[$₹€£]\s?\d|\b\d+\s?(hours?|hrs?|days?|weeks?|months?|minutes?|mins?|leads?|meetings?|replies|calls?|clients?|teams?|companies)\b)/i;
const GENERIC_SUBJECT = /^(quick question|hello|hi|hey|follow[- ]?up|checking in|introduction|intro|partnership|opportunity|update|collaboration|re:)\W*$/i;
const SPECIFIC_ASK =
  /(\b(10|15|20|30)[- ]?(min|minute)s?\b|this week|next week|tomorrow|today|monday|tuesday|wednesday|thursday|friday|short (call|chat|demo)|quick (call|chat|demo)|brief (call|chat|conversation)|\b\d{1,2}(:\d{2})?\s?(am|pm)\b)/i;
const ASK_SENTENCE =
  /(\?|\b(would you|are you|can we|could we|do you|shall we|open to|worth a|happy to (share|send|show)|let me know|reply|schedule|book|grab)\b)/i;
const PASSIVE_ASK = /\b(let me know|if you('| a)re interested|feel free|whenever you)\b/i;
const SELFY_OPENER = /^(i('| a)m|i am|my name is|we are|we're|i hope|i wanted|i came across|i was (reviewing|looking|checking)|just wanted)/i;
const BAD_GREETING_NAMES = /^(there|team|sir|madam|all|everyone|friend|sir\/madam)\b/i;
const CLOSING = /\b(best regards|kind regards|warm regards|regards|thanks|thank you|sincerely|cheers|best|talk soon|looking forward)\b/i;

const words = (s) => s.split(/\s+/).filter(Boolean);
const count = (s, rx) => (s.match(rx) || []).length;
const stems = (s) =>
  [...new Set(String(s || "").toLowerCase().match(/[a-z0-9]{5,}/g) || [])].filter(
    (w) => !["about", "email", "would", "their", "which", "there", "these", "those", "write", "draft", "campaign"].includes(w),
  );

export function scoreDraftMail(subject = "", body = "", options = {}) {
  // Markup like <br> must not count as words or change the score.
  const cleanSubject = cleanMailText(subject);
  const cleanBody = cleanMailText(body);
  const rawHadTags = /<\/?[a-z][a-z0-9]*(\s[^<>]*)?\/?>/i.test(`${subject} ${body}`);
  const valueProp = String(options?.valueProposition ?? "").trim();
  const brief = [options?.brief, options?.keywords].filter(Boolean).join(" ");

  if (!cleanSubject && !cleanBody) {
    return {
      score: 0,
      precise: 0,
      label: "Empty",
      verdict: "Nothing here.",
      mainReason: "Empty draft",
      reasons: ["Subject and body are empty"],
      fixes: ["Write a subject and a body"],
      breakdown: [],
      hasInternalWarning: false,
      hadHtmlTags: false,
      tieBreaker: 0,
    };
  }

  const combined = `${cleanSubject} ${cleanBody}`;
  const wordList = words(cleanBody);
  const W = wordList.length;
  const issues = []; // { text, cost }
  const wins = [];
  const breakdown = [];
  const caps = []; // { max, why }
  const add = (key, label, points, max, note) => {
    breakdown.push({ key, label, points: Math.round(points * 10) / 10, max, note: note || "" });
    return points;
  };
  const issue = (text, cost) => issues.push({ text, cost });

  // ---------- Subject (15) ----------
  let subjectPts = 0;
  let subjectNote = "";
  if (!cleanSubject) {
    issue("Missing subject", 15);
    caps.push({ max: 50, why: "no subject" });
    subjectNote = "No subject line";
  } else {
    const L = cleanSubject.length;
    subjectPts += 9 * plateau(L, 25, 50, 8, 80);
    const specific = /\{\{\s*[a-z_]+\s*\}\}|\d/i.test(cleanSubject);
    if (specific) {
      subjectPts += 3;
      wins.push("Specific subject");
    }
    if (GENERIC_SUBJECT.test(cleanSubject)) {
      issue("Subject is generic", 3);
      subjectNote = "Generic subject";
    } else {
      subjectPts += 3;
    }
    if (L < 15) issue("Subject too short", 4);
    else if (L > 65) issue("Subject too long", 4);
    else if (L >= 25 && L <= 50) wins.push("Good subject length");
    if (cleanSubject.length > 6 && cleanSubject === cleanSubject.toUpperCase() && /[A-Z]/.test(cleanSubject)) {
      subjectPts -= 4;
      issue("Subject is all capitals", 4);
    }
    subjectPts = clamp(subjectPts, 0, 15);
  }
  add("subject", "Subject", subjectPts, 15, subjectNote);

  // ---------- Opening (8) ----------
  let openingPts = 0;
  const firstLine = cleanBody.split("\n")[0] || "";
  const greeting = firstLine.match(/^(hi|hello|hey|dear|good (morning|afternoon|evening))\b[\s,]*(.*)$/i);
  const namedGreeting =
    /\{\{\s*(first_?name|name|firstName)\s*\}\}/i.test(firstLine) ||
    (greeting && /^[A-Z][a-z]{1,}/.test(greeting[3] || "") && !BAD_GREETING_NAMES.test(greeting[3] || ""));
  if (namedGreeting) openingPts += 5;
  else if (greeting) {
    openingPts += 2;
    issue("Generic greeting (use the lead's name)", 3);
  } else if (W > 0) issue("No greeting", 4);
  const afterGreeting = cleanBody.split("\n").slice(greeting ? 1 : 0).join(" ").trim();
  const firstSentence = (afterGreeting.split(/(?<=[.!?])\s+/)[0] || "").trim();
  if (firstSentence && !SELFY_OPENER.test(firstSentence)) openingPts += 3;
  else if (firstSentence) issue("Opens about you instead of the lead", 3);
  add("opening", "Opening", openingPts, 8);

  // ---------- Length (12) ----------
  let lengthPts = 12 * plateau(W, 55, 110, 20, 180) + 0 * closeness(W, 80, 80);
  lengthPts = clamp(lengthPts, 0, 12);
  // tiny continuous term, in the tie-breaker only
  if (W >= 55 && W <= 110) wins.push("Ideal email length");
  else if (W < 55) issue(W < 25 ? "Body too short" : "Body is thin", W < 25 ? 10 : 4);
  else issue(W > 200 ? "Body too long" : "Body is lengthy", W > 200 ? 10 : 5);
  if (W < 25 || W > 200) caps.push({ max: 65, why: "length" });
  else if (W < 40) caps.push({ max: 80, why: "thin body" });
  add("length", `Length (${W} words)`, lengthPts, 12);

  // ---------- Value proposition (22) ----------
  const hasBenefit = BENEFIT_WORDS.test(cleanBody);
  const hasProof = CONCRETE_PROOF.test(cleanBody);
  let valuePts = 0;
  if (hasBenefit) {
    valuePts += 8;
    if (hasProof) {
      valuePts += 8;
      wins.push("Concrete proof or number");
    } else issue("Benefit is vague: add a specific outcome or number you can back up", 8);
    const youBenefit = cleanBody
      .split(/(?<=[.!?])\s+|\n+/)
      .some((s) => BENEFIT_WORDS.test(s) && /\b(you|your|yours)\b|\{\{\s*(company|company_?name|companyName)\s*\}\}/i.test(s));
    if (youBenefit) valuePts += 3;
    else issue("Benefit is about us, not the lead", 3);
    if (valueProp.length >= 10) {
      const vp = stems(valueProp);
      const hit = vp.length ? vp.filter((w) => cleanBody.toLowerCase().includes(w)).length / vp.length : 0;
      valuePts += 3 * clamp(hit * 2, 0, 1);
      if (hit < 0.25) issue("Ignores your value proposition", 3);
    } else if (hasProof) valuePts += 3;
    if (hasBenefit && hasProof) wins.push("Clear value proposition");
  } else {
    issue("Missing value proposition", 22);
    caps.push({ max: 60, why: "no value proposition" });
  }
  if (hasBenefit && !hasProof) caps.push({ max: 84, why: "no concrete detail" });
  add("value", "Value proposition", clamp(valuePts, 0, 22), 22);

  // ---------- Personalization (13) ----------
  let persPts = 0;
  const hasCompanyToken = /\{\{\s*(company|company_?name|companyName)\s*\}\}/i.test(combined);
  const hasRoleToken = /\{\{\s*(role|title|job_?title|jobTitle|industry)\s*\}\}/i.test(combined);
  if (hasCompanyToken) {
    persPts += 6;
    wins.push("Company personalized");
  } else issue("Add company context", 6);
  if (hasRoleToken) persPts += 3;
  else issue("Add role or industry context", 2);
  if (namedGreeting) persPts += 2;
  const you = count(cleanBody, /\b(you|your|yours|you're|you've)\b|\{\{\s*[a-z_]+\s*\}\}/gi);
  const we = count(cleanBody, /\b(we|our|ours|us|i|my|me|we're|i'm|i've)\b/gi);
  const ratio = you + we ? you / (you + we) : 0;
  persPts += 2 * clamp(ratio / 0.55, 0, 1);
  if (ratio < 0.4 && W > 0) issue("Too much 'we/I', not enough 'you'", 2);
  if (!hasCompanyToken && !namedGreeting) caps.push({ max: 78, why: "no personalization" });
  add("personalization", "Personalization", clamp(persPts, 0, 13), 13);

  // ---------- Call to action (14) ----------
  const sentences = cleanBody
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => words(s).length > 1);
  const askSentences = sentences.filter((s) => ASK_SENTENCE.test(s) && !/^\s*(hi|hello|hey|dear)\b/i.test(s));
  const asks = askSentences.length;
  let ctaPts = 0;
  if (asks === 0) {
    issue("Add a clear CTA", 14);
    caps.push({ max: 62, why: "no call to action" });
  } else {
    const passiveOnly = askSentences.every((s) => PASSIVE_ASK.test(s) && !/\?/.test(s));
    if (asks === 1) ctaPts += 8;
    else if (asks === 2) {
      ctaPts += 4;
      issue("Two asks in one email: pick one", 4);
    } else {
      ctaPts += 1;
      issue("Too many asks: pick one", 7);
    }
    if (passiveOnly) {
      ctaPts = Math.min(ctaPts, 3);
      issue("Passive CTA ('let me know'): ask a direct question", 5);
    } else if (/\?/.test(askSentences.join(" "))) ctaPts += 2;
    if (SPECIFIC_ASK.test(askSentences.join(" "))) ctaPts += 4;
    else if (!passiveOnly) issue("CTA has no specific, low-effort next step (e.g. 15 minutes this week)", 3);
    if (ctaPts >= 12) wins.push("Clear CTA");
  }
  add("cta", "Call to action", clamp(ctaPts, 0, 14), 14);

  // ---------- Readability & polish (16) ----------
  let readPts = 0;
  const avg = sentences.length ? W / sentences.length : 0;
  readPts += 5 * clamp((26 - avg) / 10, 0, 1);
  if (avg > 0 && avg <= 16) wins.push("Short, easy sentences");
  else if (avg > 24) issue("Sentences are long", 3);
  const paragraphs = cleanBody.split(/\n\s*\n/).filter((x) => x.trim()).length;
  if (paragraphs >= 3 && paragraphs <= 6) {
    readPts += 4;
    wins.push("Easy to scan");
  } else if (paragraphs <= 1 && W > 40) issue("Break the text into short paragraphs", 3);
  else readPts += 2;
  const lines = cleanBody.split("\n").map((l) => l.trim()).filter(Boolean);
  const hasClosing = CLOSING.test(lines.slice(-3).join(" "));
  const lastLine = lines[lines.length - 1] || "";
  const hasSignature =
    hasClosing && lines.length >= 2 && lastLine.length >= 2 && lastLine.length <= 40 && !/[?.!]$/.test(lastLine) && !CLOSING.test(lastLine);
  if (hasClosing) readPts += 3;
  else if (W > 0) issue("Add a closing line", 2);
  if (hasSignature) readPts += 2;
  else if (hasClosing) issue("Add a sign-off name", 2);
  const buzz = count(cleanBody + " " + cleanSubject, BUZZWORDS);
  readPts += buzz === 0 ? 2 : 0;
  add("readability", "Readability & polish", clamp(readPts, 0, 16), 16);

  // ---------- Penalties ----------
  let penalty = 0;
  const hasInternalText =
    /\(\s*copy\s*\)/i.test(combined) || /\b(test|testing|dummy|sample campaign|untitled|lorem ipsum)\b/i.test(combined);
  if (hasInternalText) {
    penalty += 40;
    issue("Contains internal text (Copy/Test)", 40);
    caps.push({ max: 35, why: "internal text" });
  }
  const hasPlaceholder =
    /\[[A-Za-z][A-Za-z _'-]{1,30}\]/.test(combined) || /\{\{\s*(your[_ ]?name|sender[_ ]?name)\s*\}\}/i.test(combined);
  if (hasPlaceholder) {
    penalty += 25;
    issue("Unresolved placeholder like [Your Name]", 25);
    caps.push({ max: 40, why: "unresolved placeholder" });
  }
  const generic = GENERIC_PHRASES.filter((rx) => rx.test(combined));
  if (generic.length) {
    penalty += Math.min(28, generic.length * 7);
    issue(`Generic phrasing (${generic.length})`, Math.min(28, generic.length * 7));
    caps.push({ max: 74, why: "generic phrasing" });
  }
  if (buzz) {
    penalty += Math.min(12, buzz * 4);
    issue("Buzzwords", Math.min(12, buzz * 4));
  }
  const spam = count(combined, SPAM_WORDS) + (/100%/.test(combined) ? 1 : 0);
  if (spam) {
    penalty += Math.min(24, spam * 8);
    issue("Spam-trigger words", Math.min(24, spam * 8));
  }
  const excl = count(combined, /!/g);
  if (excl > 1) {
    penalty += Math.min(9, (excl - 1) * 3);
    issue("Too many exclamation marks", Math.min(9, (excl - 1) * 3));
  }
  const shouting = count(cleanBody, /\b[A-Z]{4,}\b/g);
  if (shouting > 1) {
    penalty += 5;
    issue("Words in ALL CAPS", 5);
  }
  const fillers = count(cleanBody, FILLER_WORDS);
  if (fillers > 2) {
    penalty += Math.min(6, (fillers - 2) * 2);
    issue("Filler words (just, really, actually)", Math.min(6, (fillers - 2) * 2));
  }
  const links = count(cleanBody, /https?:\/\/\S+/gi);
  if (links > 1) {
    penalty += 6;
    issue("More than one link", 6);
  }
  if (brief.trim().length >= 6) {
    const bs = stems(brief);
    if (bs.length >= 2) {
      const hit = bs.filter((w) => combined.toLowerCase().includes(w.slice(0, Math.max(5, w.length - 2)))).length / bs.length;
      if (hit < 0.3) {
        penalty += 12;
        issue("Ignores what you asked for in the brief", 12);
      } else if (hit < 0.5) {
        penalty += 5;
        issue("Only partly matches your brief", 5);
      } else wins.push("Matches your brief");
    }
  }
  if (penalty) add("penalties", "Penalties", -penalty, 0);

  // ---------- Total, caps ----------
  const earned = breakdown.filter((b) => b.key !== "penalties").reduce((a, b) => a + b.points, 0);
  // Brutal curve: everything above 80 is compressed, so 90+ means nothing is wrong and 100 is out of reach.
  const flat = earned - penalty;
  const raw = flat > 80 ? 80 + (flat - 80) * 0.7 : flat;
  let ceiling = 100;
  let ceilingWhy = "";
  for (const c of caps) if (c.max < ceiling) (ceiling = c.max), (ceilingWhy = c.why);
  const capped = clamp(Math.min(raw, ceiling), 0, 100);
  const finalScore = Math.round(capped);
  if (ceilingWhy && raw > ceiling) add("cap", `Capped at ${ceiling} (${ceilingWhy})`, 0, 0);

  const label = finalScore >= 85 ? "Strong" : finalScore >= 70 ? "Good" : finalScore >= 50 ? "Weak" : "Poor";
  const verdict =
    finalScore >= 85
      ? "Send-ready. Few drafts get here."
      : finalScore >= 70
        ? "Decent, but a busy lead will still skim past it."
        : finalScore >= 50
          ? "Mediocre. Reads like every other cold email."
          : "Weak. Rewrite it before it costs you a lead.";

  issues.sort((a, b) => b.cost - a.cost);
  const warningReasons = issues.map((i) => i.text);
  const mainReason = warningReasons[0] || wins[0] || label;

  return {
    score: finalScore,
    precise: Math.round(capped * 10) / 10,
    label,
    verdict,
    mainReason,
    reasons: [...warningReasons, ...wins],
    fixes: warningReasons.slice(0, 3),
    breakdown,
    hasInternalWarning: hasInternalText,
    hadHtmlTags: rawHadTags,
    // Not shown. Orders drafts whose scores are equal, and keeps the order of capped drafts.
    tieBreaker: Math.round(capped * 10) / 10 + raw / 1000 + closeness(W, 80, 120) / 10000,
  };
}

// Scores several drafts and says which one is best. Equal scores are broken by `tieBreaker`.
export function rankDrafts(drafts = [], options = {}) {
  const scored = drafts.map((d, index) => ({ index, ...scoreDraftMail(d?.subject, d?.body, options) }));
  const order = [...scored].sort((a, b) => b.tieBreaker - a.tieBreaker);
  order.forEach((r, i) => (scored[r.index].rank = i + 1));
  const tied = scored.map((r) => scored.some((o) => o !== r && o.score === r.score));
  return scored.map((r, i) => ({ ...r, isBest: r.rank === 1 && scored.length > 1, tied: tied[i] }));
}

// What to print on the badge: the whole number, or one decimal when another draft has the same one.
export const displayScore = (result, tied = false) => (tied ? result.precise.toFixed(1) : String(result.score));
