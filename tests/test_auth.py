"""current_user a sério: tokens assinados por uma chave de teste, sem rede."""

import re
import time
import uuid

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app import auth
from app.config import settings
from app.db import get_session
from app.main import app

KEY = ec.generate_private_key(ec.SECP256R1())


@pytest.fixture
def api(session, monkeypatch):
    monkeypatch.setattr(auth, "signing_key", lambda token: KEY.public_key())
    app.dependency_overrides[get_session] = lambda: session
    yield TestClient(app)
    app.dependency_overrides.clear()


def token(key=KEY, **changes):
    claims = {
        "sub": str(uuid.uuid4()),
        "email": "um@example.com",
        "aud": "authenticated",
        "iss": "https://teste.supabase.co/auth/v1",
        "exp": int(time.time()) + 60,
    } | changes
    return jwt.encode(claims, key, algorithm="ES256")


def get_spaces(api, value):
    return api.get("/spaces", headers={"Authorization": f"Bearer {value}"})


def test_valid_token_creates_the_user_and_the_personal_space(api):
    response = get_spaces(api, token())

    assert response.status_code == 200
    assert [space["name"] for space in response.json()] == ["Pessoal"]


@pytest.mark.parametrize(
    "bad",
    [
        {"exp": 1},
        {"aud": "anon"},
        {"iss": "https://outro.supabase.co/auth/v1"},
        {"sub": "not-a-uuid"},
        {"key": ec.generate_private_key(ec.SECP256R1())},
    ],
    ids=["expired", "audience", "issuer", "subject", "signature"],
)
def test_bad_token_is_401(api, bad):
    assert get_spaces(api, token(**bad)).status_code == 401


def test_every_data_endpoint_needs_a_token(api):
    public = {"/health", "/config"}
    checked = 0
    for path, operations in app.openapi()["paths"].items():
        if path in public:
            continue
        for method in operations:
            url = re.sub(
                r"\{\w+_id\}", "1", path.replace("{member_id}", str(uuid.uuid4()))
            )
            assert api.request(method, url, json={}).status_code == 401, (method, url)
            checked += 1
    assert checked == 34  # inclui o POST /agent/{name}/messages


def test_without_supabase_configured_the_api_is_closed(api, monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", None)

    assert get_spaces(api, token()).status_code == 503
