"""Accounts (app/auth.py): email + password login with bearer tokens, and each user's saved profile links."""

import uuid

import pytest
from conftest import allow_all, mock_github
from fastapi.testclient import TestClient
from test_api_frontend import wait

from app.auth import (
    LINKS_PER_USER,
    MAX_FAILURES,
    hash_password,
    token_hash,
    verify_password,
)
from app.main import app

PASSWORD = "correct horse 42"


@pytest.fixture
def client(fake_llm, respx_mock):
    respx_mock.route(host="testserver").pass_through()
    with TestClient(app) as test_client:
        pipeline = app.state.pipeline
        pipeline.llm, pipeline.check_url = fake_llm, allow_all
        yield test_client


def new_email() -> str:  # the app's database outlives a test, so every test uses its own accounts
    return f"user-{uuid.uuid4().hex[:10]}@example.com"


def signup(client, email: str | None = None, **extra) -> tuple[str, dict]:
    response = client.post("/api/auth/signup", json={"email": email or new_email(), "password": PASSWORD, **extra})
    assert response.status_code == 201, response.text
    body = response.json()
    return body["token"], body["user"]


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_password_hashing():
    stored = hash_password(PASSWORD)
    assert PASSWORD not in stored and stored.startswith("scrypt$")
    assert stored != hash_password(PASSWORD)  # salted
    assert verify_password(PASSWORD, stored)
    assert not verify_password("wrong password", stored)
    assert not verify_password(PASSWORD, "not-a-hash")


def test_signup_me_logout(client):
    token, user = signup(client, name="  Aisyah  ")
    assert user["name"] == "Aisyah" and user["id"]
    me = client.get("/api/me", headers=auth(token)).json()
    assert me == {"user": user, "links": []}

    stored = app.state.db.get_user_by_email(user["email"])
    assert PASSWORD not in stored["password_hash"]
    assert app.state.db.user_for_token(token_hash(token)) is not None
    assert app.state.db.user_for_token(token) is None  # only the token's hash is stored

    assert client.post("/api/auth/logout", headers=auth(token)).status_code == 204
    after = client.get("/api/me", headers=auth(token))
    assert after.status_code == 401
    assert after.json() == {"detail": "Log in again."}
    assert after.headers["WWW-Authenticate"] == "Bearer"


def test_missing_or_bogus_token_is_401(client):
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/me/links", headers=auth("nope")).status_code == 401
    assert client.post("/api/auth/logout").status_code == 401


def test_signup_validation_and_duplicates(client):
    email = new_email()
    signup(client, email)
    duplicate = client.post("/api/auth/signup", json={"email": email.upper(), "password": PASSWORD})
    assert duplicate.status_code == 409 and "already exists" in duplicate.json()["detail"]

    short = client.post("/api/auth/signup", json={"email": new_email(), "password": "short"})
    assert short.status_code == 422 and "8 to 128" in short.json()["detail"]
    bad_email = client.post("/api/auth/signup", json={"email": "not-an-email", "password": PASSWORD})
    assert bad_email.status_code == 422 and "email" in bad_email.json()["detail"]


def test_login(client):
    email = new_email()
    _, user = signup(client, email)
    response = client.post("/api/auth/login", json={"email": f"  {email.upper()} ", "password": PASSWORD})
    assert response.status_code == 200
    assert response.json()["user"] == user
    assert client.get("/api/me", headers=auth(response.json()["token"])).status_code == 200

    wrong = client.post("/api/auth/login", json={"email": email, "password": "wrong password"})
    unknown = client.post("/api/auth/login", json={"email": new_email(), "password": PASSWORD})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json() == {"detail": "Email or password is incorrect."}


def test_repeated_failed_logins_are_throttled(client):
    email = new_email()
    signup(client, email)
    for _ in range(MAX_FAILURES):
        assert client.post("/api/auth/login", json={"email": email, "password": "wrong"}).status_code == 401
    blocked = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert blocked.status_code == 429  # even the right password, until the window passes


