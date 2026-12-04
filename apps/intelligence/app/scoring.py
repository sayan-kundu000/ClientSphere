"""Lead normalization, duplicate candidate detection, validation reporting, and explainable lead scoring."""

from __future__ import annotations

import csv
import io
import re
from difflib import SequenceMatcher
from typing import Any

from pydantic import BaseModel, Field

FREE_EMAIL_DOMAINS = {
    "gmail.com",
    "yahoo.com",
    "hotmail.com",
    "outlook.com",
    "aol.com",
    "icloud.com",
    "protonmail.com",
    "mail.com",
}

DISPOSABLE_EMAIL_DOMAINS = {
    "mailinator.com",
    "tempmail.com",
    "guerrillamail.com",
    "throwaway.email",
    "10minutemail.com",
    "yopmail.com",
}

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$")


class ScoringWeights(BaseModel):
    seniority_weight: int = Field(default=25, ge=0, le=50)
    corporate_domain_weight: int = Field(default=20, ge=0, le=40)
    source_intent_weight: int = Field(default=25, ge=0, le=50)
    completeness_weight: int = Field(default=15, ge=0, le=30)
    consent_and_company_fit_weight: int = Field(default=15, ge=0, le=30)


class ScoreFactor(BaseModel):
    factor: str
    raw_value: str
    weight: int
    points: int
    explanation: str


class LeadScoreResult(BaseModel):
    score: int
    tier: str
    factors: list[ScoreFactor]


class LeadInput(BaseModel):
    first_name: str = ""
    last_name: str = ""
    email: str = ""
    phone: str | None = None
    company_name: str = ""
    job_title: str | None = None
    source: str = "manual"
    consent_marketing: bool = True
    company_size: int | None = None


def normalize_email(raw: str | None) -> str:
    if not raw:
        return ""
    cleaned = raw.strip().lower()
    if "@" not in cleaned:
        return cleaned
    local, domain = cleaned.split("@", 1)
    if domain in ("gmail.com", "googlemail.com"):
        local = local.split("+", 1)[0].replace(".", "")
        domain = "gmail.com"
    return f"{local}@{domain}"


def normalize_phone(raw: str | None) -> str:
    if not raw:
        return ""
    digits = re.sub(r"\D+", "", raw)
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    if digits:
        return f"+{digits}"
    return ""


def normalize_company(raw: str | None) -> str:
    if not raw:
        return ""
    s = raw.strip().lower()
    s = re.sub(r"[,.]", " ", s)
    s = re.sub(r"\b(inc|incorporated|llc|ltd|limited|corp|corporation|co|plc|gmbh)\b", "", s)
    return re.sub(r"\s+", " ", s).strip()


def build_dedup_key(email: str, phone: str, company: str) -> str:
    ne = normalize_email(email)
    if ne and "@" in ne:
        return f"email:{ne}"
    np = normalize_phone(phone)
    nc = normalize_company(company)
    if np:
        return f"phone:{np}|{nc}"
    return f"company:{nc}"


