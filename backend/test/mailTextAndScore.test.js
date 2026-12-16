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
test("scoreDraftMail: <br> does not change the score and two different drafts get different scores", async () => {
  const { scoreDraftMail } = await import("../../frontend/src/utils/scoreDraftMail.js");
  const plain = "Hi {{first_name}},\n\nWe help teams grow pipeline and boost meetings with simple automation for outreach today.\n\nWould you be open to a quick chat?\n\nBest regards,\nTeam";
  const withBr = plain.replace(/\n/g, "<br>");
  assert.equal(scoreDraftMail("Same subject for both", plain).score, scoreDraftMail("Same subject for both", withBr).score);

  const a = scoreDraftMail("Quick idea to cut hiring time at {{company_name}}", "Hi {{first_name}},\n\nWe help teams like {{company_name}} reduce hiring time by 40%. Our platform automates screening and saves your recruiters hours every week.\n\nWould you be open to a quick 15 minute chat this week?\n\nBest regards,\nSalesForge Team");
  const b = scoreDraftMail("Hiring support for your team", "Hi {{first_name}},<br><br>I was reviewing your company profile and wanted to connect. We offer relevant information that may be useful to your team.<br>Let me know if you are interested.<br><br>Thanks");
  assert.ok(a.score > b.score);

  const c = scoreDraftMail("Subject one here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings. Open to a quick chat?\n\nThanks");
  const d = scoreDraftMail("Subject two here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings with a short pilot for your team. Open to a quick chat this week to see if it fits?\n\nThanks");
  assert.notEqual(c.score, d.score);
  assert.ok(typeof a.tieBreaker === "number");
});