def test_expired_token(client):
    token, _ = signup(client)
    app.state.db.execute("UPDATE auth_tokens SET expires_at = 0 WHERE token_hash = ?", (token_hash(token),))
    assert client.get("/api/me", headers=auth(token)).status_code == 401
    app.state.db.purge_expired(app.state.settings.session_ttl_hours)
    assert not app.state.db.query("SELECT 1 FROM auth_tokens WHERE token_hash = ?", (token_hash(token),))


def test_put_links(client):
    token, _ = signup(client)
    links = ["https://github.com/aisyah-dev", "https://www.kaggle.com/aisyahr", " https://github.com/aisyah-dev ",
             "https://leetcode.com/u/aisyah/", "https://ctftime.org/user/123"]
    response = client.put("/api/me/links", headers=auth(token), json={"links": links})
    assert response.status_code == 200
    saved = response.json()["links"]
    assert [(link["url"], link["platform"]) for link in saved] == [
        ("https://github.com/aisyah-dev", "github"), ("https://www.kaggle.com/aisyahr", "kaggle"),
        ("https://leetcode.com/u/aisyah/", "leetcode"), ("https://ctftime.org/user/123", "other")]

    # replacing keeps when a link was first added
    added = saved[1]["added_at"]
    again = client.put("/api/me/links", headers=auth(token), json={"links": ["https://www.kaggle.com/aisyahr"]})
    assert [link["added_at"] for link in again.json()["links"]] == [added]
    assert client.get("/api/me/links", headers=auth(token)).json() == again.json()

    assert client.put("/api/me/links", headers=auth(token), json={"links": []}).json() == {"links": []}


@pytest.mark.parametrize(("links", "message"), [
    (["github.com/aisyah-dev"], "isn't a link"),
    (["https://www.linkedin.com/in/aisyah"], "linkedin.com"),
    ([f"https://example.com/{i}" for i in range(LINKS_PER_USER + 1)], f"at most {LINKS_PER_USER}"),
])
def test_put_links_rejects(client, links, message):
    token, _ = signup(client)
    response = client.put("/api/me/links", headers=auth(token), json={"links": links})
    assert response.status_code == 422 and message in response.json()["detail"]


def test_analysis_saves_links_for_a_logged_in_user(client, respx_mock):
    mock_github(respx_mock)
    token, _ = signup(client)
    client.put("/api/me/links", headers=auth(token), json={"links": ["https://ctftime.org/user/123"]})
    profiles = "https://github.com/aisyah-dev\nnot a link\nhttps://www.linkedin.com/in/aisyah"
    response = client.post("/api/analyze", headers=auth(token),
                           data={"profiles": profiles, "job": "Junior ML engineer", "location": "all"})
    assert response.status_code == 202
    assert wait(client, response.json()["id"])["status"] == "done"
    saved = client.get("/api/me/links", headers=auth(token)).json()["links"]
    assert [link["url"] for link in saved] == ["https://github.com/aisyah-dev", "https://ctftime.org/user/123"]


def test_analysis_keeps_only_the_most_recent_links(client):
    token, user = signup(client)
    old = [f"https://example.com/old/{i}" for i in range(LINKS_PER_USER)]
    client.put("/api/me/links", headers=auth(token), json={"links": old})
    app.state.db.touch_links(user["id"], [("https://github.com/aisyah-dev", "github")], keep=LINKS_PER_USER)
    urls = [link["url"] for link in client.get("/api/me/links", headers=auth(token)).json()["links"]]
    assert len(urls) == LINKS_PER_USER
    assert urls[0] == "https://github.com/aisyah-dev" and old[-1] not in urls and old[0] in urls


def test_analysis_with_a_bad_token_still_runs(client, respx_mock):
    mock_github(respx_mock)
    response = client.post("/api/analyze", headers=auth("expired-or-wiped"),
                           data={"profiles": "https://github.com/aisyah-dev", "job": "Junior ML engineer"})
    assert response.status_code == 202
    assert wait(client, response.json()["id"])["status"] == "done"
