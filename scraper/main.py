from fastapi import FastAPI, BackgroundTasks, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any, Optional
import os
import uuid

from lead_validation import NOT_DISCLOSED, is_blank, score_lead, verification_label
from master_job_army import HR_EXCEL_FILE, match_existing_hr, run_master_job_army

app = FastAPI(title="Master Job Army API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://uptoskills-project.vercel.app"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

jobs: Dict[str, Dict[str, Any]] = {}


class ScrapeRequest(BaseModel):
    query: str
    search_type: Optional[str] = "all"
    limit: Optional[int] = 5
    headful: Optional[bool] = False
    location: Optional[str] = ""
    max_pages: Optional[int] = 2


def clean(value) -> str:
    v = str(value).strip() if value is not None else ""
    return NOT_DISCLOSED if v.lower() in ("", "nan", "none") else v


def search_hr_file(query: str, search_type: str, limit) -> list:
    """Search the HR index (leads_with_hr.xlsx) by HR name, HR email or company."""
    import pandas as pd

    if not os.path.exists(HR_EXCEL_FILE):
        raise FileNotFoundError(
            "HR data file not found on the scraper service. Put leads_with_hr.xlsx next to main.py "
            "or set HR_EXCEL_PATH."
        )
    df = pd.read_excel(HR_EXCEL_FILE)
    column = {"name": "HR Name", "email": "HR Email", "company": "Company"}[search_type]
    q = query.strip().lower()
    max_rows = int(limit or 20)
    results = []

    for _, row in df.iterrows():
        if q not in str(row.get(column, "")).lower():
            continue
        lead = {
            "COMPANY": clean(row.get("Company")),
            "JOB TITLE": clean(row.get("Job Title")),
            "AREA / LOCATION": clean(row.get("Location")),
            "SALARY": NOT_DISCLOSED,
            "HR NAME": clean(row.get("HR Name")),
            "HR TITLE": "" if is_blank(row.get("HR Title")) else str(row.get("HR Title")).strip(),
            "HR EMAIL": clean(row.get("HR Email")),
            "HR PHONE": clean(row.get("Mobile NO:")),
            "HR PROFILE URL": "" if is_blank(row.get("HR Profile URL")) else str(row.get("HR Profile URL")).strip(),
            "SOURCE": clean(row.get("Source")),
            "JOB URL": clean(row.get("Job URL")),
            "DISCOVERED": "" if is_blank(row.get("Posted")) else str(row.get("Posted"))[:10],
            "FULL DESCRIPTION": NOT_DISCLOSED,
        }
        lead = match_existing_hr(lead, None)  # validate only; the row already is HR data
        lead["VERIFICATION"] = verification_label(lead["EMAIL STATUS"], lead["EMAIL STATUS"], True)
        lead["SCORE"] = score_lead(lead)
        results.append(lead)
        if len(results) >= max_rows:
            break

    results.sort(key=lambda x: x["SCORE"], reverse=True)
    return results


def run_job(job_id: str, req: ScrapeRequest):
    jobs[job_id]["status"] = "running"
    try:
        stype = req.search_type or "all"
        if stype in ("name", "email", "company"):
            results = search_hr_file(req.query, stype, req.limit)
        else:
            results = run_master_job_army(
                search_query=req.query,
                headful=bool(req.headful),
                limit=req.limit,
                location=req.location or "",
                max_pages=int(req.max_pages or 2),
            )
        jobs[job_id]["results"] = results
        jobs[job_id]["status"] = "done"
    except Exception as e:
        jobs[job_id]["error"] = str(e)
        jobs[job_id]["status"] = "error"


@app.get("/")
def health():
    return {"status": "ok"}


@app.post("/scrape")
def start_scrape(req: ScrapeRequest, background_tasks: BackgroundTasks):
    if req.search_type not in (None, "all", "name", "email", "company"):
        raise HTTPException(status_code=400, detail="Invalid search_type")
    job_id = str(uuid.uuid4())
    jobs[job_id] = {"status": "queued", "results": [], "error": None}
    background_tasks.add_task(run_job, job_id, req)
    return {"job_id": job_id, "status": "queued"}


@app.get("/scrape/{job_id}")
def get_scrape(job_id: str):
    job = jobs.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job