def score_lead(lead: LeadInput, weights: ScoringWeights | None = None) -> LeadScoreResult:
    w = weights or ScoringWeights()
    factors: list[ScoreFactor] = []

    # 1. Job title seniority
    title = (lead.job_title or "").strip().lower()
    if any(k in title for k in ("chief", "ceo", "cto", "cfo", "cro", "vp", "vice president", "founder", "svp", "evp")):
        pts = w.seniority_weight
        desc = "Executive / C-Suite / VP decision maker"
    elif any(k in title for k in ("director", "head of", "principal", "lead")):
        pts = round(w.seniority_weight * 0.8)
        desc = "Director or departmental leader"
    elif any(k in title for k in ("manager", "architect", "owner", "supervisor")):
        pts = round(w.seniority_weight * 0.55)
        desc = "Team manager or technical owner"
    elif title:
        pts = round(w.seniority_weight * 0.25)
        desc = "Individual contributor role"
    else:
        pts = 0
        desc = "No job title provided"
    factors.append(ScoreFactor(
        factor="job_seniority",
        raw_value=lead.job_title or "missing",
        weight=w.seniority_weight,
        points=pts,
        explanation=desc,
    ))

    # 2. Corporate email domain quality
    norm_email = normalize_email(lead.email)
    domain = norm_email.split("@", 1)[1] if "@" in norm_email else ""
    if not domain or not EMAIL_REGEX.match(norm_email):
        pts = 0
        desc = "Invalid or missing email domain"
    elif domain in DISPOSABLE_EMAIL_DOMAINS:
        pts = 0
        desc = "Disposable domain flagged as zero-trust"
    elif domain in FREE_EMAIL_DOMAINS:
        pts = round(w.corporate_domain_weight * 0.25)
        desc = f"Free webmail domain ({domain})"
    else:
        pts = w.corporate_domain_weight
        desc = f"Verified corporate domain ({domain})"
    factors.append(ScoreFactor(
        factor="domain_quality",
        raw_value=domain or "invalid",
        weight=w.corporate_domain_weight,
        points=pts,
        explanation=desc,
    ))

    # 3. Acquisition source intent
    src = (lead.source or "manual").strip().lower()
    source_scores = {
        "demo_request": 1.0,
        "web_lead_capture": 0.9,
        "referral": 0.95,
        "partner": 0.85,
        "inbound_web": 0.8,
        "webinar": 0.65,
        "manual": 0.5,
        "csv_import": 0.45,
        "outbound": 0.4,
    }
    ratio = source_scores.get(src, 0.5)
    pts = round(w.source_intent_weight * ratio)
    factors.append(ScoreFactor(
        factor="source_intent",
        raw_value=src,
        weight=w.source_intent_weight,
        points=pts,
        explanation=f"Channel intent multiplier {int(ratio * 100)}% for '{src}'",
    ))

    # 4. Profile completeness
    fields_present = sum([
        bool(lead.first_name.strip()),
        bool(lead.last_name.strip()),
        bool(norm_email and EMAIL_REGEX.match(norm_email)),
        bool(normalize_phone(lead.phone)),
        bool(lead.company_name.strip()),
        bool((lead.job_title or "").strip()),
    ])
    pts = round(w.completeness_weight * (fields_present / 6.0))
    factors.append(ScoreFactor(
        factor="profile_completeness",
        raw_value=f"{fields_present}/6 fields",
        weight=w.completeness_weight,
        points=pts,
        explanation=f"{fields_present} of 6 core qualification fields populated",
    ))

    # 5. Marketing consent & company fit
    fit_ratio = 0.0
    if lead.consent_marketing:
        fit_ratio += 0.6
    if lead.company_size and lead.company_size >= 100:
        fit_ratio += 0.4
    elif lead.company_name.strip():
        fit_ratio += 0.25
    fit_ratio = min(1.0, fit_ratio)
    pts = round(w.consent_and_company_fit_weight * fit_ratio)
    factors.append(ScoreFactor(
        factor="consent_and_fit",
        raw_value=f"consent={lead.consent_marketing}, size={lead.company_size or 'unknown'}",
        weight=w.consent_and_company_fit_weight,
        points=pts,
        explanation="Opt-in consent status and target account size fit",
    ))

    total = max(0, min(100, sum(f.points for f in factors)))
    tier = "hot" if total >= 70 else ("warm" if total >= 45 else "cold")
    return LeadScoreResult(score=total, tier=tier, factors=factors)


def _name_similarity(a: str, b: str) -> float:
    return SequenceMatcher(None, a.strip().lower(), b.strip().lower()).ratio()


