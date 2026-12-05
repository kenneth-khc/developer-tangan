"""Keyword niche classifier (from the old backend's Explore-map module). Used to snap the job's niche to one of
the seeded niches (pipeline.grounding.snap_niche) and to pick demo postings."""

import re

NICHE_KEYWORDS = {
    "AI / Machine learning": (
        r"machine learning|\bml\b|\bai\b|data scien|deep learning|computer vision|\bnlp\b|\bllm|mlops"
    ),
    "Cybersecurity": r"secur|cyber|\bsoc\b|penetration|pentest|\bsiem\b|\bgrc\b|infosec",
    "Cloud / DevOps": r"devops|cloud|\bsre\b|site reliability|kubernetes|platform engineer|\baws\b|azure|\bgcp\b",
    "Data engineering": r"data engineer|\betl\b|analytics engineer|\bbi\b|data platform|data warehouse|big data",
    "Game development": r"\bgame|unity|unreal|gameplay",
    "Web development": r"front.?end|back.?end|full.?stack|web dev|react|angular|\bvue|node|php|laravel|wordpress",
}


def classify_niche(title: str, description: str = "") -> str | None:
    for text in (title, description[:400]):
        lowered = (text or "").lower()
        for niche, pattern in NICHE_KEYWORDS.items():
            if re.search(pattern, lowered):
                return niche
    return None
