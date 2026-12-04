"""Performance & correctness benchmark for Python CSV lead processing and scoring (Assessment 05)."""

from __future__ import annotations

import time
from app.scoring import analyze_csv_import


def generate_synthetic_csv(n_rows: int) -> str:
    lines = ["first_name,last_name,email,phone,company_name,job_title,source,consent_marketing"]
    titles = ["VP Sales", "Director of Operations", "Engineering Manager", "CTO", "Account Executive"]
    sources = ["demo_request", "web_lead_capture", "referral", "webinar", "csv_import"]
    for i in range(n_rows):
        dup_offset = i - 50 if i % 25 == 0 and i >= 50 else i
        email = f"lead.{dup_offset}@enterprise-{dup_offset % 100}.com"
        if i % 40 == 13:
            email = "invalid-email-format"
        phone = f"+1 (415) 555-{1000 + (dup_offset % 8999)}"
        lines.append(
            f"First{i},Last{i},{email},{phone},Enterprise Corp {dup_offset % 100},"
            f"{titles[i % len(titles)]},{sources[i % len(sources)]},true"
        )
    return "\n".join(lines)


def main() -> None:
    for count in (500, 2000):
        csv_text = generate_synthetic_csv(count)
        t0 = time.perf_counter()
        report = analyze_csv_import(csv_text, existing_leads=[])
        elapsed_ms = (time.perf_counter() - t0) * 1000
        rows_per_sec = round(count / (elapsed_ms / 1000), 1)
        print(
            f"rows={count} elapsed_ms={elapsed_ms:.2f} throughput={rows_per_sec}/s "
            f"valid={report['valid_count']} invalid={report['invalid_count']} "
            f"dups={report['duplicate_candidate_count']}"
        )


if __name__ == "__main__":
    main()
