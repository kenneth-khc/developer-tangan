"""The provider port: anything that can turn a prompt into JSON matching a schema.

To add a model that speaks the OpenAI chat-completions API (most clouds do), you need no code:
see app/llm/config.py. For anything else, write a class with this shape and register it:

    class MyProvider:
        name = "my-cloud"
        model = "my-model"
        async def complete_json(self, req: JsonRequest) -> JsonResult: ...

    from app.llm.config import register_provider
    register_provider("my-cloud", lambda client, model: MyProvider(...))
"""

from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from pydantic import BaseModel

ErrorKind = Literal["auth", "rate_limit", "unavailable", "bad_output", "refused", "too_large"]


class LLMError(Exception):
    def __init__(self, message: str, kind: ErrorKind, retry_after: float | None = None):
        super().__init__(message)
        self.kind, self.retry_after = kind, retry_after


@dataclass
class JsonRequest:
    task: str  # "read_job" | "judge_evidence" | "project_ideas"
    system: str
    user: str
    schema: type[BaseModel]
    max_tokens: int = 4096
    temperature: float = 0.0  # 0 for judgements; higher only for creative output (project ideas)
    context: dict[str, Any] = field(default_factory=dict)  # structured inputs, for the mock provider


@dataclass
class JsonResult:
    data: BaseModel
    input_tokens: int = 0
    output_tokens: int = 0


class Provider(Protocol):
    name: str
    model: str

    async def complete_json(self, req: JsonRequest) -> JsonResult: ...
