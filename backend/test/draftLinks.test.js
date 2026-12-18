const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeDestinationUrl,
  promptNeedsLink,
  sanitizeDraftLinks,
  linkifyEscapedHtml,
  extractUrls,
} = require("../utils/draftLinks");

test("normalizeDestinationUrl keeps a valid URL exactly and allows empty", () => {
  assert.deepEqual(normalizeDestinationUrl(""), { url: "", error: null });
  const u = "https://acme.com/launch?a=1&b=2#x";
  assert.equal(normalizeDestinationUrl(u).url, u);
});

test("normalizeDestinationUrl rejects unsafe or malformed links", () => {
  for (const bad of ["acme.com", "javascript:alert(1)", "http://localhost:3000", "https://u:p@acme.com", "https://a b.com", "http://10.0.0.5/x"]) {
    assert.ok(normalizeDestinationUrl(bad).error, bad);
  }
});

test("promptNeedsLink detects link requests", () => {
  assert.equal(promptNeedsLink("ask them to register for the webinar"), true);
  assert.equal(promptNeedsLink("introduce our CRM"), false);
});

test("sanitizeDraftLinks removes foreign URLs and adds the allowed one", () => {
  const url = "https://acme.com/launch";
  const out = sanitizeDraftLinks("Hi\n\nSee https://evil.example.org/x now.\n\nThanks", [url]);
  assert.ok(!out.includes("evil.example.org"));
  assert.ok(out.includes(url));
  assert.equal(sanitizeDraftLinks("Hi there", []), "Hi there");
  assert.deepEqual(extractUrls(out), [url]);
});

test("linkifyEscapedHtml turns bare URLs into anchors", () => {
  const out = linkifyEscapedHtml("go https://acme.com/a now");
  assert.ok(out.includes('<a href="https://acme.com/a"'));
});

test("approved draft placeholders are filled and a doubled closing line is removed", () => {
  const { fillLeadPlaceholders, dedupeClosing } = require("../utils/placeholders");
  assert.equal(
    fillLeadPlaceholders("Hi {{first_name}} at {{company_name}}", { name: "Ravi Kumar", companyName: "Acme" }),
    "Hi Ravi at Acme"
  );
  assert.equal(dedupeClosing("Thanks\n\nBest regards,\nBest regards,"), "Thanks\n\nBest regards,");
  assert.equal(dedupeClosing("Best regards,\nRavi"), "Best regards,\nRavi");
});