def analyze_csv_import(
    csv_content: str,
    existing_leads: list[dict[str, Any]] | None = None,
    weights: ScoringWeights | None = None,
) -> dict[str, Any]:
    existing = existing_leads or []
    reader = csv.DictReader(io.StringIO(csv_content.strip()))
    if not reader.fieldnames:
        return {
            "total_rows": 0,
            "valid_count": 0,
            "invalid_count": 0,
            "duplicate_candidate_count": 0,
            "normalized_rows": [],
            "invalid_rows": [{"row_number": 0, "errors": ["CSV header row is missing or empty"], "raw": {}}],
            "duplicate_candidates": [],
        }

    # Build lookup structures for existing DB rows
    existing_by_email: dict[str, dict[str, Any]] = {}
    existing_by_phone: dict[str, dict[str, Any]] = {}
    for ex in existing:
        ne = normalize_email(ex.get("email"))
        np = normalize_phone(ex.get("phone"))
        if ne:
            existing_by_email[ne] = ex
        if np:
            existing_by_phone[np] = ex

    normalized_rows: list[dict[str, Any]] = []
    invalid_rows: list[dict[str, Any]] = []
    duplicate_candidates: list[dict[str, Any]] = []
    seen_batch_emails: dict[str, int] = {}
    seen_batch_phones: dict[str, int] = {}

    total_rows = 0
    for idx, raw_row in enumerate(reader, start=1):
        total_rows += 1
        row = {str(k).strip().lower(): (v.strip() if isinstance(v, str) else "") for k, v in raw_row.items() if k is not None}

        first_name = row.get("first_name") or row.get("firstname") or ""
        last_name = row.get("last_name") or row.get("lastname") or ""
        email_raw = row.get("email") or ""
        phone_raw = row.get("phone") or ""
        company_raw = row.get("company_name") or row.get("company") or ""
        job_title = row.get("job_title") or row.get("title") or ""
        source = row.get("source") or "csv_import"
        consent_str = (row.get("consent_marketing") or row.get("consent") or "true").lower()
        consent_marketing = consent_str not in ("false", "0", "no", "n")

        errors: list[str] = []
        warnings: list[str] = []
        norm_email = normalize_email(email_raw)
        norm_phone = normalize_phone(phone_raw)
        norm_company = normalize_company(company_raw)

        if not first_name:
            errors.append("first_name is required")
        if not last_name:
            errors.append("last_name is required")
        if not norm_email or not EMAIL_REGEX.match(norm_email):
            errors.append(f"invalid email address: '{email_raw}'")
        else:
            dom = norm_email.split("@", 1)[1]
            if dom in DISPOSABLE_EMAIL_DOMAINS:
                errors.append(f"disposable email domain rejected: '{dom}'")
        if not company_raw:
            errors.append("company_name is required")
        if phone_raw and len(re.sub(r"\D+", "", phone_raw)) < 7:
            warnings.append("phone number has fewer than 7 digits and was cleared")
            norm_phone = ""

        if errors:
            invalid_rows.append({"row_number": idx, "errors": errors, "raw": raw_row})
            continue

        scored = score_lead(
            LeadInput(
                first_name=first_name,
                last_name=last_name,
                email=norm_email,
                phone=norm_phone,
                company_name=company_raw,
                job_title=job_title,
                source=source,
                consent_marketing=consent_marketing,
            ),
            weights=weights,
        )

        # Duplicate detection against existing database records
        matched_target: str | None = None
        match_reasons: list[str] = []
        confidence = 0.0

        if norm_email in existing_by_email:
            matched_target = str(existing_by_email[norm_email].get("id"))
            match_reasons.append("Exact normalized email match in CRM database")
            confidence = 0.99
        elif norm_phone and norm_phone in existing_by_phone:
            matched_target = str(existing_by_phone[norm_phone].get("id"))
            match_reasons.append("Exact normalized phone match in CRM database")
            confidence = 0.92
        else:
            full_name = f"{first_name} {last_name}"
            for ex in existing:
                ex_name = f"{ex.get('first_name', '')} {ex.get('last_name', '')}"
                ex_comp = normalize_company(ex.get("company_name", ""))
                name_sim = _name_similarity(full_name, ex_name)
                comp_sim = _name_similarity(norm_company, ex_comp) if norm_company and ex_comp else 0.0
                if name_sim >= 0.86 and comp_sim >= 0.80:
                    matched_target = str(ex.get("id"))
                    match_reasons.append(
                        f"Fuzzy name+company similarity ({name_sim:.2f} name, {comp_sim:.2f} company)"
                    )
                    confidence = round((name_sim * 0.6 + comp_sim * 0.4), 3)
                    break

        # Also detect intra-CSV duplicates
        if norm_email in seen_batch_emails:
            match_reasons.append(f"Duplicate email within CSV (first seen at row {seen_batch_emails[norm_email]})")
            confidence = max(confidence, 0.98)
        else:
            seen_batch_emails[norm_email] = idx

        if norm_phone and norm_phone in seen_batch_phones:
            match_reasons.append(f"Duplicate phone within CSV (first seen at row {seen_batch_phones[norm_phone]})")
            confidence = max(confidence, 0.90)
        elif norm_phone:
            seen_batch_phones[norm_phone] = idx

        if match_reasons:
            duplicate_candidates.append({
                "row_number": idx,
                "email": norm_email,
                "full_name": f"{first_name} {last_name}",
                "company_name": company_raw,
                "existing_lead_id": matched_target,
                "confidence_score": confidence,
                "match_reasons": match_reasons,
            })

        normalized_rows.append({
            "row_number": idx,
            "first_name": first_name,
            "last_name": last_name,
            "email": email_raw.strip(),
            "normalized_email": norm_email,
            "phone": phone_raw or None,
            "normalized_phone": norm_phone or None,
            "company_name": company_raw,
            "normalized_company": norm_company,
            "job_title": job_title or None,
            "source": source,
            "consent_marketing": consent_marketing,
            "dedup_key": build_dedup_key(norm_email, norm_phone, company_raw),
            "score": scored.score,
            "score_tier": scored.tier,
            "score_factors": [f.model_dump() for f in scored.factors],
            "warnings": warnings,
            "is_duplicate_candidate": bool(match_reasons),
        })

    return {
        "total_rows": total_rows,
        "valid_count": len(normalized_rows),
        "invalid_count": len(invalid_rows),
        "duplicate_candidate_count": len(duplicate_candidates),
        "normalized_rows": normalized_rows,
        "invalid_rows": invalid_rows,
        "duplicate_candidates": duplicate_candidates,
    }
