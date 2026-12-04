"""Comprehensive tests for ClientSphere FastAPI Lead Processing & Sales Intelligence Service."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert "X-Request-Id" in res.headers


def test_lead_scoring_explainable_factors():
    res = client.post(
        "/api/v1/leads/score",
        json={
            "lead": {
                "first_name": "Elena",
                "last_name": "Vance",
                "email": "elena.vance@northstar-robotics.com",
                "phone": "+1 (415) 555-0192",
                "company_name": "Northstar Robotics Inc.",
                "job_title": "VP of Revenue Operations",
                "source": "demo_request",
                "consent_marketing": True,
                "company_size": 450,
            }
        },
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["score"] >= 85
    assert data["tier"] == "hot"
    assert len(data["factors"]) == 5
    assert sum(f["points"] for f in data["factors"]) == data["score"]


def test_lead_scoring_disposable_and_invalid_input():
    res = client.post(
        "/api/v1/leads/score",
        json={
            "lead": {
                "first_name": "Test",
                "last_name": "User",
                "email": "anon@mailinator.com",
                "company_name": "TempCo",
                "job_title": "",
                "source": "outbound",
                "consent_marketing": False,
            }
        },
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["tier"] == "cold"
    domain_factor = next(f for f in data["factors"] if f["factor"] == "domain_quality")
    assert domain_factor["points"] == 0


def test_csv_import_normalization_validation_and_deduplication():
    csv_text = "\n".join([
        "first_name,last_name,email,phone,company_name,job_title,source,consent_marketing",
        "Alice,Mercer,Alice.Mercer+promo@Gmail.com,(415) 555-8811,Acme Cloud LLC,Director of IT,demo_request,true",
        "Bob,BadEmail,not-an-email,555,Beta Systems,Manager,manual,true",
        "Alicia,Mercer,alicia.m@acmecloud.io,415-555-8811,Acme Cloud,VP Sales,referral,true",
        "Alice,Mercer,alicemercer@gmail.com,4155559999,Acme Cloud LLC,Director of IT,csv_import,true",
    ])
    existing = [
        {
            "id": "11111111-1111-1111-1111-111111111111",
            "first_name": "Alice",
            "last_name": "Mercer",
            "email": "alicemercer@gmail.com",
            "phone": "+14155550000",
            "company_name": "Acme Cloud Inc",
        }
    ]
    res = client.post(
        "/api/v1/leads/import/analyze",
        json={"csv_content": csv_text, "existing_leads": existing},
    )
    assert res.status_code == 200
    report = res.json()["data"]
    assert report["total_rows"] == 4
    assert report["valid_count"] == 3
    assert report["invalid_count"] == 1
    assert report["invalid_rows"][0]["row_number"] == 2
    assert report["duplicate_candidate_count"] >= 2
    assert report["normalized_rows"][0]["normalized_email"] == "alicemercer@gmail.com"


def test_csv_import_empty_payload_returns_422():
    res = client.post("/api/v1/leads/import/analyze", json={"csv_content": ""})
    assert res.status_code == 422


def test_sales_intelligence_no_double_counting_and_velocity():
    stages = [
        {"id": "s1", "name": "Discovery", "position": 1, "default_probability": 20, "is_closed_won": False, "is_closed_lost": False},
        {"id": "s2", "name": "Proposal", "position": 2, "default_probability": 60, "is_closed_won": False, "is_closed_lost": False},
        {"id": "s3", "name": "Closed Won", "position": 3, "default_probability": 100, "is_closed_won": True, "is_closed_lost": False},
        {"id": "s4", "name": "Closed Lost", "position": 4, "default_probability": 0, "is_closed_won": False, "is_closed_lost": True},
    ]
    # Include a duplicate opportunity ID to assert deduplication guard (Incident 04 regression)
    opps = [
        {
            "id": "o1",
            "title": "Enterprise Seat Expansion",
            "stage_id": "s2",
            "amount": 100000.0,
            "probability": 60,
            "forecast_category": "commit",
            "expected_close_date": "2026-12-20",
            "created_at": "2026-11-01T00:00:00Z",
            "owner_name": "Maya Lin",
        },
        {
            "id": "o1",
            "title": "Enterprise Seat Expansion",
            "stage_id": "s2",
            "amount": 100000.0,
            "probability": 60,
            "forecast_category": "commit",
            "expected_close_date": "2026-12-20",
            "created_at": "2026-11-01T00:00:00Z",
            "owner_name": "Maya Lin",
        },
        {
            "id": "o2",
            "title": "Global Analytics Rollout",
            "stage_id": "s3",
            "amount": 50000.0,
            "probability": 100,
            "forecast_category": "closed",
            "expected_close_date": "2026-11-25",
            "created_at": "2026-10-20T00:00:00Z",
            "closed_at": "2026-11-20T00:00:00Z",
            "owner_name": "Maya Lin",
        },
        {
            "id": "o3",
            "title": "Legacy Migration",
            "stage_id": "s4",
            "amount": 40000.0,
            "probability": 0,
            "forecast_category": "omitted",
            "expected_close_date": "2026-11-28",
            "created_at": "2026-10-01T00:00:00Z",
            "closed_at": "2026-11-15T00:00:00Z",
            "owner_name": "Jordan Park",
        },
    ]
    leads = [
        {
            "id": "l1",
            "first_name": "Priya",
            "last_name": "Nair",
            "email": "priya@apexhealth.io",
            "company_name": "Apex Health",
            "source": "demo_request",
            "status": "qualified",
            "score": 92,
            "score_tier": "hot",
            "created_at": "2026-12-03T10:00:00Z",
        },
        {
            "id": "l2",
            "first_name": "Old",
            "last_name": "Converted",
            "email": "old@converted.io",
            "company_name": "OldCo",
            "source": "manual",
            "status": "converted",
            "score": 88,
            "score_tier": "hot",
            "created_at": "2026-10-01T10:00:00Z",
        },
    ]
    res = client.post(
        "/api/v1/analytics/compute",
        json={"stages": stages, "opportunities": opps, "leads": leads},
    )
    assert res.status_code == 200
    data = res.json()["data"]

    conv = data["pipeline_conversion"]
    assert conv["total_opportunities"] == 3
    assert conv["win_rate"] == 0.5

    forecast = data["forecast"]["summary"]
    assert forecast["closed_won"] == 50000.0
    assert forecast["commit"] == 100000.0
    assert forecast["weighted_forecast"] == 110000.0  # 50k won + 60% of 100k commit (excludes lost!)

    vel = data["sales_velocity"]
    assert vel["open_qualified_count"] == 1
    assert vel["average_deal_value"] == 100000.0
    assert vel["daily_velocity"] > 0

    prio = data["lead_priority"]
    assert prio["total_actionable"] == 1
    assert prio["prioritized_leads"][0]["lead_id"] == "l1"
