"""ClientSphere FastAPI Lead Processing & Sales Intelligence Service."""

from __future__ import annotations

import logging
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

import psycopg
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from app.analytics import (
    LeadPriorityInput,
    OpportunityInput,
    StageInput,
    compute_forecast,
    compute_lead_priority,
    compute_pipeline_conversion,
    compute_sales_velocity,
)
from app.config import settings
from app.scoring import LeadInput, ScoringWeights, analyze_csv_import, score_lead

logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO))
logger = logging.getLogger("clientsphere.intelligence")

METRICS = {
    "requests_total": 0,
    "score_calls": 0,
    "import_analyses": 0,
    "analytics_queries": 0,
    "errors_total": 0,
}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("ClientSphere Intelligence service starting on port %s", settings.intelligence_port)
    yield
    logger.info("ClientSphere Intelligence service shutting down gracefully")


app = FastAPI(
    title="ClientSphere Sales Intelligence & Lead Processing Service",
    version="1.0.0",
    description="Bounded Python/FastAPI service for CSV lead normalization, fuzzy deduplication, explainable lead scoring, pipeline conversion, sales velocity, and forecasting.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def correlation_and_metrics_middleware(request: Request, call_next):
    METRICS["requests_total"] += 1
    req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    try:
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-Id"] = req_id
        response.headers["X-Process-Time-Ms"] = str(duration_ms)
        return response
    except Exception:
        METRICS["errors_total"] += 1
        raise


def _check_db_connection() -> bool:
    try:
        with psycopg.connect(settings.database_url, connect_timeout=3) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                return True
    except Exception as exc:
        logger.warning("Database readiness check failed: %s", exc)
        return False


def _fetch_org_analytics_data(org_id: str, team_id: str | None = None, owner_id: str | None = None):
    with psycopg.connect(settings.database_url, row_factory=dict_row, connect_timeout=5) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id::text, name, position, default_probability, is_closed_won, is_closed_lost
                FROM pipeline_stages
                WHERE org_id = %s
                ORDER BY position ASC
                """,
                (org_id,),
            )
            stages = [StageInput(**r) for r in cur.fetchall()]

            opp_sql = """
                SELECT DISTINCT
                    o.id::text AS id,
                    o.title,
                    o.stage_id::text AS stage_id,
                    o.amount::float AS amount,
                    o.probability,
                    o.forecast_category,
                    o.expected_close_date::text AS expected_close_date,
                    o.created_at::text AS created_at,
                    o.closed_at::text AS closed_at,
                    u.full_name AS owner_name,
                    t.name AS team_name
                FROM opportunities o
                LEFT JOIN users u ON u.id = o.owner_id
                LEFT JOIN teams t ON t.id = o.team_id
                WHERE o.org_id = %s
            """
            params: list[Any] = [org_id]
            if team_id:
                opp_sql += " AND o.team_id = %s"
                params.append(team_id)
            if owner_id:
                opp_sql += """
                    AND (
                        o.owner_id = %s
                        OR EXISTS (
                            SELECT 1 FROM opportunity_team_members otm
                            WHERE otm.opportunity_id = o.id AND otm.user_id = %s
                        )
                    )
                """
                params.extend([owner_id, owner_id])

            cur.execute(opp_sql, params)
            opps = [OpportunityInput(**r) for r in cur.fetchall()]

            lead_sql = """
                SELECT
                    id::text, first_name, last_name, email, company_name,
                    source, status, score, score_tier, created_at::text AS created_at
                FROM leads
                WHERE org_id = %s
            """
            lead_params: list[Any] = [org_id]
            if team_id:
                lead_sql += " AND team_id = %s"
                lead_params.append(team_id)
            if owner_id:
                lead_sql += " AND owner_id = %s"
                lead_params.append(owner_id)
            cur.execute(lead_sql, lead_params)
            leads = [LeadPriorityInput(**r) for r in cur.fetchall()]
            return stages, opps, leads


@app.get("/health")
def health():
    return {"status": "ok", "service": "clientsphere-intelligence", "version": "1.0.0"}


@app.get("/ready")
def ready():
    db_ok = _check_db_connection()
    if not db_ok:
        raise HTTPException(status_code=503, detail={"status": "not_ready", "database": False})
    return {"status": "ready", "database": True}


@app.get("/metrics")
def metrics():
    return {"service": "clientsphere-intelligence", "counters": METRICS}


class ScoreLeadRequest(BaseModel):
    lead: LeadInput
    weights: ScoringWeights | None = None


class BatchScoreRequest(BaseModel):
    leads: list[LeadInput]
    weights: ScoringWeights | None = None


class ImportAnalyzeRequest(BaseModel):
    csv_content: str = Field(min_length=1)
    org_id: str | None = None
    existing_leads: list[dict[str, Any]] | None = None
    weights: ScoringWeights | None = None


class AnalyticsPayloadRequest(BaseModel):
    stages: list[StageInput]
    opportunities: list[OpportunityInput]
    leads: list[LeadPriorityInput] = Field(default_factory=list)


@app.post("/api/v1/leads/score")
def score_single_lead(payload: ScoreLeadRequest):
    METRICS["score_calls"] += 1
    result = score_lead(payload.lead, payload.weights)
    return {"data": result.model_dump()}


@app.post("/api/v1/leads/score/batch")
def score_batch_leads(payload: BatchScoreRequest):
    METRICS["score_calls"] += len(payload.leads)
    results = [score_lead(item, payload.weights).model_dump() for item in payload.leads]
    return {"data": {"count": len(results), "results": results}}


@app.post("/api/v1/leads/import/analyze")
def analyze_lead_import(payload: ImportAnalyzeRequest):
    METRICS["import_analyses"] += 1
    existing = payload.existing_leads
    if existing is None and payload.org_id:
        try:
            with psycopg.connect(settings.database_url, row_factory=dict_row, connect_timeout=4) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT id::text, first_name, last_name, email, phone, company_name FROM leads WHERE org_id = %s",
                        (payload.org_id,),
                    )
                    existing = cur.fetchall()
        except Exception as exc:
            logger.warning("Could not query existing leads for org %s: %s", payload.org_id, exc)
            existing = []

    report = analyze_csv_import(payload.csv_content, existing_leads=existing or [], weights=payload.weights)
    return {"data": report}


@app.get("/api/v1/analytics/summary")
def analytics_summary(
    org_id: str = Query(..., description="Tenant organization UUID"),
    team_id: str | None = Query(default=None),
    owner_id: str | None = Query(default=None),
    x_service_token: str | None = Header(default=None),
):
    METRICS["analytics_queries"] += 1
    if x_service_token and x_service_token != settings.intelligence_service_token:
        raise HTTPException(status_code=403, detail="Invalid internal service token")
    try:
        stages, opps, leads = _fetch_org_analytics_data(org_id, team_id=team_id, owner_id=owner_id)
    except Exception as exc:
        logger.error("Failed querying analytics data: %s", exc)
        raise HTTPException(status_code=503, detail="Analytics database query unavailable")

    return {
        "data": {
            "pipeline_conversion": compute_pipeline_conversion(stages, opps),
            "sales_velocity": compute_sales_velocity(stages, opps),
            "forecast": compute_forecast(stages, opps),
            "lead_priority": compute_lead_priority(leads),
        }
    }


@app.get("/api/v1/analytics/pipeline-conversion")
def analytics_pipeline_conversion(org_id: str = Query(...), team_id: str | None = Query(default=None)):
    METRICS["analytics_queries"] += 1
    stages, opps, _ = _fetch_org_analytics_data(org_id, team_id=team_id)
    return {"data": compute_pipeline_conversion(stages, opps)}


@app.get("/api/v1/analytics/sales-velocity")
def analytics_sales_velocity(org_id: str = Query(...), team_id: str | None = Query(default=None)):
    METRICS["analytics_queries"] += 1
    stages, opps, _ = _fetch_org_analytics_data(org_id, team_id=team_id)
    return {"data": compute_sales_velocity(stages, opps)}


@app.get("/api/v1/analytics/forecast")
def analytics_forecast(org_id: str = Query(...), team_id: str | None = Query(default=None)):
    METRICS["analytics_queries"] += 1
    stages, opps, _ = _fetch_org_analytics_data(org_id, team_id=team_id)
    return {"data": compute_forecast(stages, opps)}


@app.get("/api/v1/analytics/lead-priority")
def analytics_lead_priority(org_id: str = Query(...), team_id: str | None = Query(default=None)):
    METRICS["analytics_queries"] += 1
    _, _, leads = _fetch_org_analytics_data(org_id, team_id=team_id)
    return {"data": compute_lead_priority(leads)}


@app.post("/api/v1/analytics/compute")
def analytics_compute_stateless(payload: AnalyticsPayloadRequest):
    METRICS["analytics_queries"] += 1
    return {
        "data": {
            "pipeline_conversion": compute_pipeline_conversion(payload.stages, payload.opportunities),
            "sales_velocity": compute_sales_velocity(payload.stages, payload.opportunities),
            "forecast": compute_forecast(payload.stages, payload.opportunities),
            "lead_priority": compute_lead_priority(payload.leads),
        }
    }
