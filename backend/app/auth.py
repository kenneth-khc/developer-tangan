"""Accounts for the DeveloperTangan frontend: email + password login, and each user's saved profile links.

- Log in or sign up to get a token; send it as `Authorization: Bearer <token>`. Tokens are random and opaque; only
  their SHA-256 is stored. They expire after AUTH_TOKEN_HOURS.
- Passwords are hashed with scrypt (stdlib), never stored or logged in plain text.
- Accounts live in the same SQLite file as analyses. On Render's free plan that's /tmp, so a restart, redeploy or
  wake from sleep deletes every account: on a 401 the frontend should drop its token and ask the user to log in.
- Links are saved explicitly (PUT /api/me/links) and automatically by POST /api/analyze when a valid token is sent.
- Account emails and names never reach the analysis pipeline or a model.
"""

import asyncio
import hashlib
import hmac
import re
import secrets
import time
import uuid
from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from app.scrapers.base import host_matches, host_of
from app.scrapers.registry import HOSTS, URL_RE, is_blocked

router = APIRouter(prefix="/api", tags=["auth"])
bearer = HTTPBearer(auto_error=False, description="The token from /api/auth/signup or /api/auth/login")
Credentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]

LINKS_PER_USER = 20
MIN_PASSWORD, MAX_PASSWORD = 8, 128
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_FAILURES, FAILURE_WINDOW = 5, 15 * 60  # failed logins per email before a 429, and the window in seconds
SCRYPT = {"n": 2**14, "r": 8, "p": 1}

_failures: dict[str, deque[float]] = defaultdict(deque)


# ---------- passwords and tokens ----------


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **SCRYPT)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, salt, digest = stored.split("$")
    except ValueError:
        return False
    if scheme != "scrypt":
        return False
    candidate = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), **SCRYPT)
    return hmac.compare_digest(candidate.hex(), digest)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------- links ----------


def platform_of(url: str) -> str:
    host = host_of(url)
    if host_matches(host, ("leetcode.com",)):
        return "leetcode"
    return next((key for key, h in HOSTS.items() if host_matches(host, (h,))), "other")


def usable_links(lines: list[str]) -> list[tuple[str, str]]:
    """(url, platform) for each line that is a readable link, deduplicated in order. Others are skipped."""
    urls = dict.fromkeys(line.strip() for line in lines if line.strip())
    return [(url, platform_of(url)) for url in urls if URL_RE.match(url) and not is_blocked(url)]


# ---------- request / response models ----------


class SignupIn(BaseModel):
    email: str = Field(max_length=254, examples=["aisyah@example.com"])
    password: str = Field(description=f"{MIN_PASSWORD}–{MAX_PASSWORD} characters", examples=["correct horse 42"])
    name: str | None = Field(None, max_length=80, examples=["Aisyah Rahman"])


class LoginIn(BaseModel):
    email: str = Field(max_length=254, examples=["aisyah@example.com"])
    password: str = Field(max_length=MAX_PASSWORD, examples=["correct horse 42"])


class UserOut(BaseModel):
    id: str
    email: str
    name: str | None = None


class AuthOut(BaseModel):
    token: str = Field(description="Send as `Authorization: Bearer <token>`")
    user: UserOut


class LinkOut(BaseModel):
    url: str
    platform: str = Field(description="github, gitlab, stackoverflow, codeforces, huggingface, kaggle, leetcode "
                                      "or other")
    added_at: float = Field(description="Unix time the link was first saved")
    last_used_at: float = Field(description="Unix time it was last saved or used in an analysis")


class LinksIn(BaseModel):
    links: list[str] = Field(examples=[["https://github.com/aisyah-dev", "https://www.kaggle.com/aisyahr"]])


class LinksOut(BaseModel):
    links: list[LinkOut]


class MeOut(BaseModel):
    user: UserOut
    links: list[LinkOut]


# ---------- dependencies ----------


@dataclass
class Session:
    user: dict[str, Any]
    token_hash: str


def _session(request: Request, credentials: HTTPAuthorizationCredentials | None) -> Session | None:
    if credentials is None or not credentials.credentials:
        return None
    hashed = token_hash(credentials.credentials)
    user = request.app.state.db.user_for_token(hashed)
    return Session(user, hashed) if user else None


def current_session(request: Request, credentials: Credentials) -> Session:
    """The logged-in user; 401 when the token is missing, unknown or expired (or the server restarted)."""
    session = _session(request, credentials)
    if session is None:
        raise HTTPException(401, "Log in again.", headers={"WWW-Authenticate": "Bearer"})
    return session


