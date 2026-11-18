# Scraper service (FastAPI)

- `master_job_army.py` - LinkedIn discovery (guest API, browser fallback) + HR matching + validation + scoring.
- `lead_validation.py` - email / Indian mobile validation (disposable, generic, dummy numbers) and lead score.
- `main.py` - `/scrape` API used by Find Leads (`search_type`: all | name | email | company).
- `leads_with_hr.xlsx` - HR index. Override the path with env `HR_EXCEL_PATH`. Contains personal contact data: keep the repo private.
- Tests (offline): `python test_scraper.py`
- CLI: `python master_job_army.py --query "Python Developer" --location Hyderabad --limit 10`


## Automatic intelligent-tool filter
Every `/scrape` result is passed through the LeadScore intelligent tool before it is returned, so only leads with a valid email or mobile (not expired) are shown, each with `SELECTION_REASON`, `TOOL_SCORE`, `LEAD_CLASS`.

| Env var | Meaning |
|---|---|
| `INTELLIGENT_TOOL_URL` | Base URL of the running tool (e.g. `http://localhost:5000`); used first |
| `LEADSCORE_API_KEY` | Sent as `X-Api-Key` if the tool requires it |
| `LEADSCORE_DIR` | Folder with the tool's `app.py` for local import (default `../tools/leadscore-termux`) |
| `INTELLIGENT_FILTER=off` | Disable the filter |

If the tool is unreachable the scraper falls back to built-in rules with the same selection logic (`TOOL_ENGINE` shows which was used). Request field `selection`: `any` (default), `email`, `mobile`, `both`.
