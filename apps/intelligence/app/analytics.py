"""Reproducible Sales Intelligence calculations: pipeline conversion, sales velocity, forecast, and lead priority."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field


class StageInput(BaseModel):
    id: str
    name: str
    position: int
    default_probability: int
    is_closed_won: bool = False
    is_closed_lost: bool = False


class OpportunityInput(BaseModel):
    id: str
    title: str
    stage_id: str
    amount: float = Field(ge=0)
    probability: int = Field(ge=0, le=100)
    forecast_category: str = "pipeline"
    expected_close_date: str
    created_at: str
    closed_at: str | None = None
    owner_name: str | None = None
    team_name: str | None = None


class LeadPriorityInput(BaseModel):
    id: str
    first_name: str
    last_name: str
    email: str
    company_name: str
    source: str
    status: str
    score: int
    score_tier: str
    created_at: str


ASSUMPTIONS_DOC = {
    "sales_velocity_formula": "(open_qualified_count * avg_deal_value * win_rate) / avg_cycle_days",
    "win_rate_definition": "closed_won_count / (closed_won_count + closed_lost_count), defaulting to 0.25 if no closed deals exist yet",
    "avg_cycle_days_definition": "mean(closed_at - created_at) in days for closed-won deals (minimum floor 7.0 days, default 30.0 days if no closed-won history)",
    "forecast_weighting": "weighted_amount = amount * (probability / 100.0); excludes closed_lost and omitted opportunities from active pipeline forecast",
    "no_double_counting_guarantee": "Aggregations compute over distinct opportunity IDs so multi-rep opportunity_team_members splits never inflate revenue totals",
    "lead_priority_formula": "0.65 * score + 20.0 * recency_decay + 15.0 * source_conversion_lift",
}


def _parse_dt(val: str | None) -> datetime:
    if not val:
        return datetime.now(timezone.utc)
    cleaned = val.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return datetime.now(timezone.utc)


def compute_pipeline_conversion(
    stages: list[StageInput],
    opportunities: list[OpportunityInput],
) -> dict[str, Any]:
    # Deduplicate by opportunity ID so joins never inflate counts/sums
    unique_opps = list({o.id: o for o in opportunities}.values())
    ordered_stages = sorted(stages, key=lambda s: s.position)
    stage_map = {s.id: s for s in ordered_stages}

    counts: dict[str, int] = defaultdict(int)
    amounts: dict[str, float] = defaultdict(float)
    weighted: dict[str, float] = defaultdict(float)

    closed_won_count = 0
    closed_lost_count = 0
    closed_won_amount = 0.0

    for opp in unique_opps:
        counts[opp.stage_id] += 1
        amounts[opp.stage_id] += opp.amount
        st = stage_map.get(opp.stage_id)
        if st and st.is_closed_lost:
            closed_lost_count += 1
            continue
        if st and st.is_closed_won:
            closed_won_count += 1
            closed_won_amount += opp.amount
        weighted[opp.stage_id] += opp.amount * (opp.probability / 100.0)

    funnel: list[dict[str, Any]] = []
    # Cumulative funnel for active progression across non-lost stages
    non_lost_stages = [s for s in ordered_stages if not s.is_closed_lost]
    prev_cumulative = None
    for idx, st in enumerate(ordered_stages):
        # For non-lost stages, cumulative reached = opps currently at this stage or any later non-lost stage
        if st.is_closed_lost:
            reached = counts[st.id]
            step_conv = None
        else:
            pos_idx = next((i for i, x in enumerate(non_lost_stages) if x.id == st.id), 0)
            reached = sum(counts[s.id] for s in non_lost_stages[pos_idx:])
            if prev_cumulative is None or prev_cumulative == 0:
                step_conv = 100.0 if reached > 0 else 0.0
            else:
                step_conv = round((reached / prev_cumulative) * 100.0, 2)
            prev_cumulative = reached

        funnel.append({
            "stage_id": st.id,
            "stage_name": st.name,
            "position": st.position,
            "current_count": counts[st.id],
            "cumulative_reached": reached,
            "conversion_from_previous_pct": step_conv,
            "total_amount": round(amounts[st.id], 2),
            "weighted_amount": round(weighted[st.id], 2),
            "is_closed_won": st.is_closed_won,
            "is_closed_lost": st.is_closed_lost,
        })

    decided = closed_won_count + closed_lost_count
    win_rate = round((closed_won_count / decided), 4) if decided > 0 else 0.25

    return {
        "total_opportunities": len(unique_opps),
        "closed_won_count": closed_won_count,
        "closed_lost_count": closed_lost_count,
        "closed_won_amount": round(closed_won_amount, 2),
        "win_rate": win_rate,
        "win_rate_pct": round(win_rate * 100.0, 2),
        "funnel": funnel,
        "assumptions": ASSUMPTIONS_DOC,
    }


def compute_sales_velocity(
    stages: list[StageInput],
    opportunities: list[OpportunityInput],
) -> dict[str, Any]:
    unique_opps = list({o.id: o for o in opportunities}.values())
    stage_map = {s.id: s for s in stages}

    open_opps: list[OpportunityInput] = []
    won_opps: list[OpportunityInput] = []
    lost_opps: list[OpportunityInput] = []

    for opp in unique_opps:
        st = stage_map.get(opp.stage_id)
        if st and st.is_closed_won:
            won_opps.append(opp)
        elif st and st.is_closed_lost:
            lost_opps.append(opp)
        else:
            open_opps.append(opp)

    open_count = len(open_opps)
    avg_deal_value = (
        round(sum(o.amount for o in open_opps) / open_count, 2)
        if open_count > 0
        else (round(sum(o.amount for o in won_opps) / len(won_opps), 2) if won_opps else 0.0)
    )

    decided = len(won_opps) + len(lost_opps)
    win_rate = (len(won_opps) / decided) if decided > 0 else 0.25

    cycle_days_list: list[float] = []
    for o in won_opps:
        start_dt = _parse_dt(o.created_at)
        end_dt = _parse_dt(o.closed_at) if o.closed_at else datetime.now(timezone.utc)
        days = max(7.0, (end_dt - start_dt).total_seconds() / 86400.0)
        cycle_days_list.append(days)

    avg_cycle_days = round(sum(cycle_days_list) / len(cycle_days_list), 2) if cycle_days_list else 30.0
    daily_velocity = round((open_count * avg_deal_value * win_rate) / avg_cycle_days, 2) if avg_cycle_days > 0 else 0.0
    monthly_velocity = round(daily_velocity * 30.0, 2)

    return {
        "open_qualified_count": open_count,
        "average_deal_value": avg_deal_value,
        "win_rate": round(win_rate, 4),
        "average_sales_cycle_days": avg_cycle_days,
        "daily_velocity": daily_velocity,
        "monthly_velocity": monthly_velocity,
        "quarterly_velocity": round(daily_velocity * 90.0, 2),
        "assumptions": ASSUMPTIONS_DOC,
    }


def compute_forecast(
    stages: list[StageInput],
    opportunities: list[OpportunityInput],
) -> dict[str, Any]:
    unique_opps = list({o.id: o for o in opportunities}.values())
    stage_map = {s.id: s for s in stages}

    by_category: dict[str, float] = {
        "closed": 0.0,
        "commit": 0.0,
        "best_case": 0.0,
        "pipeline": 0.0,
        "omitted": 0.0,
    }
    by_month: dict[str, dict[str, float]] = defaultdict(
        lambda: {"raw": 0.0, "weighted": 0.0, "closed_won": 0.0, "commit": 0.0, "count": 0}
    )
    by_owner: dict[str, dict[str, float]] = defaultdict(
        lambda: {"raw": 0.0, "weighted": 0.0, "closed_won": 0.0, "count": 0}
    )

    total_open_raw = 0.0
    total_weighted = 0.0

    for opp in unique_opps:
        st = stage_map.get(opp.stage_id)
        is_lost = bool(st and st.is_closed_lost)
        is_won = bool(st and st.is_closed_won)
        month_key = (opp.expected_close_date or "2026-12")[:7]
        owner = opp.owner_name or "Unassigned"

        if is_lost or opp.forecast_category == "omitted":
            by_category["omitted"] += opp.amount
            continue

        weighted_val = opp.amount * (opp.probability / 100.0)
        cat = "closed" if is_won else opp.forecast_category
        by_category[cat] = by_category.get(cat, 0.0) + opp.amount

        if not is_won:
            total_open_raw += opp.amount
        total_weighted += opp.amount if is_won else weighted_val

        by_month[month_key]["raw"] += opp.amount
        by_month[month_key]["weighted"] += opp.amount if is_won else weighted_val
        by_month[month_key]["count"] += 1
        if is_won:
            by_month[month_key]["closed_won"] += opp.amount
        elif cat == "commit":
            by_month[month_key]["commit"] += opp.amount

        by_owner[owner]["raw"] += opp.amount
        by_owner[owner]["weighted"] += opp.amount if is_won else weighted_val
        by_owner[owner]["count"] += 1
        if is_won:
            by_owner[owner]["closed_won"] += opp.amount

    commit_plus_closed = by_category["closed"] + by_category["commit"]
    best_case_total = commit_plus_closed + by_category["best_case"]

    return {
        "summary": {
            "closed_won": round(by_category["closed"], 2),
            "commit": round(by_category["commit"], 2),
            "best_case": round(by_category["best_case"], 2),
            "pipeline_early": round(by_category["pipeline"], 2),
            "omitted_or_lost": round(by_category["omitted"], 2),
            "open_pipeline_raw": round(total_open_raw, 2),
            "weighted_forecast": round(total_weighted, 2),
            "commit_and_closed": round(commit_plus_closed, 2),
            "best_case_upside": round(best_case_total, 2),
        },
        "by_month": [
            {
                "month": m,
                "raw": round(v["raw"], 2),
                "weighted": round(v["weighted"], 2),
                "closed_won": round(v["closed_won"], 2),
                "commit": round(v["commit"], 2),
                "count": int(v["count"]),
            }
            for m, v in sorted(by_month.items())
        ],
        "by_owner": [
            {
                "owner": o,
                "raw": round(v["raw"], 2),
                "weighted": round(v["weighted"], 2),
                "closed_won": round(v["closed_won"], 2),
                "count": int(v["count"]),
            }
            for o, v in sorted(by_owner.items(), key=lambda x: x[1]["weighted"], reverse=True)
        ],
        "assumptions": ASSUMPTIONS_DOC,
    }


def compute_lead_priority(leads: list[LeadPriorityInput], now: datetime | None = None) -> dict[str, Any]:
    ref_now = now or datetime.now(timezone.utc)
    source_lifts = {
        "demo_request": 1.0,
        "referral": 0.95,
        "web_lead_capture": 0.85,
        "inbound_web": 0.8,
        "partner": 0.75,
        "webinar": 0.65,
        "manual": 0.5,
        "csv_import": 0.45,
        "outbound": 0.4,
    }

    ranked: list[dict[str, Any]] = []
    for ld in leads:
        if ld.status in ("converted", "disqualified"):
            continue
        created = _parse_dt(ld.created_at)
        age_days = max(0.0, (ref_now - created).total_seconds() / 86400.0)
        recency_decay = max(0.1, round(1.0 / (1.0 + age_days / 14.0), 4))
        src_lift = source_lifts.get(ld.source.lower(), 0.5)
        priority_index = round(0.65 * ld.score + 20.0 * recency_decay + 15.0 * src_lift, 2)
        ranked.append({
            "lead_id": ld.id,
            "name": f"{ld.first_name} {ld.last_name}",
            "email": ld.email,
            "company_name": ld.company_name,
            "status": ld.status,
            "source": ld.source,
            "lead_score": ld.score,
            "score_tier": ld.score_tier,
            "age_days": round(age_days, 1),
            "recency_decay": recency_decay,
            "source_lift": src_lift,
            "priority_index": priority_index,
            "recommended_action": (
                "Immediate outreach (<2h SLA)" if priority_index >= 75 else
                "Schedule discovery call (24h SLA)" if priority_index >= 55 else
                "Nurture cadence"
            ),
        })

    ranked.sort(key=lambda r: r["priority_index"], reverse=True)
    return {
        "total_actionable": len(ranked),
        "prioritized_leads": ranked,
        "assumptions": ASSUMPTIONS_DOC,
    }
