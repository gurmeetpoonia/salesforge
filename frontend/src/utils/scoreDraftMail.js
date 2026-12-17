import { cleanMailText } from "./mailText.js";

export function scoreDraftMail(subject = "", body = "", options = {}) {
  // Detect HTML before cleanup so markup cannot escape the penalty.
  const hasHtmlTags = /<\/?[a-z][a-z0-9:-]*\b[^<>]*>/i.test(
    `${subject} ${body}`
  );

  const normalizedSubject = cleanMailText(subject);
  const normalizedBody = cleanMailText(body);

  const unresolvedPlaceholder =
    /\[[A-Za-z][A-Za-z _'-]{1,30}\]|\{\{\s*(your[_ ]?name|sender[_ ]?name)\s*\}\}/gi;

  const hasPlaceholder = Boolean(
    normalizedSubject.match(unresolvedPlaceholder) ||
    normalizedBody.match(unresolvedPlaceholder)
  );

const stripPlaceholders = (text) =>
  text
    .replace(unresolvedPlaceholder, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const cleanSubject = stripPlaceholders(normalizedSubject);
const cleanBody = stripPlaceholders(normalizedBody);
  const valueProp = String(options?.valueProposition ?? "").trim();

  if (!cleanSubject && !cleanBody) {
    return {
      score: 0,
      label: "Empty",
      mainReason: "Empty draft",
        reasons: [
    "Subject and body are empty",
    ...(hasPlaceholder
      ? ["Unresolved placeholder like [Your Name]"]
      : []),
    ...(hasHtmlTags ? ["Contains HTML tags"] : []),
  ],
hasInternalWarning: false,
tieBreaker: 0,
    };
  }

  let score = 18;
  const positiveReasons = [];
  const warningReasons = [];
  const combined = `${cleanSubject} ${cleanBody}`;

  // 1. Internal/test text check (big penalty + warning)
  const hasInternalText =
    /\(\s*copy\s*\)/i.test(combined) ||
    /\b(test|testing|dummy|sample campaign|untitled)\b/i.test(combined);

  if (hasInternalText) {
    score -= 25;
    warningReasons.push("Contains internal text (Copy/Test)");
  }

  // Unresolved placeholders such as [Your Name] or [Company] would be sent to the lead as text.
  // ({{first_name}}-style merge fields are fine, except sender ones.)
  if (hasPlaceholder) {
    warningReasons.push("Unresolved placeholder like [Your Name]");
  }

  // 2. Generic / filler phrases penalty
  const genericPatterns = [
    /reaching out regarding/i,
    /relevant information/i,
    /useful to your team/i,
    /hope this (email |)finds you well/i,
    /touching base/i,
    /just checking in/i,
    /wanted to connect/i,
  ];
  const matchedGeneric = genericPatterns.filter((rx) => rx.test(combined));
  if (matchedGeneric.length > 0) {
    score -= Math.min(24, matchedGeneric.length * 8);
    warningReasons.push("Generic phrasing");
  }

  // 3. Subject line check
  if (cleanSubject.length >= 15 && cleanSubject.length <= 65) {
    score += 12;
    positiveReasons.push("Good subject length");
  } else if (cleanSubject.length > 0) {
    score += 5;
    warningReasons.push(
      cleanSubject.length < 15 ? "Subject too short" : "Subject too long",
    );
  } else {
    warningReasons.push("Missing subject");
  }

  // 4. Body word count check
  const wordCount = cleanBody.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 40 && wordCount <= 150) {
    score += 15;
    positiveReasons.push("Ideal email length");
  } else if (wordCount >= 20 && wordCount < 40) {
    score += 8;
    warningReasons.push("Slightly short body");
  } else if (wordCount > 150 && wordCount <= 220) {
    score += 8;
    warningReasons.push("Slightly lengthy body");
  } else if (wordCount > 0) {
    score += 3;
    warningReasons.push(wordCount < 20 ? "Body too short" : "Body too long");
  }

  // 5. Meaningful personalization (company or role mentioned)
  const hasPersonalTokens =
    /\{\{\s*(company|companyName|role|title)\s*\}\}/i.test(combined);
  const hasNameGreeting =
    /\{\{\s*(name|firstName)\s*\}\}/i.test(combined) ||
    /\b(hi|hello|hey)\s+[a-zA-Z{]/i.test(cleanBody);

  if (hasPersonalTokens) {
    score += 14;
    positiveReasons.push("Company/role personalized");
  } else if (hasNameGreeting) {
    score += 6;
    warningReasons.push("Add company/role context");
  } else {
    warningReasons.push("Missing personalization");
  }

  // 6. Value proposition / specific benefit check (required for 100)
  const benefitIndicators =
    /\b(save|reduce|increase|boost|cut|automate|streamline|revenue|pipeline|meetings|leads|roi|hours|faster|improve|grow|conversion)\b/i.test(
      cleanBody,
    ) || /\b\d+%|\$\d+|\d+x\b/i.test(cleanBody);

  const hasClearValueProp =
    (valueProp.length >= 10 && benefitIndicators) ||
    (benefitIndicators && wordCount >= 35 && matchedGeneric.length === 0);

  if (hasClearValueProp) {
    score += 22;
    positiveReasons.push("Clear value proposition");
  } else if (benefitIndicators) {
    score += 10;
    warningReasons.push("Strengthen value proposition");
  } else {
    warningReasons.push("Missing value proposition");
  }

  // 7. Clear Call-to-Action / Question
  const hasQuestionOrCta =
    /\?/.test(cleanBody) ||
    /\b(open to|quick chat|15[- ]min|schedule|connect|discuss|reply|let me know|thoughts)\b/i.test(
      cleanBody,
    );
  if (hasQuestionOrCta) {
    score += 12;
    positiveReasons.push("Clear CTA");
  } else {
    warningReasons.push("Add a clear CTA");
  }

  // 8. Spam triggers (including separate /100%/ check)
  const spamMatches = combined.match(
    /\b(free|guarantee|guaranteed|urgent|act now|winner|buy now|click here|risk[- ]free)\b/gi,
  );
  const hasHundredPercent = /100%/.test(combined);
  const spamCount =
    (spamMatches ? spamMatches.length : 0) + (hasHundredPercent ? 1 : 0);

  if (spamCount > 0) {
    score -= Math.min(20, spamCount * 7);
    warningReasons.push("Spam-trigger words");
  }

  const exclamations = (combined.match(/!/g) || []).length;
  if (exclamations > 2) {
    score -= 8;
    warningReasons.push("Too many exclamation marks");
  }

  // 9. Fine details. They separate two drafts that pass the same big checks, so scores rarely tie.
  const sentences = cleanBody.split(/[.!?]+\s+|\n+/).filter((x) => x.trim().split(/\s+/).filter(Boolean).length > 1);
  const avgSentence = sentences.length ? wordCount / sentences.length : 0;
  if (avgSentence > 0 && avgSentence <= 16) {
    score += 4;
    positiveReasons.push("Short, easy sentences");
  } else if (avgSentence > 0 && avgSentence <= 24) {
    score += 2;
  } else if (avgSentence > 24) {
    warningReasons.push("Sentences are long");
  }

  const paragraphs = cleanBody.split(/\n\s*\n/).filter((x) => x.trim()).length;
  if (paragraphs >= 3 && paragraphs <= 6) {
    score += 3;
    positiveReasons.push("Easy to scan");
  } else if (paragraphs <= 1 && wordCount > 40) {
    warningReasons.push("Break the text into short paragraphs");
  }

  if (/\b(best regards|kind regards|regards|thanks|thank you|sincerely|cheers|best)\b[\s,.!]*[\s\S]{0,60}$/i.test(cleanBody)) {
    score += 2;
  } else if (wordCount > 0) {
    warningReasons.push("Add a closing line");
  }

  if (/\{\{\s*(company|companyName|company_name|name|firstName|first_name)\s*\}\}|\d/.test(cleanSubject)) {
    score += 2;
    positiveReasons.push("Specific subject");
  }
  if (/\?\s*$/.test(cleanSubject)) score += 1;
  if (cleanSubject.length > 6 && cleanSubject === cleanSubject.toUpperCase() && /[A-Z]/.test(cleanSubject)) {
    score -= 4;
    warningReasons.push("Subject is all capitals");
  }

  if (wordCount >= 40 && wordCount <= 150) {
    // The closer to about 80 words, the better (0 to 4 points).
    score += Math.max(0, Math.round(4 * (1 - Math.abs(wordCount - 80) / 70)));
  }

  // Cap score below 100 if value prop is missing or internal/generic warnings exist
  let maxAllowed = 100;
  if (!hasClearValueProp || matchedGeneric.length > 0) {
    maxAllowed = 89;
  }
  // A capped draft keeps its order: a draft that is further from the cap stays lower.
  const rawScore = Math.round(score);
  if (hasInternalText) {
    maxAllowed = 55;
  }

  if (hasHtmlTags) {
    warningReasons.unshift("Contains HTML tags");
  }

  const finalScore = Math.max(
    0,
    Math.min(maxAllowed, rawScore) -
      (hasHtmlTags ? 10 : 0) -
      (hasPlaceholder ? 20 : 0)
  );
  const label =
    finalScore >= 80 ? "Strong" : finalScore >= 60 ? "Good" : "Needs work";

  const allReasons = [...warningReasons, ...positiveReasons];
  const mainReason = warningReasons[0] || positiveReasons[0] || label;

  return {
    score: finalScore,
    label,
    mainReason,
    reasons: allReasons,
    hasInternalWarning: hasInternalText,
    // Not shown. Used only to pick the better of two drafts that end up with the same score.
    tieBreaker:
      finalScore +
      Math.max(-1000, Math.min(1000, rawScore)) / 10000 +
      Math.min(wordCount, 9999) / 100000000,
  };
}
