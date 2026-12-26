const legacyRoutes = new Map([
  ["/app/dashboard", "/dashboard"],
  ["/app/leads", "/leads"],
  ["/app/deals", "/deals"],
  ["/app/settings", "/settings"],
  ["/app/settings/team", "/team"],
  ["/app/settings/billing", "/billing"],
  ["/app/search/domain", "/tools/domain"],
  ["/app/search/email", "/tools/email"],
  ["/app/search/social", "/tools/url"],
]);

// Resolve known legacy notification URLs without opening an external page.
export function resolveNotificationPath(link, origin) {
  if (typeof link !== "string" || !/^\/(?![\/\\])/.test(link)) return null;
  const target = new URL(link, origin);
  if (target.origin !== origin) return null;
  const path = target.pathname;
  let canonical = legacyRoutes.get(path) ?? path;
  if (/^\/app\/leads\/\d+$/.test(path)) canonical = path.slice(4);
  else if (/^\/app\/deals\/\d+$/.test(path)) canonical = "/deals";
  return canonical + target.search + target.hash;
}
