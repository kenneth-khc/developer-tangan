"""Hugging Face parser, using the public Hub API (no key needed).

Models, datasets and Spaces (demo apps) carry structured tags: the framework
(pytorch, transformers…) and the task (text-generation, image-classification…).
"""

import asyncio
import math
import re
from datetime import datetime, timezone

import httpx

from app.models import Project, SourceProfile
from app.parsers import ParserError, add_evidence, get_json, handle_from
from app.skills import canonical

API = "https://huggingface.co/api"
RESERVED = {"models", "datasets", "spaces", "docs", "blog", "papers", "settings", "login", "join", "pricing",
            "learn", "posts", "organizations", "collections", "tasks", "enterprise"}
PROFILE_URL = re.compile(r"huggingface\.co/(?!(?:" + "|".join(RESERVED) + r")\b)([\w.-]+)")
HANDLE = re.compile(r"[\w.-]{2,96}")

TASKS = {  # pipeline / task tag → skill
    "text-generation": "LLMs", "text2text-generation": "NLP", "fill-mask": "NLP", "text-classification": "NLP",
    "token-classification": "NLP", "question-answering": "NLP", "summarization": "NLP", "translation": "NLP",
    "sentence-similarity": "NLP", "feature-extraction": "NLP", "zero-shot-classification": "NLP",
    "image-classification": "Computer Vision", "object-detection": "Computer Vision",
    "image-segmentation": "Computer Vision", "image-to-text": "Computer Vision", "text-to-image": "Computer Vision",
    "depth-estimation": "Computer Vision", "image-text-to-text": "Computer Vision", "video-classification": "Computer Vision",
    "automatic-speech-recognition": "Deep Learning", "text-to-speech": "Deep Learning", "audio-classification": "Deep Learning",
    "reinforcement-learning": "Reinforcement Learning", "tabular-classification": "Machine Learning",
    "tabular-regression": "Machine Learning",
}
LIBRARIES = {"transformers": "Hugging Face", "pytorch": "PyTorch", "tf": "TensorFlow", "tensorflow": "TensorFlow",
             "jax": "JAX", "keras": "Keras", "sklearn": "scikit-learn", "scikit-learn": "scikit-learn",
             "diffusers": "Deep Learning", "sentence-transformers": "NLP", "peft": "LLMs", "gguf": "LLMs",
             "onnx": "MLOps", "xgboost": "Gradient Boosting", "lightgbm": "Gradient Boosting"}
SDKS = {"gradio": "Python", "streamlit": "Python", "docker": "Docker", "static": "HTML"}


def item_weight(downloads: int, likes: int) -> float:
    return 0.5 + 0.2 * min(1, math.log10(downloads + 1) / 4) + 0.3 * min(1, math.log10(likes + 1) / 2)


def item_skills(item: dict, sdk: str | None = None) -> set[str]:
    skills: set[str] = set()
    for tag in item.get("tags", []) + [item.get("library_name") or "", item.get("pipeline_tag") or ""]:
        tag = tag.removeprefix("task_categories:")
        if tag in TASKS:
            skills.add(TASKS[tag])
        elif tag in LIBRARIES:
            skills.add(LIBRARIES[tag])
    if sdk in SDKS:
        skills.add(SDKS[sdk])
    return skills


class HuggingFaceParser:
    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def parse(self, value: str) -> SourceProfile:
        user = handle_from(value, PROFILE_URL, HANDLE, "Hugging Face", "https://huggingface.co/julien-c")
        params = {"author": user, "limit": 100}
        overview, models, datasets, spaces = await asyncio.gather(
            get_json(self.client, f"{API}/users/{user}/overview", "Hugging Face", allow_404=True),
            get_json(self.client, f"{API}/models", "Hugging Face", params={**params, "sort": "downloads"}),
            get_json(self.client, f"{API}/datasets", "Hugging Face", params={**params, "sort": "downloads"}),
            get_json(self.client, f"{API}/spaces", "Hugging Face", params={**params, "sort": "likes"}),
        )
        if overview is None and not (models or datasets or spaces):
            raise ParserError(f"Hugging Face user {user} not found", 404)

        out = SourceProfile(source="huggingface", identifier=user)
        items = ([("model", m, "") for m in models[:30]] + [("Space", s, "spaces/") for s in spaces[:20]]
                 + [("dataset", d, "datasets/") for d in datasets[:20]])
        projects = []
        for kind_name, item, prefix in items:
            name = item.get("id", "").split("/")[-1]
            likes, downloads = item.get("likes", 0), item.get("downloads", 0)
            w = item_weight(downloads, likes) * (0.8 if kind_name == "dataset" else 1.0)
            skills = item_skills(item, item.get("sdk"))
            label = f"{kind_name} {name}" + (f" ({likes}♥)" if likes else "")
            url = f"https://huggingface.co/{prefix}{item.get('id')}"
            for skill in skills:
                add_evidence(out.skills, skill, "huggingface", "project" if kind_name == "dataset" else "code",
                             f"Hugging Face {label}", w, url=url, location=f"Hugging Face {kind_name} {name}")
            projects.append((likes * 10 + math.log10(downloads + 1), Project(
                name=f"{name} ({kind_name})", source="huggingface", url=url,
                skills=sorted(skills), stars=likes, last_updated=item.get("lastModified"))))
        if models or spaces:
            add_evidence(out.skills, "Hugging Face", "huggingface", "code",
                         f"published {len(models)} models and {len(spaces)} Spaces on Hugging Face", 0.7,
                         url=f"https://huggingface.co/{user}", location="Hugging Face profile")

        out.projects = [p for _, p in sorted(projects, key=lambda x: -x[0])[:10]]
        ov = overview or {}
        out.stats = {
            "models": ov.get("numModels", len(models)), "datasets": ov.get("numDatasets", len(datasets)),
            "spaces": ov.get("numSpaces", len(spaces)), "papers": ov.get("numPapers", 0),
            "total_downloads": sum(m.get("downloads", 0) for m in models),
            "total_likes": sum(x.get("likes", 0) for x in models + datasets + spaces),
        }
        if ov.get("numPapers"):
            add_evidence(out.skills, "Research", "huggingface", "project",
                         f"{ov['numPapers']} papers linked on Hugging Face", min(0.9, 0.5 + 0.1 * ov["numPapers"]),
                         url=f"https://huggingface.co/{user}", location="Hugging Face profile")
        out.links["huggingface"] = f"https://huggingface.co/{user}"
        if not (models or datasets or spaces):
            out.warnings.append("No public models, datasets or Spaces on Hugging Face")
        return out
