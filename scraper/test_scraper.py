"""Offline tests for the scraper (no internet, no browser). Run: python test_scraper.py"""
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("SCRAPER_OUTPUT_DIR", tempfile.mkdtemp())
import master_job_army as m  # noqa: E402
import lead_validation as v  # noqa: E402

passed = total = 0


def check(name, cond):
    global passed, total
    total += 1
    passed += bool(cond)
    print(("[PASS] " if cond else "[FAIL] ") + name)


def card(job_id, title, company, loc, posted="2026-11-01"):
    return (f'<li><div class="base-card"><a class="base-card__full-link" '
            f'href="https://in.linkedin.com/jobs/view/{title.lower().replace(" ", "-")}-at-{company.lower().replace(" ", "-")}-{job_id}?trk=x&refId=1">'
            f'</a><h3 class="base-search-card__title">{title}</h3><h4 class="base-search-card__subtitle">{company}</h4>'
            f'<span class="job-search-card__location">{loc}</span><time datetime="{posted}">x</time></div></li>')


LONG = "Build services in Python and cloud. " * 12
SEARCH_PAGE_1 = "<ul>" + card(4468591455, "Software Engineer III", "FactSet", "Hyderabad") + \
    card(1111111111, "Python Developer", "Unknown Startup", "Hyderabad") + \
    card(2222222222, "Data Analyst", "Old Co", "Hyderabad") + "</ul>"
POSTINGS = {
    "4468591455": f'<div class="show-more-less-html__markup">{LONG}</div>',
    "1111111111": f'<div class="show-more-less-html__markup">{LONG}</div>',
    "2222222222": '<div>This job is no longer accepting applications</div>',
}
calls = []


def fake_fetch(url):
    calls.append(url)
    if "seeMoreJobPostings" in url:
        return SEARCH_PAGE_1 if "start=0" in url else ""
    for jid, body in POSTINGS.items():
        if url.endswith(jid):
            return body
    return ""


# validation
check("email: valid / generic / disposable / invalid", [v.validate_email(x) for x in ("a.b@acme.com", "hr@acme.com", "x@getnada.com", "bad@@x")] == ["Valid", "Generic", "Invalid (Disposable)", "Invalid"])
check("phone: formats normalise to +91", v.validate_phone("98765 01234")[1] == "+919876501234" and v.validate_phone("+91-9876501234")[0] == "Valid")
check("phone: dummy + short rejected", v.validate_phone("9876543210")[0] == "Invalid (Dummy)" and v.validate_phone("12345")[0] == "Invalid")
# helpers
check("clean_job_url drops tracking", m.clean_job_url("https://in.linkedin.com/jobs/view/x-123456789?trk=a&refId=b") == "https://in.linkedin.com/jobs/view/x-123456789")
check("parse_query splits location", m.parse_query("Python Developer in Hyderabad") == ("Python Developer", "Hyderabad") and m.parse_query("Python", "Pune") == ("Python", "Pune") and m.parse_query("Python")[1] == "India")
check("company normaliser ignores suffixes", m.normalize_company("Capgemini Technology Services India Pvt. Ltd.") == m.normalize_company("Capgemini"))
# parsing
jobs = m.parse_search_cards(SEARCH_PAGE_1)
check("guest cards parsed", len(jobs) == 3 and jobs[0]["company"] == "FactSet" and jobs[0]["url"].endswith("4468591455") and "trk" not in jobs[0]["url"])
check("posting detail: description + expired", m.parse_posting_detail(POSTINGS["4468591455"])["description"].startswith("Build") and m.parse_posting_detail(POSTINGS["2222222222"])["expired"])
# HR index from the real HR workbook
idx = m.load_existing_hr_data()
check("HR workbook loaded (49 rows)", idx["count"] == 49 and len(idx["by_url"]) >= 40)
lead = m.match_existing_hr({"JOB TITLE": "Software Engineer III -Python AI/ML", "COMPANY": "FactSet", "JOB URL": "https://in.linkedin.com/jobs/view/software-engineer-iii-python-ai-ml-at-factset-4468591455?x=1"}, idx)
check("match by URL gives valid email + phone", lead["HR MATCH"] == "url" and lead["EMAIL STATUS"] == "Valid" and lead["PHONE STATUS"] == "Valid" and "@factset.com" in lead["HR CONTACT"] and lead["HR PHONE"].startswith("+91"))
lead2 = m.match_existing_hr({"JOB TITLE": "Other role", "COMPANY": "FactSet India Pvt Ltd", "JOB URL": "https://x/jobs/view/o-999999999"}, idx)
check("fallback match by company", lead2["HR MATCH"] == "company" and lead2["HR EMAIL"] != m.NOT_DISCLOSED)
none = m.match_existing_hr({"JOB TITLE": "T", "COMPANY": "No Such Company"}, idx)
check("no match -> Not Disclosed contact", none["HR CONTACT"] == m.NOT_DISCLOSED and none["VERIFICATION"] == m.NOT_DISCLOSED)
bad = m.match_existing_hr({"COMPANY": "Z", "JOB TITLE": "T", "HR EMAIL": "x@getnada.com", "HR PHONE": "9876543210"}, None)
check("disposable email and dummy phone are dropped", bad["HR EMAIL"] == m.NOT_DISCLOSED and bad["HR PHONE"] == m.NOT_DISCLOSED and bad["HR CONTACT"] == m.NOT_DISCLOSED and "not disclosed" in bad["VERIFICATION"].lower())
gen = m.match_existing_hr({"COMPANY": "Z", "JOB TITLE": "T", "HR EMAIL": "careers@z.com"}, None)
check("generic mailbox keeps the 'generic email' label", gen["VERIFICATION"] == "Unverified (generic email)")

