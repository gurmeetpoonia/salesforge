const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanDraftBrief, briefInstruction, PLAIN_TEXT_RULE } = require("../utils/draftBrief");

const load = () => import("../../frontend/src/utils/scoreDraftMail.js");

const GREAT =
  "Hi {{first_name}},\n\nTeams like {{company_name}} often lose about 12 hours a week to manual resume screening. Our screening tool cut that to 3 hours for recruiting teams in similar {{industry}} firms, and you keep full control of the shortlist.\n\nYour {{job_title}} role probably sees this first-hand. Would a 15-minute call this Thursday work to show you how it fits your hiring flow?\n\nBest regards,\nKeshav";
const GENERIC =
  "Hi there,\n\nI hope this email finds you well. I was reviewing your company profile and wanted to connect. We offer relevant information that may be useful to your team.\n\nLet me know if you are interested.\n\nThanks";

test("cleanDraftBrief strips tags, collapses spaces and limits length", () => {
  assert.equal(cleanDraftBrief("  Friendly <b>intro</b>\n\nfor HR   heads "), "Friendly intro for HR heads");
  assert.equal(cleanDraftBrief(null), "");
  assert.equal(cleanDraftBrief("x".repeat(900)).length, 600);
  assert.ok(briefInstruction("cold intro").includes("cold intro"));
  assert.equal(briefInstruction(""), "");
  assert.ok(PLAIN_TEXT_RULE.includes("<br>"));
});

test("brutal score: a specific draft beats a generic one by a wide margin", async () => {
  const { scoreDraftMail } = await load();
  const good = scoreDraftMail("Cut screening time at {{company_name}} by 75%", GREAT);
  const bad = scoreDraftMail("Quick question", GENERIC);
  assert.ok(good.score >= 85, `good was ${good.score}`);
  assert.ok(bad.score <= 35, `bad was ${bad.score}`);
  assert.ok(good.score < 100, "100 must be out of reach");
});

test("brutal score: HTML tags never change the score", async () => {
  const { scoreDraftMail } = await load();
  const a = scoreDraftMail("Cut screening time at {{company_name}}", GREAT);
  const b = scoreDraftMail("Cut screening time at {{company_name}}", GREAT.replace(/\n/g, "<br>"));
  assert.equal(a.score, b.score);
  assert.equal(b.hadHtmlTags, true);
  assert.equal(a.hadHtmlTags, false);
});

test("brutal score: hard caps hold", async () => {
  const { scoreDraftMail } = await load();
  assert.ok(scoreDraftMail("Cut screening time at {{company_name}}", GREAT + "\n[Your Name]").score <= 40);
  assert.ok(scoreDraftMail("Test email (copy)", GREAT).score <= 35);
  const noCta = GREAT.replace("Would a 15-minute call this Thursday work to show you how it fits your hiring flow?", "That is how it works.");
  assert.ok(scoreDraftMail("Cut screening time at {{company_name}}", noCta).score <= 62);
  assert.ok(scoreDraftMail("", GREAT).score <= 50);
});

test("brutal score: drafts of different quality do not tie, and ties are broken", async () => {
  const { scoreDraftMail, rankDrafts, displayScore } = await load();
  const c = scoreDraftMail("Subject one here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings. Open to a quick chat?\n\nThanks");
  const d = scoreDraftMail("Subject two here ok", "Hi there,\n\nWe help you improve lead quality and boost meetings with a short pilot for your team. Open to a quick chat this week to see if it fits?\n\nThanks");
  assert.notEqual(c.score, d.score);

  const same = { subject: "Cut screening time at {{company_name}}", body: GREAT };
  const ranked = rankDrafts([same, { ...same }]);
  assert.equal(ranked.filter((r) => r.isBest).length, 1);
  assert.equal(ranked[0].tied, true);
  assert.equal(displayScore(ranked[0], true), ranked[0].precise.toFixed(1));
  assert.equal(displayScore(ranked[0], false), String(ranked[0].score));
});

test("brutal score: ignoring the brief is punished", async () => {
  const { scoreDraftMail } = await load();
  const onBrief = scoreDraftMail("Cut screening time at {{company_name}}", GREAT, { brief: "resume screening pilot for recruiting teams" });
  const offBrief = scoreDraftMail("Cut screening time at {{company_name}}", GREAT, { brief: "warehouse forklift leasing discount for logistics firms" });
  assert.ok(onBrief.score > offBrief.score);
  assert.ok(offBrief.reasons.join(" ").toLowerCase().includes("brief"));
});

test("brutal score: breakdown explains the score", async () => {
  const { scoreDraftMail } = await load();
  const r = scoreDraftMail("Quick question", GENERIC);
  assert.ok(r.breakdown.length >= 7);
  assert.ok(r.fixes.length > 0 && r.fixes.length <= 3);
  assert.ok(typeof r.verdict === "string" && r.verdict.length > 0);
});
