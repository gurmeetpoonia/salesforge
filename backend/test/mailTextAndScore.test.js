const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanMailText } = require("../utils/mailText");

test("cleanMailText turns <br> and <p> into new lines and removes other tags", () => {
  assert.equal(cleanMailText("Hi Asha,<br><br>We help teams.<br/>Thanks"), "Hi Asha,\n\nWe help teams.\nThanks");
  assert.equal(cleanMailText("<p>One</p><p>Two</p>"), "One\n\nTwo");
  assert.equal(cleanMailText("Save&nbsp;time &amp; money <b>today</b>"), "Save time & money today");
  assert.equal(cleanMailText("Line\r\nbreak\r\n\r\n\r\n\r\nend"), "Line\nbreak\n\nend");
  assert.equal(cleanMailText(null), "");
});

test("cleanMailText keeps merge fields and plain comparisons", () => {
  assert.equal(cleanMailText("Hi {{first_name}}, 5 < 6 and 7 > 3"), "Hi {{first_name}}, 5 < 6 and 7 > 3");
});

// The score function lives in the frontend (ES module); load it from here.
test("scoreDraftMail: HTML tags lower the score and different drafts get different scores", async () => {
  const { scoreDraftMail } = await import("../../frontend/src/utils/scoreDraftMail.js");
  const plain = "Hi {{first_name}},\n\nWe help teams grow pipeline and boost meetings with simple automation for outreach today.\n\nWould you be open to a quick chat?\n\nBest regards,\nTeam";
  const withBr = plain.replace(/\n/g, "<br>");
  const clean = scoreDraftMail("Same subject for both", plain);
  const dirty = scoreDraftMail("Same subject for both", withBr);

  assert.equal(dirty.score, clean.score - 10);
  assert.ok(dirty.reasons.includes("Contains HTML tags"));
  assert.ok(clean.tieBreaker > dirty.tieBreaker);
  assert.ok(!clean.reasons.includes("Contains HTML tags"));

  const a = scoreDraftMail("Quick idea to cut hiring time at {{company_name}}", "Hi {{first_name}},\n\nWe help teams like {{company_name}} reduce hiring time by 40%. Our platform automates screening and saves your recruiters hours every week.\n\nWould you be open to a quick 15 minute chat this week?\n\nBest regards,\nSalesForge Team");
  const b = scoreDraftMail("Hiring support for your team", "Hi {{first_name}},<br><br>I was reviewing your company profile and wanted to connect. We offer relevant information that may be useful to your team.<br>Let me know if you are interested.<br><br>Thanks");
  assert.ok(a.score > b.score);

  const c = scoreDraftMail("Subject one here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings. Open to a quick chat?\n\nThanks");
  const d = scoreDraftMail("Subject two here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings with a short pilot for your team. Open to a quick chat this week to see if it fits?\n\nThanks");
  assert.notEqual(c.score, d.score);
  assert.ok(typeof a.tieBreaker === "number");
});

test("fillSenderName puts the sender name in the signature, or removes the token", () => {
  const { fillSenderName, findPlaceholders } = require("../utils/placeholders");
  assert.equal(fillSenderName("Hi Asha,\n\nBest regards,\n[Your Name]", "Gurmeet Punia"), "Hi Asha,\n\nBest regards,\nGurmeet Punia");
  assert.equal(fillSenderName("Thanks,\n{{sender_name}}", "Ravi"), "Thanks,\nRavi");
  assert.equal(fillSenderName("Hi Asha,\n\nBest regards,\n[Your Name]", ""), "Hi Asha,\n\nBest regards,");
  assert.equal(fillSenderName("Hi {{first_name}}, regards", "Ravi"), "Hi {{first_name}}, regards");
  assert.deepEqual(findPlaceholders("Hi [Name], {{first_name}} at [Company]"), ["[Name]", "[Company]"]);
});

test("scoreDraftMail: an unresolved [Your Name] placeholder lowers the score", async () => {
  const { scoreDraftMail } = await import("../../frontend/src/utils/scoreDraftMail.js");
  const body = "Hi {{first_name}},\n\nWe help teams reduce hiring time by 40% with simple screening automation.\n\nWould you be open to a quick 15 minute chat this week?\n\nBest regards,\n";
  const good = scoreDraftMail("Quick idea to cut hiring time", body + "Gurmeet Punia");
  const bad = scoreDraftMail("Quick idea to cut hiring time", body + "[Your Name]");
  assert.ok(good.score > bad.score);
  assert.ok(bad.reasons.join(" ").includes("placeholder") || JSON.stringify(bad).includes("placeholder"));
});
test("scoreDraftMail: placeholder words cannot offset the penalty", async () => {
  const { scoreDraftMail } = await import(
    "../../frontend/src/utils/scoreDraftMail.js"
  );

  const subject = "Recruitment Outreach: a possible next step";
  const body =
    "Hi {{first_name}},\n\n" +
    "We help teams reduce hiring time and improve recruitment efficiency.\n\n" +
    "Would you be open to a brief conversation?\n\n" +
    "Best regards";

  const clean = scoreDraftMail(subject, body);
  const dirty = scoreDraftMail(subject, body + "\n[Your Name]");
  const withHtml = scoreDraftMail(
    subject,
    (body + "\n[Your Name]").replace(/\n/g, "<br>")
  );

  assert.equal(dirty.score, clean.score - 20);
  assert.equal(withHtml.score, clean.score - 30);
  assert.ok(clean.tieBreaker > dirty.tieBreaker);
  assert.ok(dirty.reasons.includes(
    "Unresolved placeholder like [Your Name]"
  ));
  assert.ok(!clean.reasons.some(
    (reason) => /placeholder/i.test(reason)
  ));
});