# placeholder HR rows ("Not found") must not count as HR data
fake_idx = {"by_url": {"https://x/jobs/view/a-123456789": {"HR NAME": "", "HR TITLE": "", "HR EMAIL": "", "HR PHONE": "", "HR PROFILE URL": ""}},
            "by_company_job": {}, "by_company": {}, "count": 1}
nf = m.match_existing_hr({"JOB TITLE": "T", "COMPANY": "Z", "JOB URL": "https://x/jobs/view/a-123456789", "HR NAME": "Not found"}, fake_idx)
check("'Not found' HR name is not scored and gives no match", "HR MATCH" not in nf and nf["HR NAME"] == m.NOT_DISCLOSED and m.score_lead({"COMPANY": "Z", "JOB TITLE": "T", "HR NAME": "Not found"}) == 20)
# end to end with fake network
out = m.run_master_job_army("Python Developer in Hyderabad", limit=5, fetch=fake_fetch, hr_index=idx, use_browser_fallback=False, pause=0)
names = [x["COMPANY"] for x in out]
check("e2e: expired job removed", "Old Co" not in names and len(out) == 2)
check("e2e: HR-matched lead ranks first with a high score", out[0]["COMPANY"] == "FactSet" and out[0]["SCORE"] >= 80 and out[1]["SCORE"] < out[0]["SCORE"])
check("e2e: lead has every key the UI/CRM needs", all(k in out[0] for k in ("SCORE", "COMPANY", "JOB TITLE", "AREA / LOCATION", "SALARY", "HR NAME", "HR CONTACT", "VERIFICATION", "SOURCE", "JOB URL", "FULL DESCRIPTION", "DISCOVERED")))
check("e2e: limit respected", len(m.run_master_job_army("Python", limit=1, fetch=fake_fetch, hr_index=idx, use_browser_fallback=False, pause=0)) == 1)
check("e2e: empty network returns [] (no crash)", m.run_master_job_army("Python", fetch=lambda u: "", hr_index=idx, use_browser_fallback=False, pause=0) == [])
try:
    m.run_master_job_army("  ")
    check("empty query raises", False)
except ValueError:
    check("empty query raises", True)
path = m.save_to_excel(out)
import openpyxl  # noqa: E402
ws = openpyxl.load_workbook(path).active
check("Excel export has header + 2 rows", ws.max_row == 3 and ws.cell(1, 1).value == "SCORE")

# FastAPI layer
try:
    from fastapi.testclient import TestClient
    import main
    main.run_master_job_army = lambda **kw: out  # stub the network part
    c = TestClient(main.app)
    check("API health", c.get("/").json()["status"] == "ok")
    for stype, q, expect in (("company", "factset", 1), ("name", "anupma", 1), ("email", "@capgemini.com", 1)):
        jid = c.post("/scrape", json={"query": q, "search_type": stype, "limit": 5}).json()["job_id"]
        for _ in range(50):
            r = c.get(f"/scrape/{jid}").json()
            if r["status"] in ("done", "error"):
                break
            time.sleep(0.1)
        check(f"API HR search by {stype}", r["status"] == "done" and len(r["results"]) >= expect and r["results"][0]["VERIFICATION"].startswith("Unverified"))
    jid = c.post("/scrape", json={"query": "Python Developer", "search_type": "all", "limit": 5}).json()["job_id"]
    time.sleep(0.5)
    r = c.get(f"/scrape/{jid}").json()
    check("API job search ('all') returns scraper leads", r["status"] == "done" and len(r["results"]) == 2)
    check("API rejects bad search_type", c.post("/scrape", json={"query": "x", "search_type": "zzz"}).status_code == 400)
    # smart search: never a silent "0 leads"
    class Req:  # minimal stand-in for ScrapeRequest
        def __init__(self, q, t="all"):
            self.query, self.search_type, self.limit, self.location, self.max_pages, self.headful = q, t, 10, "", 2, False
    main.run_master_job_army = lambda **kw: []
    res, note = main.smart_search(Req("factset"))
    check("smart search: empty LinkedIn falls back to HR company match + note", len(res) >= 1 and "HR records matching the company" in note)
    res, note = main.smart_search(Req("someone-who-does-not-exist-zzz"))
    check("smart search: nothing anywhere -> empty list with an explaining note", res == [] and "No jobs found on LinkedIn" in note)
    res, note = main.smart_search(Req("aranjan@factset.com"))
    check("smart search: an email query looks up the HR data", len(res) == 1 and note == "")
    def boom(**kw):
        raise RuntimeError("HTTP 429")
    main.run_master_job_army = boom
    res, note = main.smart_search(Req("zzz-nothing-zzz"))
    check("smart search: LinkedIn error is reported in the note, no crash", res == [] and "429" in note)
    res, note = main.smart_search(Req("zzz-nothing-zzz", "company"))
    check("smart search: HR search with no match explains why", res == [] and "No HR record" in note)
except ImportError as e:
    print("[SKIP] FastAPI tests:", e)

print(f"\nRESULT: {passed}/{total} passed; {total - passed} failed")
sys.exit(0 if passed == total else 1)
