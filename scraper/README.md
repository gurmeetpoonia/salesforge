# Scraper service (FastAPI)

- `master_job_army.py` - LinkedIn discovery (guest API, browser fallback) + HR matching + validation + scoring.
- `lead_validation.py` - email / Indian mobile validation (disposable, generic, dummy numbers) and lead score.
- `main.py` - `/scrape` API used by Find Leads (`search_type`: all | name | email | company).
- `leads_with_hr.xlsx` - HR index. Override the path with env `HR_EXCEL_PATH`. Contains personal contact data: keep the repo private.
- Tests (offline): `python test_scraper.py`
- CLI: `python master_job_army.py --query "Python Developer" --location Hyderabad --limit 10`
