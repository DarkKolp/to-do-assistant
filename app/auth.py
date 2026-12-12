"""Quem está a fazer o pedido. O Supabase faz o login; aqui só se verifica o JWT."""

import uuid
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app import services
from app.config import settings
from app.db import get_session
from app.models import User

# auto_error=False: sem token respondemos nós, com 401.
bearer = HTTPBearer(auto_error=False)


def _auth_url():
    return f"{settings.supabase_url.rstrip('/')}/auth/v1"


@lru_cache
def _jwks_client(auth_url):
    # O cliente guarda as chaves públicas em cache: não vai buscá-las em cada pedido.
    return jwt.PyJWKClient(f"{auth_url}/.well-known/jwks.json")


def signing_key(token):
    """A chave pública com que este token foi assinado."""
    return _jwks_client(_auth_url()).get_signing_key_from_jwt(token).key


def _unauthorized():
    return HTTPException(
        status_code=401,
        detail="Sessão inválida. Entra outra vez.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    session: Session = Depends(get_session),
) -> User:
    if not settings.supabase_url:
        raise HTTPException(status_code=503, detail="Login por configurar")
    if credentials is None:
        raise _unauthorized()
    token = credentials.credentials
    try:
        claims = jwt.decode(
            token,
            signing_key(token),
            # Só algoritmos de chave pública: a lista nunca vem do próprio token.
            algorithms=["ES256", "RS256"],
            audience="authenticated",
            issuer=_auth_url(),
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
        user_id = uuid.UUID(claims["sub"])
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(status_code=503, detail="Não consegui contactar o Supabase")
    except (jwt.PyJWTError, ValueError):
        raise _unauthorized()
    return services.ensure_user(session, user_id, claims.get("email"))
