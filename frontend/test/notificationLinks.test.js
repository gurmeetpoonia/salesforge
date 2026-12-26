import test from "node:test";
import assert from "node:assert/strict";
import { resolveNotificationPath } from "../src/utils/notificationLinks.js";

const origin = "http://localhost:5173";
test("existing stored notifications reach current CRM routes", () => {
  for (const [old, current] of [
    ["/app/leads/12?tab=tasks#focus", "/leads/12?tab=tasks#focus"],
    ["/app/leads", "/leads"], ["/app/deals/42", "/deals"],
    ["/app/dashboard", "/dashboard"], ["/app/settings", "/settings"],
    ["/app/settings/team", "/team"], ["/app/settings/billing", "/billing"],
    ["/app/search/domain", "/tools/domain"], ["/app/search/email", "/tools/email"],
    ["/app/search/social", "/tools/url"],
    ["/campaigns?campaignId=9", "/campaigns?campaignId=9"],
    ["/inbox?conversation=2", "/inbox?conversation=2"],
    ["/settings/suppressions", "/settings/suppressions"],
  ]) assert.equal(resolveNotificationPath(old, origin), current);
});
test("does not navigate for absent or non-app destinations", () => {
  for (const link of [null, "", 3, "//example.test/path", "/\\example.test/path", "https://example.test/", "  /leads"]) {
    assert.equal(resolveNotificationPath(link, origin), null);
  }
});
