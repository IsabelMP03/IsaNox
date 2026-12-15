import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

import models
from database import get_db

JWT_SECRET_KEY = os.getenv(
    "JWT_SECRET_KEY",
    "isanox-pos-secret-key-local-dev-change-in-production-2026",
)
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "10080"))  # 7 días

DEFAULT_ADMIN_USERNAME = os.getenv("DEFAULT_ADMIN_USERNAME", "admin")
DEFAULT_ADMIN_PASSWORD = os.getenv("DEFAULT_ADMIN_PASSWORD", "isanox2026")
DEFAULT_ADMIN_NAME = os.getenv("DEFAULT_ADMIN_NAME", "Isabel Admin")

bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(plain_password: str) -> str:
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            password_hash.encode("utf-8"),
        )
    except Exception:
        return False


def generate_temp_password() -> str:
    """Genera una clave temporal fácil de compartir por WhatsApp (ej. isanox482917)."""
    digits = "".join(str(secrets.randbelow(10)) for _ in range(6))
    return f"isanox{digits}"


def create_access_token(user: models.User) -> str:
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=JWT_EXPIRE_MINUTES)
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "telefono": user.telefono,
        "rol": user.rol,
        "role": user.rol,
        "customer_id": user.customer_id,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def serialize_user(user: models.User) -> dict:
    return {
        "id": user.id,
        "nombre": user.nombre,
        "username": user.username,
        "telefono": user.telefono,
        "rol": user.rol,
        "role": user.rol,
        "customer_id": user.customer_id,
        "activo": user.activo,
    }


def ensure_default_admin(db: Session) -> Optional[models.User]:
    existing_admin = db.query(models.User).filter(models.User.rol == "admin").first()
    if existing_admin:
        return None
    admin = models.User(
        nombre=DEFAULT_ADMIN_NAME,
        username=DEFAULT_ADMIN_USERNAME,
        telefono=None,
        password_hash=hash_password(DEFAULT_ADMIN_PASSWORD),
        rol="admin",
        activo=True,
    )
    db.add(admin)
    db.commit()
    db.refresh(admin)
    print(
        f"[IsaNox Auth] Usuario administrador creado por defecto -> "
        f"usuario: '{DEFAULT_ADMIN_USERNAME}' | contraseña: '{DEFAULT_ADMIN_PASSWORD}' | nombre: '{DEFAULT_ADMIN_NAME}'"
    )
    return admin


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No autenticado. Inicia sesión para continuar.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        user_id = int(payload.get("sub", 0))
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tu sesión ha expirado. Vuelve a iniciar sesión.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token de sesión inválido.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.get(models.User, user_id)
    if not user or not user.activo:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario inactivo o no encontrado.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def require_admin(current_user: models.User = Depends(get_current_user)) -> models.User:
    if current_user.rol != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso restringido: se requieren permisos de administrador.",
        )
    return current_user


def require_cliente(current_user: models.User = Depends(get_current_user)) -> models.User:
    if current_user.rol != "cliente":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Esta ruta es exclusiva para cuentas de clientas.",
        )
    if not current_user.customer_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Tu cuenta no tiene un perfil de clienta vinculado.",
        )
    return current_user