def optional_session(request: Request, credentials: Credentials) -> Session | None:
    """The logged-in user, or None: a bad token never blocks an anonymous request."""
    return _session(request, credentials)


CurrentSession = Annotated[Session, Depends(current_session)]
OptionalSession = Annotated[Session | None, Depends(optional_session)]


def _user_out(user: dict[str, Any]) -> UserOut:
    return UserOut(id=user["id"], email=user["email"], name=user["name"])


def _links_out(request: Request, user_id: str) -> list[LinkOut]:
    return [LinkOut(**link) for link in request.app.state.db.get_links(user_id)]


def _issue_token(request: Request, user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    request.app.state.db.add_token(token_hash(token), user_id, request.app.state.settings.auth_token_hours)
    return token


def _normal_email(email: str) -> str:
    return email.strip().lower()


# ---------- routes ----------


@router.post("/auth/signup", status_code=201, response_model=AuthOut, summary="Create an account and log in",
             responses={409: {"description": "An account with this email already exists"}})
async def signup(body: SignupIn, request: Request) -> AuthOut:
    email = _normal_email(body.email)
    if not EMAIL_RE.match(email):
        raise HTTPException(422, "Enter a valid email address.")
    if not MIN_PASSWORD <= len(body.password) <= MAX_PASSWORD:
        raise HTTPException(422, f"Use a password of {MIN_PASSWORD} to {MAX_PASSWORD} characters.")
    name = (body.name or "").strip() or None
    user_id = uuid.uuid4().hex
    password_hash = await asyncio.to_thread(hash_password, body.password)
    if not request.app.state.db.create_user(user_id, email, name, password_hash):
        raise HTTPException(409, "An account with this email already exists. Log in instead.")
    user = {"id": user_id, "email": email, "name": name}
    return AuthOut(token=_issue_token(request, user_id), user=_user_out(user))


@router.post("/auth/login", response_model=AuthOut, summary="Log in with email and password",
             responses={401: {"description": "Wrong email or password"},
                        429: {"description": "Too many failed attempts for this email"}})
async def login(body: LoginIn, request: Request) -> AuthOut:
    email = _normal_email(body.email)
    failures = _failures[email]
    now = time.time()
    while failures and failures[0] < now - FAILURE_WINDOW:
        failures.popleft()
    if len(failures) >= MAX_FAILURES:
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")
    user = request.app.state.db.get_user_by_email(email)
    if user is None or not await asyncio.to_thread(verify_password, body.password, user["password_hash"]):
        failures.append(now)
        raise HTTPException(401, "Email or password is incorrect.")
    _failures.pop(email, None)
    return AuthOut(token=_issue_token(request, user["id"]), user=_user_out(user))


@router.post("/auth/logout", status_code=204, summary="Log out (ends this token)")
async def logout(request: Request, session: CurrentSession) -> Response:
    request.app.state.db.delete_token(session.token_hash)
    return Response(status_code=204)


@router.get("/me", response_model=MeOut, summary="The logged-in user and their saved links")
async def me(request: Request, session: CurrentSession) -> MeOut:
    return MeOut(user=_user_out(session.user), links=_links_out(request, session.user["id"]))


@router.get("/me/links", response_model=LinksOut, summary="Your saved profile links, most recently used first")
async def get_links(request: Request, session: CurrentSession) -> LinksOut:
    return LinksOut(links=_links_out(request, session.user["id"]))


@router.put("/me/links", response_model=LinksOut, summary="Replace your saved profile links",
            description=f"Replaces the whole list (send [] to clear it). At most {LINKS_PER_USER} links; each must be "
                        "an http(s) link and not LinkedIn, Indeed or JobStreet. Duplicates are merged.")
async def put_links(body: LinksIn, request: Request, session: CurrentSession) -> LinksOut:
    lines = list(dict.fromkeys(line.strip() for line in body.links if line.strip()))
    if len(lines) > LINKS_PER_USER:
        raise HTTPException(422, f"Save at most {LINKS_PER_USER} links.")
    for url in lines:
        if not URL_RE.match(url):
            raise HTTPException(422, f"“{url[:80]}” isn't a link. Links start with https://")
        if is_blocked(url):
            raise HTTPException(422, f"{host_of(url)} links can't be read (LinkedIn, Indeed and JobStreet forbid it).")
    request.app.state.db.replace_links(session.user["id"], usable_links(lines))
    return LinksOut(links=_links_out(request, session.user["id"]))
