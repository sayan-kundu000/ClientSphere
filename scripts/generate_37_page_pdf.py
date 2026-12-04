"""Builds and strictly validates the 37-Page ClientSphere Documentation PDF.

Enforces:
- Exactly 37 topics -> 37 pages (1 topic per page, zero spillover)
- Exactly 7 paragraphs per page
- Exactly 17 sentences per paragraph (checked both by list length and punctuation parsing)
- Verified with pypdf page-by-page after creation.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

from pypdf import PdfReader
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph

sys.path.insert(0, str(Path(__file__).parent))
from topics_data_1 import TOPICS_1_TO_10
from topics_data_2 import TOPICS_11_TO_20
from topics_data_3 import TOPICS_21_TO_30
from topics_data_4 import TOPICS_31_TO_37

ROOT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_PDF = ROOT_DIR / "docs" / "ClientSphere_Complete_Documentation.pdf"


def validate_all_topics(topics: list[dict]) -> None:
    assert len(topics) == 37, f"Expected 37 topics, got {len(topics)}"
    expected_nums = list(range(1, 38))
    actual_nums = [t["number"] for t in topics]
    assert actual_nums == expected_nums, f"Topic numbers mismatch: {actual_nums}"

    errors: list[str] = []
    for t in topics:
        num = t["number"]
        paras = t["paragraphs"]
        if len(paras) != 7:
            errors.append(f"Topic {num}: expected 7 paragraphs, got {len(paras)}")
            continue
        for p_idx, sents in enumerate(paras, 1):
            if len(sents) != 17:
                errors.append(f"Topic {num} P{p_idx}: list length is {len(sents)}, expected 17")
            joined = " ".join(s.strip() for s in sents)
            split_sents = [x.strip() for x in re.split(r"(?<=[.!?])\s+", joined) if x.strip()]
            punct_count = joined.count(".") + joined.count("!") + joined.count("?")
            if len(split_sents) != 17 or punct_count != 17:
                errors.append(
                    f"Topic {num} P{p_idx}: split={len(split_sents)}, punct={punct_count} (expected 17/17)"
                )
    if errors:
        raise ValueError("Validation errors:\n" + "\n".join(errors))


def render_pdf(topics: list[dict], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    page_w, page_h = A4  # 595.27 x 841.89 pt
    margin_x = 26
    top_margin = 24
    bottom_margin = 22
    content_w = page_w - 2 * margin_x

    # Palette
    navy = colors.HexColor("#0f172a")
    indigo = colors.HexColor("#4338ca")
    indigo_soft = colors.HexColor("#eef2ff")
    slate_text = colors.HexColor("#1e293b")
    slate_muted = colors.HexColor("#64748b")
    border_col = colors.HexColor("#cbd5e1")

    title_style = ParagraphStyle(
        "TopicTitle",
        fontName="Helvetica-Bold",
        fontSize=12.8,
        leading=15,
        textColor=colors.white,
    )

    body_style = ParagraphStyle(
        "BodyParagraph",
        fontName="Helvetica",
        fontSize=6.95,
        leading=8.1,
        textColor=slate_text,
        alignment=0,
    )

    c = canvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle("ClientSphere Enterprise CRM — Complete 37-Topic Engineering Documentation")
    c.setAuthor("Sayan Sunil Kumar Rita Kundu (@sayan-kundu000)")
    c.setSubject("ClientSphere Architecture, Tech Stack, Assessments 01-15, Incidents & Use Cases")

    for t in topics:
        num = t["number"]
        cat = t["category"]
        title = t["title"]

        # Header banner
        header_h = 46
        header_y = page_h - top_margin - header_h
        c.setFillColor(navy)
        c.roundRect(margin_x, header_y, content_w, header_h, 6, stroke=0, fill=1)

        # Accent pill inside header
        c.setFillColor(indigo)
        pill_text = f"TOPIC {num:02d} OF 37  |  {cat.upper()}"
        pill_w = max(145, len(pill_text) * 5.2 + 16)
        c.roundRect(margin_x + 12, header_y + header_h - 18, pill_w, 13, 3, stroke=0, fill=1)
        c.setFillColor(colors.white)
        c.setFont("Helvetica-Bold", 6.8)
        c.drawString(margin_x + 18, header_y + header_h - 14, pill_text)

        # Topic Title inside header
        tp = Paragraph(title, title_style)
        tw, th = tp.wrap(content_w - 24, 28)
        tp.drawOn(c, margin_x + 12, header_y + (header_h - 20 - th) / 2 + 2)

        # Draw 7 paragraphs inside content frame
        cursor_y = header_y - 8
        avail_bottom = bottom_margin + 16
        total_avail = cursor_y - avail_bottom

        # Pre-wrap all 7 paragraphs to verify zero spillover and compute balanced gap
        wrapped_paras = []
        sum_h = 0.0
        for sents in t["paragraphs"]:
            text = " ".join(s.strip() for s in sents)
            p = Paragraph(text, body_style)
            _, ph = p.wrap(content_w - 14, total_avail)
            wrapped_paras.append((p, ph))
            sum_h += ph

        # Card padding (3.2pt top + 3.2pt bottom per paragraph box)
        box_pad_v = 3.2
        boxes_h = sum_h + 7 * (2 * box_pad_v)
        remaining = total_avail - boxes_h
        if remaining < 0:
            raise RuntimeError(
                f"Topic {num} overflowed single A4 page by {-remaining:.1f}pt! "
                f"(boxes_h={boxes_h:.1f}, avail={total_avail:.1f})"
            )
        gap = min(6.5, remaining / 6.0)

        for idx, (p, ph) in enumerate(wrapped_paras, 1):
            box_h = ph + 2 * box_pad_v
            box_y = cursor_y - box_h

            # Subtle alternating card tint for clear paragraph visual separation
            c.setFillColor(indigo_soft if idx % 2 == 1 else colors.HexColor("#f8fafc"))
            c.setStrokeColor(border_col)
            c.setLineWidth(0.5)
            c.roundRect(margin_x, box_y, content_w, box_h, 4, stroke=1, fill=1)

            # Left accent bar
            c.setFillColor(indigo if idx % 2 == 1 else colors.HexColor("#64748b"))
            c.rect(margin_x, box_y + 2, 2.5, box_h - 4, stroke=0, fill=1)

            p.drawOn(c, margin_x + 9, box_y + box_pad_v)
            cursor_y = box_y - gap

        # Footer
        c.setStrokeColor(border_col)
        c.setLineWidth(0.5)
        c.line(margin_x, bottom_margin + 12, page_w - margin_x, bottom_margin + 12)
        c.setFillColor(slate_muted)
        c.setFont("Helvetica", 7.2)
        c.drawString(
            margin_x,
            bottom_margin + 2,
            f"ClientSphere Enterprise CRM Documentation  |  Topic {num}: {title}",
        )
        c.drawRightString(
            page_w - margin_x,
            bottom_margin + 2,
            f"Page {num} of 37  (7 Paragraphs x 17 Sentences)",
        )

        c.showPage()

    c.save()


def verify_generated_pdf(pdf_path: Path) -> None:
    reader = PdfReader(str(pdf_path))
    assert len(reader.pages) == 37, f"Expected 37 pages in PDF, found {len(reader.pages)}"
    for i, page in enumerate(reader.pages, 1):
        txt = page.extract_text() or ""
        assert f"Page {i} of 37" in txt, f"Page {i} missing footer marker"
        assert f"TOPIC {i:02d} OF 37" in txt, f"Page {i} missing header marker"
    print(f"PDF VERIFIED OK: {pdf_path} -> {len(reader.pages)} pages, 259 paragraphs, 4403 sentences.")


def main() -> None:
    all_topics = TOPICS_1_TO_10 + TOPICS_11_TO_20 + TOPICS_21_TO_30 + TOPICS_31_TO_37
    validate_all_topics(all_topics)
    render_pdf(all_topics, OUTPUT_PDF)
    verify_generated_pdf(OUTPUT_PDF)


if __name__ == "__main__":
    main()
