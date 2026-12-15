import os
import unicodedata
import uuid
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import List, Optional
from urllib.parse import quote

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload

import auth
import models
import schemas
from database import SessionLocal, engine, get_db

# ==========================================
# CONSTANTES DE ESTADOS DE PEDIDOS
# ==========================================
ESTADOS_ACTIVOS_CON_STOCK = {"Pendiente", "APROBADO"}
ESTADOS_FINALIZADOS = {"Liquidado", "ENTREGADO"}
ESTADOS_CANCELADOS = {"Cancelado", "CANCELADO"}

# ==========================================
# DIRECTORIO DE SUBIDAS (FOTOS DE PRODUCTOS)
# ==========================================
BASE_DIR = Path(__file__).resolve().parent
UPLOADS_DIR = BASE_DIR / "uploads"
PRODUCTS_UPLOADS_DIR = UPLOADS_DIR / "products"
os.makedirs(PRODUCTS_UPLOADS_DIR, exist_ok=True)

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
MAX_IMAGE_SIZE_BYTES = 6 * 1024 * 1024  # 6 MB


# ==========================================
# AUTO-MIGRACIONES SEGURAS (SQLITE & POSTGRESQL)
# ==========================================
def _asegurar_migraciones_bd(target_engine=engine) -> None:
    """Crea tablas nuevas y agrega columnas faltantes sin borrar datos existentes."""
    models.Base.metadata.create_all(bind=target_engine)
    dialect = target_engine.dialect.name

    if dialect == "sqlite":
        with target_engine.begin() as conn:
            # 1. Tabla users: asegurar username nullable, telefono unique y customer_id
            user_info = conn.execute(text("PRAGMA table_info(users)")).fetchall()
            user_cols = {row[1]: row for row in user_info}
            username_notnull = user_cols["username"][3] == 1 if "username" in user_cols else False
            needs_users_rebuild = (
                username_notnull
                or "telefono" not in user_cols
                or "customer_id" not in user_cols
            )
            if needs_users_rebuild and len(user_info) > 0:
                conn.execute(text("PRAGMA foreign_keys=OFF"))
                conn.execute(
                    text(
                        """
                        CREATE TABLE users_new (
                            id INTEGER NOT NULL PRIMARY KEY,
                            nombre VARCHAR(120) NOT NULL,
                            username VARCHAR(60) UNIQUE,
                            telefono VARCHAR(10) UNIQUE,
                            password_hash VARCHAR(255) NOT NULL,
                            rol VARCHAR(30) NOT NULL DEFAULT 'cliente',
                            customer_id INTEGER REFERENCES customers(id),
                            activo BOOLEAN NOT NULL DEFAULT 1,
                            created_at DATETIME
                        )
                        """
                    )
                )
                tel_expr = "telefono" if "telefono" in user_cols else "NULL"
                cid_expr = "customer_id" if "customer_id" in user_cols else "NULL"
                conn.execute(
                    text(
                        f"""
                        INSERT INTO users_new (id, nombre, username, telefono, password_hash, rol, customer_id, activo, created_at)
                        SELECT id, nombre, username, {tel_expr}, password_hash, rol, {cid_expr}, activo, created_at
                        FROM users
                        """
                    )
                )
                conn.execute(text("DROP TABLE users"))
                conn.execute(text("ALTER TABLE users_new RENAME TO users"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_telefono ON users (telefono)"))
                conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_customer_id ON users (customer_id)"))
                conn.execute(text("PRAGMA foreign_keys=ON"))

            # 2. Tabla customers: índice único en telefono (NULL múltiples permitidos en SQLite)
            conn.execute(
                text("CREATE UNIQUE INDEX IF NOT EXISTS ix_customers_telefono ON customers (telefono)")
            )

            # 3. Tabla products
            prod_cols = {
                row[1] for row in conn.execute(text("PRAGMA table_info(products)")).fetchall()
            }
            if "imagen_url" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN imagen_url VARCHAR(255)"))
            if "activo" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN activo BOOLEAN NOT NULL DEFAULT 1"))
            if "descripcion" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN descripcion TEXT"))
            if "categoria" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN categoria VARCHAR(80)"))
            if "subcategoria" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN subcategoria VARCHAR(100)"))
            if "presentacion_compra" not in prod_cols:
                conn.execute(text("ALTER TABLE products ADD COLUMN presentacion_compra VARCHAR(80)"))

            # Migrar valores de empaque de proveedor hacia presentacion_compra y limpiar categoria
            conn.execute(
                text(
                    """
                    UPDATE products
                    SET presentacion_compra = categoria
                    WHERE (presentacion_compra IS NULL OR TRIM(presentacion_compra) = '')
                      AND LOWER(TRIM(COALESCE(categoria, ''))) IN (
                        'caja completa', 'media caja', 'medio paquete', 'paquete completo', 'por pieza'
                      )
                    """
                )
            )
            conn.execute(
                text(
                    """
                    UPDATE products
                    SET presentacion_compra = presentacion
                    WHERE (presentacion_compra IS NULL OR TRIM(presentacion_compra) = '')
                      AND presentacion IS NOT NULL AND TRIM(presentacion) != ''
                    """
                )
            )
            conn.execute(
                text(
                    """
                    UPDATE products
                    SET categoria = 'General'
                    WHERE categoria IS NULL
                       OR TRIM(categoria) = ''
                       OR LOWER(TRIM(categoria)) IN (
                         'caja completa', 'media caja', 'medio paquete', 'paquete completo', 'por pieza'
                       )
                    """
                )
            )

            # 4. Tabla product_variants
            var_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(product_variants)")).fetchall()
            }
            if "color_hex" not in var_cols:
                conn.execute(text("ALTER TABLE product_variants ADD COLUMN color_hex VARCHAR(20)"))
            if "imagen_url" not in var_cols:
                conn.execute(text("ALTER TABLE product_variants ADD COLUMN imagen_url VARCHAR(255)"))
            if "activo" not in var_cols:
                conn.execute(
                    text("ALTER TABLE product_variants ADD COLUMN activo BOOLEAN NOT NULL DEFAULT 1")
                )

            # 5. Tabla orders
            ord_cols = {
                row[1] for row in conn.execute(text("PRAGMA table_info(orders)")).fetchall()
            }
            if "fecha_entrega" not in ord_cols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN fecha_entrega VARCHAR(30)"))
            if "lugar_entrega" not in ord_cols:
                conn.execute(text("ALTER TABLE orders ADD COLUMN lugar_entrega VARCHAR(255)"))
            if "entrega_por_confirmar" not in ord_cols:
                conn.execute(
                    text("ALTER TABLE orders ADD COLUMN entrega_por_confirmar BOOLEAN NOT NULL DEFAULT 1")
                )
            if "origen" not in ord_cols:
                conn.execute(
                    text("ALTER TABLE orders ADD COLUMN origen VARCHAR(30) NOT NULL DEFAULT 'POS'")
                )

            # Normalizar nombres antiguos de SqlEnum en orders sin romper estados nuevos
            conn.execute(text("UPDATE orders SET estado = 'Pendiente' WHERE estado = 'PENDIENTE'"))
            conn.execute(text("UPDATE orders SET estado = 'Liquidado' WHERE estado = 'LIQUIDADO'"))

            # 6. Tabla order_items
            item_cols = {
                row[1] for row in conn.execute(text("PRAGMA table_info(order_items)")).fetchall()
            }
            if "variant_id" not in item_cols:
                conn.execute(
                    text(
                        "ALTER TABLE order_items ADD COLUMN variant_id INTEGER "
                        "REFERENCES product_variants(id)"
                    )
                )

            # 7. Tabla expenses
            exp_cols = {
                row[1] for row in conn.execute(text("PRAGMA table_info(expenses)")).fetchall()
            }
            if "monto_ventas" not in exp_cols:
                conn.execute(
                    text("ALTER TABLE expenses ADD COLUMN monto_ventas FLOAT NOT NULL DEFAULT 0.0")
                )
            if "monto_aportacion_personal" not in exp_cols:
                conn.execute(
                    text(
                        "ALTER TABLE expenses ADD COLUMN monto_aportacion_personal "
                        "FLOAT NOT NULL DEFAULT 0.0"
                    )
                )
            conn.execute(
                text(
                    "UPDATE expenses "
                    "SET monto_aportacion_personal = costo_total, monto_ventas = 0.0 "
                    "WHERE COALESCE(monto_ventas, 0) = 0 AND COALESCE(monto_aportacion_personal, 0) = 0 "
                    "AND es_recuperable = 1"
                )
            )
            conn.execute(
                text(
                    "UPDATE expenses "
                    "SET monto_ventas = costo_total, monto_aportacion_personal = 0.0 "
                    "WHERE COALESCE(monto_ventas, 0) = 0 AND COALESCE(monto_aportacion_personal, 0) = 0 "
                    "AND (es_recuperable = 0 OR es_recuperable IS NULL)"
                )
            )

    elif dialect == "postgresql":
        with target_engine.begin() as conn:
            stmts = [
                "ALTER TABLE users ALTER COLUMN username DROP NOT NULL",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS telefono VARCHAR(10)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES customers(id)",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_telefono ON users (telefono)",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_customers_telefono ON customers (telefono)",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS imagen_url VARCHAR(255)",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS descripcion TEXT",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS categoria VARCHAR(80)",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS subcategoria VARCHAR(100)",
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS presentacion_compra VARCHAR(80)",
                """
                UPDATE products
                SET presentacion_compra = categoria
                WHERE (presentacion_compra IS NULL OR TRIM(presentacion_compra) = '')
                  AND LOWER(TRIM(COALESCE(categoria, ''))) IN (
                    'caja completa', 'media caja', 'medio paquete', 'paquete completo', 'por pieza'
                  )
                """,
                """
                UPDATE products
                SET presentacion_compra = presentacion
                WHERE (presentacion_compra IS NULL OR TRIM(presentacion_compra) = '')
                  AND presentacion IS NOT NULL AND TRIM(presentacion) != ''
                """,
                """
                UPDATE products
                SET categoria = 'General'
                WHERE categoria IS NULL
                   OR TRIM(categoria) = ''
                   OR LOWER(TRIM(categoria)) IN (
                     'caja completa', 'media caja', 'medio paquete', 'paquete completo', 'por pieza'
                   )
                """,
                "ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS color_hex VARCHAR(20)",
                "ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS imagen_url VARCHAR(255)",
                "ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE orders ADD COLUMN IF NOT EXISTS fecha_entrega VARCHAR(30)",
                "ALTER TABLE orders ADD COLUMN IF NOT EXISTS lugar_entrega VARCHAR(255)",
                "ALTER TABLE orders ADD COLUMN IF NOT EXISTS entrega_por_confirmar BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE orders ADD COLUMN IF NOT EXISTS origen VARCHAR(30) NOT NULL DEFAULT 'POS'",
                "ALTER TABLE order_items ADD COLUMN IF NOT EXISTS variant_id INTEGER REFERENCES product_variants(id)",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS monto_ventas DOUBLE PRECISION NOT NULL DEFAULT 0.0",
                "ALTER TABLE expenses ADD COLUMN IF NOT EXISTS monto_aportacion_personal DOUBLE PRECISION NOT NULL DEFAULT 0.0",
            ]
            for sql in stmts:
                conn.execute(text(sql))


# Alias para compatibilidad con scripts/tests previos
_asegurar_migraciones_sqlite = _asegurar_migraciones_bd
_asegurar_migraciones_bd()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _asegurar_migraciones_bd()
    db = SessionLocal()
    try:
        auth.ensure_default_admin(db)
    finally:
        db.close()
    yield


app = FastAPI(title="IsaNox POS & Tienda API", version="4.0.0", lifespan=lifespan)

DEFAULT_CORS_ORIGINS = [
    "https://isanox.amrayas.com",
    "http://localhost:4201",
    "http://127.0.0.1:4201",
    "http://localhost:4200",
    "http://127.0.0.1:4200",
]

cors_origins_env = os.getenv("CORS_ORIGINS", "")
allow_origins = (
    [origin.strip() for origin in cors_origins_env.split(",") if origin.strip()]
    if cors_origins_env.strip()
    else DEFAULT_CORS_ORIGINS
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


# ==========================================
# HELPERS DE SERIALIZACIÓN, STOCK Y WHATSAPP
# ==========================================

def _normalizar_nombre(texto: str) -> str:
    limpio = " ".join(texto.strip().split()).lower()
    return "".join(
        ch for ch in unicodedata.normalize("NFD", limpio)
        if unicodedata.category(ch) != "Mn"
    )


def _limpiar_telefono_mx(telefono: Optional[str]) -> Optional[str]:
    if not telefono:
        return None
    digitos = "".join(ch for ch in telefono if ch.isdigit())
    if len(digitos) == 10:
        return digitos
    if len(digitos) > 10:
        return digitos[-10:]
    return digitos or None


def _construir_whatsapp_url(telefono: Optional[str], mensaje: str) -> Optional[str]:
    tel = _limpiar_telefono_mx(telefono)
    if not tel or len(tel) != 10:
        return None
    mensaje_codificado = quote(mensaje, encoding="utf-8", safe="")
    return f"https://api.whatsapp.com/send?phone=521{tel}&text={mensaje_codificado}"


def _serializar_variante(v: models.ProductVariant) -> dict:
    return {
        "id": v.id,
        "product_id": v.product_id,
        "nombre_variante": v.nombre_variante,
        "color_hex": v.color_hex,
        "imagen_url": v.imagen_url,
        "activo": v.activo,
        "stock": v.piezas_disponibles,
        "piezas_disponibles": v.piezas_disponibles,
        "piezas_apartadas": v.piezas_apartadas,
        "piezas_vendidas": v.piezas_vendidas,
    }


def _serializar_producto(p: models.Product, incluir_variantes: bool = True) -> dict:
    presentacion_val = p.presentacion_compra or p.presentacion
    data = {
        "id": p.id,
        "nombre": p.nombre,
        "descripcion": p.descripcion,
        "categoria": p.categoria or "General",
        "subcategoria": p.subcategoria,
        "precio_publico": p.precio_publico,
        "precio_venta": p.precio_publico,
        "presentacion": presentacion_val,
        "presentacion_compra": presentacion_val,
        "piezas_por_paquete": p.piezas_por_paquete,
        "precio_paquete": p.precio_paquete,
        "costo_por_pieza": p.costo_por_pieza,
        "costo_unitario": p.costo_por_pieza,
        "imagen_url": p.imagen_url,
        "activo": p.activo,
        "stock": p.piezas_disponibles,
        "piezas_disponibles": p.piezas_disponibles,
        "piezas_apartadas": p.piezas_apartadas,
        "piezas_vendidas": p.piezas_vendidas,
    }
    if incluir_variantes:
        data["variants"] = [_serializar_variante(v) for v in (p.variants or [])]
    return data


def _serializar_order_item(it: models.OrderItem, ocultar_costos: bool = False) -> dict:
    base = {
        "id": it.id,
        "order_id": it.order_id,
        "product_id": it.product_id,
        "variant_id": it.variant_id,
        "cantidad": it.cantidad,
        "precio_unitario": it.precio_unitario,
        "subtotal": it.subtotal,
        "variant": {
            "id": it.variant.id,
            "nombre_variante": it.variant.nombre_variante,
            "color_hex": it.variant.color_hex,
            "imagen_url": it.variant.imagen_url,
        } if it.variant else None,
    }
    if ocultar_costos:
        base["product"] = (
            {
                "id": it.product.id,
                "nombre": it.product.nombre,
                "precio_venta": it.product.precio_publico,
                "imagen_url": it.product.imagen_url,
            }
            if it.product
            else None
        )
    else:
        base["costo_pieza"] = it.costo_pieza
        base["costo_subtotal"] = it.costo_subtotal
        base["ganancia_bruta"] = it.ganancia_bruta
        base["product"] = (
            _serializar_producto(it.product, incluir_variantes=False) if it.product else None
        )
        if it.variant:
            base["variant"] = _serializar_variante(it.variant)
    return base


def _serializar_orden(o: models.Order, ocultar_costos: bool = False) -> dict:
    pagos_ordenados = sorted(o.payments or [], key=lambda p: (p.fecha, p.id), reverse=True)
    data = {
        "id": o.id,
        "customer_id": o.customer_id,
        "fecha_creacion": o.fecha_creacion,
        "fecha_limite": o.fecha_limite,
        "estado": o.estado,
        "total_orden": o.total_orden,
        "total_pagado": o.total_pagado,
        "saldo_pendiente": o.saldo_pendiente,
        "observaciones": o.observaciones,
        "fecha_entrega": o.fecha_entrega,
        "lugar_entrega": o.lugar_entrega,
        "entrega_por_confirmar": o.entrega_por_confirmar,
        "origen": o.origen or "POS",
        "customer": {
            "id": o.customer.id,
            "nombre": o.customer.nombre,
            "telefono": o.customer.telefono,
            "notas": o.customer.notas,
        } if o.customer else None,
        "items": [_serializar_order_item(it, ocultar_costos=ocultar_costos) for it in (o.items or [])],
        "payments": [
            {
                "id": p.id,
                "order_id": p.order_id,
                "fecha": p.fecha,
                "monto": p.monto,
                "notas": p.notas,
            }
            for p in pagos_ordenados
        ],
    }
    if not ocultar_costos:
        data["costo_total"] = o.costo_total
    return data


def _sincronizar_stock_producto(prod: models.Product, db: Session) -> None:
    """Si el producto tiene variantes, sus totales siempre reflejan la suma de sus variantes."""
    variantes = db.query(models.ProductVariant).filter(
        models.ProductVariant.product_id == prod.id
    ).all()
    if len(variantes) > 0:
        prod.piezas_disponibles = sum(v.piezas_disponibles for v in variantes)
        prod.piezas_apartadas = sum(v.piezas_apartadas for v in variantes)
        prod.piezas_vendidas = sum(v.piezas_vendidas for v in variantes)


# ==========================================
# 0. AUTENTICACIÓN (ADMIN + CLIENTAS)
# ==========================================

@app.post("/auth/login", tags=["0. Autenticación"])
def iniciar_sesion(payload: schemas.LoginRequest, db: Session = Depends(get_db)):
    username_clean = payload.username.strip().lower()
    user = db.query(models.User).filter(
        func.lower(models.User.username) == username_clean
    ).first()

    if not user or not auth.verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos",
        )
    if not user.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Esta cuenta se encuentra desactivada",
        )

    token = auth.create_access_token(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth.serialize_user(user),
    }


@app.get("/auth/me", tags=["0. Autenticación"])
def obtener_usuario_actual(current_user: models.User = Depends(auth.get_current_user)):
    return auth.serialize_user(current_user)


@app.post("/api/auth/cliente/register", tags=["0. Autenticación Clientas"])
def registrar_cliente(payload: schemas.ClienteRegisterRequest, db: Session = Depends(get_db)):
    nombre_limpio = " ".join(payload.nombre.strip().split())
    if len(nombre_limpio) < 2:
        raise HTTPException(status_code=400, detail="Ingresa tu nombre completo (mínimo 2 caracteres).")

    telefono = payload.telefono.strip()

    # 1. Verificar que el teléfono no tenga ya una cuenta de usuario
    cuenta_existente = db.query(models.User).filter(models.User.telefono == telefono).first()
    if cuenta_existente:
        raise HTTPException(
            status_code=400,
            detail="Este número ya tiene una cuenta registrada. Inicia sesión.",
        )

    # 2. Regla de unificación con customers por teléfono
    customer = db.query(models.Customer).filter(models.Customer.telefono == telefono).first()
    if customer:
        if not customer.nombre or not customer.nombre.strip():
            customer.nombre = nombre_limpio
    else:
        # Evitar choque en BD SQLite si un registro antiguo tenía índice UNIQUE en nombre
        nombre_para_customer = nombre_limpio
        homonimo = db.query(models.Customer).filter(
            func.lower(models.Customer.nombre) == nombre_limpio.lower()
        ).first()
        if homonimo:
            nombre_para_customer = f"{nombre_limpio} ({telefono[-4:]})"

        customer = models.Customer(nombre=nombre_para_customer, telefono=telefono)
        db.add(customer)
        db.flush()

    # 3. Crear User con role="cliente"
    nuevo_user = models.User(
        nombre=nombre_limpio,
        username=None,
        telefono=telefono,
        password_hash=auth.hash_password(payload.password),
        rol="cliente",
        customer_id=customer.id,
        activo=True,
    )
    db.add(nuevo_user)
    db.commit()
    db.refresh(nuevo_user)

    token = auth.create_access_token(nuevo_user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth.serialize_user(nuevo_user),
    }


@app.post("/api/auth/cliente/login", tags=["0. Autenticación Clientas"])
def login_cliente(payload: schemas.ClienteLoginRequest, db: Session = Depends(get_db)):
    telefono = payload.telefono.strip()
    user = db.query(models.User).filter(
        models.User.telefono == telefono,
        models.User.rol == "cliente",
    ).first()

    if not user or not auth.verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Teléfono o contraseña incorrectos.",
        )
    if not user.activo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tu cuenta se encuentra desactivada. Contacta a IsaNox.",
        )

    token = auth.create_access_token(user)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth.serialize_user(user),
    }


@app.patch("/api/cliente/cambiar-password", tags=["0. Autenticación Clientas"])
def cambiar_password_cliente(
    payload: schemas.CambiarPasswordRequest,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.require_cliente),
):
    current_user.password_hash = auth.hash_password(payload.nueva_password)
    db.commit()
    return {"mensaje": "Contraseña actualizada correctamente."}


@app.get("/api/admin/clientes", tags=["0. Autenticación Clientas"])
def listar_cuentas_clientes(
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    usuarios = (
        db.query(models.User)
        .filter(models.User.rol == "cliente")
        .order_by(models.User.id.desc())
        .all()
    )
    return [auth.serialize_user(u) for u in usuarios]


@app.post(
    "/api/admin/clientes/{user_id}/reset-password",
    response_model=schemas.ResetPasswordResponse,
    tags=["0. Autenticación Clientas"],
)
def resetear_password_cliente(
    user_id: int,
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    user = db.get(models.User, user_id)
    if not user or user.rol != "cliente":
        raise HTTPException(status_code=404, detail="Cuenta de clienta no encontrada.")

    password_temporal = auth.generate_temp_password()
    user.password_hash = auth.hash_password(password_temporal)
    db.commit()

    texto_wa = (
        f"\u00a1Hola *{user.nombre}*! \U0001F49C Restablecimos tu acceso a la tienda de *ISANOX Beauty*.\n\n"
        f"\U0001F4F1 Tel\u00e9fono: {user.telefono}\n"
        f"\U0001F511 Contrase\u00f1a temporal: *{password_temporal}*\n\n"
        f"Ya puedes iniciar sesi\u00f3n y cambiarla desde tu perfil cuando gustes \u2728"
    )
    wa_url = _construir_whatsapp_url(user.telefono, texto_wa)

    return schemas.ResetPasswordResponse(
        mensaje="Contraseña temporal generada correctamente.",
        user_id=user.id,
        cliente_nombre=user.nombre,
        cliente_telefono=user.telefono,
        password_temporal=password_temporal,
        whatsapp_url=wa_url,
        whatsapp_texto=texto_wa,
    )


# ==========================================
# B. CATÁLOGO PÚBLICO (SIN TOKEN / SIN COSTOS)
# ==========================================

@app.get(
    "/api/catalogo",
    response_model=List[schemas.CatalogoProductoOut],
    tags=["Catálogo Público"],
)
def obtener_catalogo_publico(db: Session = Depends(get_db)):
    productos = (
        db.query(models.Product)
        .options(joinedload(models.Product.variants))
        .filter(models.Product.activo == True)
        .all()
    )

    # Orden alfabético A-Z insensible a mayúsculas y acentos
    productos.sort(key=lambda p: _normalizar_nombre(p.nombre))

    catalogo: List[schemas.CatalogoProductoOut] = []
    for p in productos:
        # Excluir comodín histórico interno de precio 0
        if p.nombre.strip().lower() == "varios / histórico":
            continue

        variantes_activas = [v for v in (p.variants or []) if v.activo]
        variantes_out = [
            schemas.CatalogoVarianteOut(
                id=v.id,
                nombre_variante=v.nombre_variante,
                color_hex=v.color_hex,
                imagen_url=v.imagen_url,
                stock=v.piezas_disponibles,
            )
            for v in variantes_activas
        ]

        stock_total = (
            sum(v.stock for v in variantes_out)
            if len(variantes_out) > 0
            else p.piezas_disponibles
        )

        # Punto 9: Ocultar productos completamente agotados en el catálogo público
        if stock_total <= 0:
            continue

        catalogo.append(
            schemas.CatalogoProductoOut(
                id=p.id,
                nombre=p.nombre,
                descripcion=p.descripcion,
                categoria=(p.categoria or "General").strip() or "General",
                subcategoria=p.subcategoria.strip() if p.subcategoria and p.subcategoria.strip() else None,
                precio_venta=p.precio_publico,
                imagen_url=p.imagen_url,
                stock_total=stock_total,
                variantes=variantes_out,
            )
        )

    return catalogo


# ==========================================
# C. APARTADOS DESDE TIENDA WEB (CLIENTA)
# ==========================================

@app.post("/api/cliente/apartados", tags=["Tienda - Clientas"])
def crear_apartado_cliente(
    data: schemas.ApartadoClienteCreate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.require_cliente),
):
    # Validar disponibilidad sin descontar stock todavía
    req_por_clave = {}
    for item in data.items:
        clave = (item.product_id, item.variant_id)
        req_por_clave[clave] = req_por_clave.get(clave, 0) + item.cantidad

    productos_map = {}
    variantes_map = {}

    for (pid, vid), cant_total in req_por_clave.items():
        prod = productos_map.get(pid)
        if not prod:
            prod = (
                db.query(models.Product)
                .options(joinedload(models.Product.variants))
                .filter(models.Product.id == pid, models.Product.activo == True)
                .first()
            )
            if not prod:
                raise HTTPException(status_code=404, detail=f"Producto ID {pid} no disponible.")
            productos_map[pid] = prod

        variantes_activas = [v for v in (prod.variants or []) if v.activo]
        if len(variantes_activas) > 0:
            if vid is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Selecciona un color o modelo para '{prod.nombre}'.",
                )
            var = next((v for v in variantes_activas if v.id == vid), None)
            if not var:
                raise HTTPException(
                    status_code=404,
                    detail=f"El tono/modelo seleccionado no está disponible para '{prod.nombre}'.",
                )
            if var.piezas_disponibles < cant_total:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Stock insuficiente para '{prod.nombre} ({var.nombre_variante})'. "
                        f"Disponibles: {var.piezas_disponibles}."
                    ),
                )
            variantes_map[vid] = var
        else:
            if vid is not None:
                raise HTTPException(
                    status_code=400,
                    detail=f"El producto '{prod.nombre}' no maneja variantes.",
                )
            if prod.piezas_disponibles < cant_total:
                raise HTTPException(
                    status_code=400,
                    detail=f"Stock insuficiente para '{prod.nombre}'. Disponibles: {prod.piezas_disponibles}.",
                )

    nueva_orden = models.Order(
        customer_id=current_user.customer_id,
        fecha_creacion=date.today(),
        estado="PENDIENTE_APROBACION",
        origen="TIENDA_WEB",
        fecha_entrega=data.fecha_entrega.strip() if data.fecha_entrega else None,
        lugar_entrega=data.lugar_entrega.strip() if data.lugar_entrega else None,
        entrega_por_confirmar=data.entrega_por_confirmar,
        observaciones=data.observaciones.strip() if data.observaciones else None,
    )
    db.add(nueva_orden)
    db.flush()

    total_orden = 0.0
    costo_total = 0.0

    for item in data.items:
        prod = productos_map[item.product_id]
        precio_unit = prod.precio_publico
        subtotal = round(precio_unit * item.cantidad, 2)
        costo_sub = round(prod.costo_por_pieza * item.cantidad, 2)

        detalle = models.OrderItem(
            order_id=nueva_orden.id,
            product_id=prod.id,
            variant_id=item.variant_id,
            cantidad=item.cantidad,
            precio_unitario=precio_unit,
            costo_pieza=prod.costo_por_pieza,
            subtotal=subtotal,
            costo_subtotal=costo_sub,
            ganancia_bruta=round(subtotal - costo_sub, 2),
        )
        db.add(detalle)
        total_orden += subtotal
        costo_total += costo_sub

    nueva_orden.total_orden = round(total_orden, 2)
    nueva_orden.costo_total = round(costo_total, 2)
    nueva_orden.total_pagado = 0.0
    nueva_orden.saldo_pendiente = round(total_orden, 2)

    db.commit()
    orden_cargada = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
            joinedload(models.Order.payments),
        )
        .filter(models.Order.id == nueva_orden.id)
        .first()
    )
    return _serializar_orden(orden_cargada, ocultar_costos=True)


@app.get("/api/cliente/apartados", tags=["Tienda - Clientas"])
def listar_apartados_cliente(
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.require_cliente),
):
    ordenes = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
            joinedload(models.Order.payments),
        )
        .filter(models.Order.customer_id == current_user.customer_id)
        .order_by(models.Order.fecha_creacion.desc(), models.Order.id.desc())
        .all()
    )
    return [_serializar_orden(o, ocultar_costos=True) for o in ordenes]


@app.patch("/api/cliente/apartados/{order_id}/entrega", tags=["Tienda - Clientas"])
def actualizar_entrega_cliente(
    order_id: int,
    data: schemas.ApartadoEntregaUpdate,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.require_cliente),
):
    orden = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
            joinedload(models.Order.payments),
        )
        .filter(
            models.Order.id == order_id,
            models.Order.customer_id == current_user.customer_id,
        )
        .first()
    )
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")

    if orden.estado not in {"PENDIENTE_APROBACION", "APROBADO", "Pendiente"}:
        raise HTTPException(
            status_code=400,
            detail=f"No puedes modificar la entrega de un pedido en estado '{orden.estado}'.",
        )

    orden.fecha_entrega = data.fecha_entrega.strip() if data.fecha_entrega else None
    orden.lugar_entrega = data.lugar_entrega.strip() if data.lugar_entrega else None
    orden.entrega_por_confirmar = data.entrega_por_confirmar

    db.commit()
    db.refresh(orden)
    return _serializar_orden(orden, ocultar_costos=True)


@app.patch("/api/cliente/apartados/{order_id}/cancelar", tags=["Tienda - Clientas"])
def cancelar_solicitud_cliente(
    order_id: int,
    db: Session = Depends(get_db),
    current_user: models.User = Depends(auth.require_cliente),
):
    orden = (
        db.query(models.Order)
        .filter(
            models.Order.id == order_id,
            models.Order.customer_id == current_user.customer_id,
        )
        .first()
    )
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")

    if orden.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=400,
            detail="Solo puedes cancelar solicitudes pendientes de aprobación. Si ya fue aprobado, contáctanos por WhatsApp.",
        )

    orden.estado = "CANCELADO"
    orden.saldo_pendiente = 0.0
    db.commit()
    return {
        "mensaje": "Solicitud de apartado cancelada.",
        "order_id": orden.id,
        "estado": orden.estado,
    }


# ==========================================
# D. APROBACIÓN DE APARTADOS WEB (ADMIN)
# ==========================================

@app.get("/api/admin/apartados/pendientes", tags=["Admin - Solicitudes Tienda"])
def obtener_apartados_pendientes_aprobacion(
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    ordenes = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
        )
        .filter(models.Order.estado == "PENDIENTE_APROBACION")
        .order_by(models.Order.id.desc())
        .all()
    )

    resultado = []
    for o in ordenes:
        items_detalle = []
        todo_con_stock = True
        for it in o.items:
            if it.variant:
                stock_actual = it.variant.piezas_disponibles
            elif it.product:
                stock_actual = it.product.piezas_disponibles
            else:
                stock_actual = 0

            alcanza = stock_actual >= it.cantidad
            if not alcanza:
                todo_con_stock = False

            items_detalle.append({
                "id": it.id,
                "product_id": it.product_id,
                "producto_nombre": it.product.nombre if it.product else f"Producto #{it.product_id}",
                "imagen_url": it.product.imagen_url if it.product else None,
                "variant_id": it.variant_id,
                "nombre_variante": it.variant.nombre_variante if it.variant else None,
                "color_hex": it.variant.color_hex if it.variant else None,
                "cantidad": it.cantidad,
                "precio_unitario": it.precio_unitario,
                "subtotal": it.subtotal,
                "stock_actual": stock_actual,
                "stock_suficiente": alcanza,
            })

        resultado.append({
            "id": o.id,
            "fecha_creacion": o.fecha_creacion,
            "estado": o.estado,
            "origen": o.origen,
            "total_orden": o.total_orden,
            "fecha_entrega": o.fecha_entrega,
            "lugar_entrega": o.lugar_entrega,
            "entrega_por_confirmar": o.entrega_por_confirmar,
            "observaciones": o.observaciones,
            "todo_con_stock": todo_con_stock,
            "cliente": {
                "id": o.customer.id,
                "nombre": o.customer.nombre,
                "telefono": o.customer.telefono,
            } if o.customer else None,
            "items": items_detalle,
        })

    return resultado


@app.patch("/api/admin/apartados/{order_id}", tags=["Admin - Solicitudes Tienda"])
def editar_apartado_pendiente_web(
    order_id: int,
    payload: schemas.ApartadoPendienteAdminUpdate,
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    """Permite al admin ajustar tonos/cantidades o quitar productos agotados antes de aprobar."""
    orden = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items),
        )
        .filter(models.Order.id == order_id)
        .first()
    )
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")
    if orden.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden editar solicitudes pendientes de aprobación (estado actual: {orden.estado}).",
        )

    # Validar productos/variantes y consolidar duplicados (product_id, variant_id)
    consolidados = {}
    orden_claves = []
    for it in payload.items:
        clave = (it.product_id, it.variant_id)
        if clave not in consolidados:
            consolidados[clave] = 0
            orden_claves.append(clave)
        consolidados[clave] += it.cantidad

    nuevos_items = []
    total_orden = 0.0
    costo_total = 0.0

    for pid, vid in orden_claves:
        cant = consolidados[(pid, vid)]
        prod = (
            db.query(models.Product)
            .options(joinedload(models.Product.variants))
            .filter(models.Product.id == pid)
            .first()
        )
        if not prod:
            raise HTTPException(status_code=404, detail=f"Producto ID {pid} no encontrado.")

        variantes_activas = [v for v in prod.variants if v.activo]
        if variantes_activas:
            if vid is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Debes seleccionar un tono o variante para '{prod.nombre}'.",
                )
            var = next((v for v in prod.variants if v.id == vid), None)
            if not var:
                raise HTTPException(
                    status_code=404,
                    detail=f"La variante ID {vid} no pertenece a '{prod.nombre}'.",
                )
        elif vid is not None:
            raise HTTPException(
                status_code=400,
                detail=f"El producto '{prod.nombre}' no maneja variantes.",
            )

        precio_unit = float(prod.precio_publico or 0.0)
        costo_unit = float(prod.costo_por_pieza or 0.0)
        subtotal = round(precio_unit * cant, 2)
        costo_sub = round(costo_unit * cant, 2)

        nuevos_items.append(
            models.OrderItem(
                order_id=orden.id,
                product_id=prod.id,
                variant_id=vid,
                cantidad=cant,
                precio_unitario=precio_unit,
                costo_pieza=costo_unit,
                subtotal=subtotal,
                costo_subtotal=costo_sub,
                ganancia_bruta=round(subtotal - costo_sub, 2),
            )
        )
        total_orden += subtotal
        costo_total += costo_sub

    # Reemplazar items de la solicitud pendiente (aún no toca stock)
    for item_viejo in list(orden.items):
        db.delete(item_viejo)
    db.flush()

    for nuevo_it in nuevos_items:
        db.add(nuevo_it)

    orden.total_orden = round(total_orden, 2)
    orden.costo_total = round(costo_total, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - (orden.total_pagado or 0.0)), 2)

    if payload.entrega_por_confirmar is not None:
        orden.entrega_por_confirmar = payload.entrega_por_confirmar
        if payload.entrega_por_confirmar:
            orden.fecha_entrega = None
            orden.lugar_entrega = None
        else:
            orden.fecha_entrega = payload.fecha_entrega.strip() if payload.fecha_entrega else None
            orden.lugar_entrega = payload.lugar_entrega.strip() if payload.lugar_entrega else None
    else:
        if payload.fecha_entrega is not None:
            orden.fecha_entrega = payload.fecha_entrega.strip() or None
        if payload.lugar_entrega is not None:
            orden.lugar_entrega = payload.lugar_entrega.strip() or None

    if payload.observaciones is not None:
        orden.observaciones = payload.observaciones.strip() or None

    db.commit()

    orden_actualizada = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
        )
        .filter(models.Order.id == orden.id)
        .first()
    )

    items_detalle = []
    todo_con_stock = True
    for it in orden_actualizada.items:
        if it.variant_id is not None and it.variant:
            stock_actual = it.variant.piezas_disponibles
        elif it.product:
            stock_actual = it.product.piezas_disponibles
        else:
            stock_actual = 0
        alcanza = stock_actual >= it.cantidad
        if not alcanza:
            todo_con_stock = False
        items_detalle.append({
            "id": it.id,
            "product_id": it.product_id,
            "producto_nombre": it.product.nombre if it.product else f"Producto #{it.product_id}",
            "imagen_url": it.product.imagen_url if it.product else None,
            "variant_id": it.variant_id,
            "nombre_variante": it.variant.nombre_variante if it.variant else None,
            "color_hex": it.variant.color_hex if it.variant else None,
            "cantidad": it.cantidad,
            "precio_unitario": it.precio_unitario,
            "subtotal": it.subtotal,
            "stock_actual": stock_actual,
            "stock_suficiente": alcanza,
        })

    return {
        "id": orden_actualizada.id,
        "fecha_creacion": orden_actualizada.fecha_creacion,
        "estado": orden_actualizada.estado,
        "origen": orden_actualizada.origen,
        "total_orden": orden_actualizada.total_orden,
        "fecha_entrega": orden_actualizada.fecha_entrega,
        "lugar_entrega": orden_actualizada.lugar_entrega,
        "entrega_por_confirmar": orden_actualizada.entrega_por_confirmar,
        "observaciones": orden_actualizada.observaciones,
        "todo_con_stock": todo_con_stock,
        "cliente": {
            "id": orden_actualizada.customer.id,
            "nombre": orden_actualizada.customer.nombre,
            "telefono": orden_actualizada.customer.telefono,
        } if orden_actualizada.customer else None,
        "items": items_detalle,
    }


@app.post(
    "/api/admin/apartados/{order_id}/aprobar",
    response_model=schemas.AprobarApartadoResponse,
    tags=["Admin - Solicitudes Tienda"],
)
def aprobar_apartado_web(
    order_id: int,
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    orden = (
        db.query(models.Order)
        .options(
            joinedload(models.Order.customer),
            joinedload(models.Order.items).joinedload(models.OrderItem.product),
            joinedload(models.Order.items).joinedload(models.OrderItem.variant),
        )
        .filter(models.Order.id == order_id)
        .first()
    )
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")
    if orden.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=400,
            detail=f"Este pedido no está pendiente de aprobación (estado actual: {orden.estado}).",
        )

    # 1. Validación estricta de stock acumulado antes de descontar
    req_por_clave = {}
    for it in orden.items:
        clave = (it.product_id, it.variant_id)
        req_por_clave[clave] = req_por_clave.get(clave, 0) + it.cantidad

    productos_a_sincronizar = set()
    for (pid, vid), cant_req in req_por_clave.items():
        prod = db.get(models.Product, pid)
        if not prod:
            raise HTTPException(status_code=404, detail=f"Producto ID {pid} ya no existe.")
        if vid is not None:
            var = db.get(models.ProductVariant, vid)
            if not var:
                raise HTTPException(
                    status_code=404,
                    detail=f"La variante ID {vid} de '{prod.nombre}' ya no existe.",
                )
            if var.piezas_disponibles < cant_req:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Stock insuficiente para '{prod.nombre} ({var.nombre_variante})'. "
                        f"Solicitado: {cant_req}, disponible actual: {var.piezas_disponibles}."
                    ),
                )
        else:
            if prod.piezas_disponibles < cant_req:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Stock insuficiente para '{prod.nombre}'. "
                        f"Solicitado: {cant_req}, disponible actual: {prod.piezas_disponibles}."
                    ),
                )

    # 2. Descontar stock en la misma transacción atómica
    for it in orden.items:
        if it.variant_id is not None:
            var = db.get(models.ProductVariant, it.variant_id)
            var.piezas_disponibles -= it.cantidad
            var.piezas_apartadas += it.cantidad
            productos_a_sincronizar.add(it.product_id)
        else:
            prod = db.get(models.Product, it.product_id)
            prod.piezas_disponibles -= it.cantidad
            prod.piezas_apartadas += it.cantidad

    orden.estado = "APROBADO"
    db.flush()

    for pid in productos_a_sincronizar:
        prod = db.get(models.Product, pid)
        if prod:
            _sincronizar_stock_producto(prod, db)

    db.commit()
    db.refresh(orden)

    # 3. Construir mensaje y enlace de WhatsApp
    cliente_nombre = orden.customer.nombre if orden.customer else "Clienta"
    cliente_tel = orden.customer.telefono if orden.customer else None

    lineas_items = []
    for it in orden.items:
        nom_prod = it.product.nombre if it.product else f"Producto #{it.product_id}"
        if it.variant:
            nom_prod = f"{nom_prod} (Tono/Color: {it.variant.nombre_variante})"
        lineas_items.append(f"\u2022 {it.cantidad}x {nom_prod} - ${it.subtotal:.2f}")

    if orden.entrega_por_confirmar or (not orden.fecha_entrega and not orden.lugar_entrega):
        texto_entrega = (
            "\U0001F4CD *Entrega:* Por confirmar "
            "(av\u00edsanos qu\u00e9 d\u00eda y punto de entrega te queda mejor)."
        )
    else:
        partes_ent = []
        if orden.fecha_entrega:
            partes_ent.append(f"\U0001F4C5 Fecha: {orden.fecha_entrega}")
        if orden.lugar_entrega:
            partes_ent.append(f"\U0001F4CD Lugar: {orden.lugar_entrega}")
        texto_entrega = " \u00b7 ".join(partes_ent)

    whatsapp_texto = (
        f"\u00a1Hola *{cliente_nombre}*! \U0001F49C\u2728\n\n"
        f"Tu apartado *#{orden.id}* en *ISANOX Beauty* ha sido *APROBADO* "
        f"y tus productos ya est\u00e1n apartados para ti \U0001F6CD\uFE0F\n\n"
        + "\n".join(lineas_items)
        + f"\n\n\U0001F4B0 *Total:* ${orden.total_orden:.2f}\n"
        + f"{texto_entrega}\n\n"
        + "\u00a1Gracias por tu preferencia en *ISANOX Beauty*! \U0001F49C"
    )
    whatsapp_url = _construir_whatsapp_url(cliente_tel, whatsapp_texto)

    return schemas.AprobarApartadoResponse(
        mensaje="Apartado aprobado y stock descontado correctamente.",
        order_id=orden.id,
        estado=orden.estado,
        cliente_nombre=cliente_nombre,
        cliente_telefono=cliente_tel,
        whatsapp_url=whatsapp_url,
        whatsapp_texto=whatsapp_texto,
    )


@app.post("/api/admin/apartados/{order_id}/rechazar", tags=["Admin - Solicitudes Tienda"])
def rechazar_apartado_web(
    order_id: int,
    payload: Optional[schemas.RechazarApartadoRequest] = None,
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    orden = db.get(models.Order, order_id)
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")
    if orden.estado != "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden rechazar solicitudes pendientes de aprobación (estado actual: {orden.estado}).",
        )

    orden.estado = "CANCELADO"
    orden.saldo_pendiente = 0.0
    if payload and payload.motivo and payload.motivo.strip():
        motivo_txt = f"Rechazado: {payload.motivo.strip()}"
        orden.observaciones = (
            f"{orden.observaciones} | {motivo_txt}" if orden.observaciones else motivo_txt
        )

    db.commit()
    return {
        "mensaje": "Solicitud rechazada y marcada como cancelada (sin alterar inventario).",
        "order_id": orden.id,
        "estado": orden.estado,
    }


@app.post("/api/admin/apartados/{order_id}/entregar", tags=["Admin - Solicitudes Tienda"])
def marcar_apartado_entregado(
    order_id: int,
    db: Session = Depends(get_db),
    _admin: models.User = Depends(auth.require_admin),
):
    orden = (
        db.query(models.Order)
        .options(joinedload(models.Order.items))
        .filter(models.Order.id == order_id)
        .first()
    )
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")
    if orden.estado in ESTADOS_CANCELADOS or orden.estado == "PENDIENTE_APROBACION":
        raise HTTPException(
            status_code=400,
            detail=f"No se puede marcar como entregado un pedido en estado '{orden.estado}'.",
        )

    # Si aún tenía stock en apartadas (ej. APROBADO o Pendiente), pasarlo a vendidas
    if orden.estado in ESTADOS_ACTIVOS_CON_STOCK:
        productos_a_sincronizar = set()
        for item in orden.items:
            if item.variant_id is not None:
                var = db.get(models.ProductVariant, item.variant_id)
                if var:
                    var.piezas_apartadas = max(0, var.piezas_apartadas - item.cantidad)
                    var.piezas_vendidas += item.cantidad
                    productos_a_sincronizar.add(item.product_id)
            else:
                prod = db.get(models.Product, item.product_id)
                if prod:
                    prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
                    prod.piezas_vendidas += item.cantidad
        db.flush()
        for pid in productos_a_sincronizar:
            prod = db.get(models.Product, pid)
            if prod:
                _sincronizar_stock_producto(prod, db)

    orden.estado = "ENTREGADO"
    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Pedido marcado como ENTREGADO.",
        "order_id": orden.id,
        "estado": orden.estado,
    }


# ==========================================
# 1. INVENTARIO, FOTOS Y VARIANTES (ADMIN)
# ==========================================

@app.get("/productos", tags=["1. Inventario"])
def obtener_inventario(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    productos = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).order_by(models.Product.id.asc()).all()

    costo_existencias = sum(p.costo_por_pieza * p.piezas_disponibles for p in productos)
    valor_venta = sum(p.precio_publico * p.piezas_disponibles for p in productos)
    return {
        "resumen": {
            "total_productos": len(productos),
            "piezas_disponibles": sum(p.piezas_disponibles for p in productos),
            "piezas_apartadas": sum(p.piezas_apartadas for p in productos),
            "piezas_vendidas": sum(p.piezas_vendidas for p in productos),
            "costo_existencias": round(costo_existencias, 2),
            "valor_potencial_venta": round(valor_venta, 2),
            "ganancia_potencial": round(valor_venta - costo_existencias, 2),
        },
        "productos": [_serializar_producto(p, incluir_variantes=True) for p in productos],
    }


@app.post("/productos", tags=["1. Inventario"])
def crear_producto(
    item: schemas.ProductCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    nombre_limpio = item.nombre.strip()
    if not nombre_limpio:
        raise HTTPException(status_code=400, detail="El nombre del producto es obligatorio")

    existente = db.query(models.Product).filter(
        func.lower(models.Product.nombre) == nombre_limpio.lower()
    ).first()
    if existente:
        raise HTTPException(
            status_code=400,
            detail=f"Ya existe un producto con el nombre '{nombre_limpio}'",
        )

    costo_unitario = (
        round(item.precio_paquete / item.piezas_por_paquete, 4)
        if item.piezas_por_paquete > 0
        else 0.0
    )
    presentacion_final = (
        item.presentacion_compra.strip()
        if item.presentacion_compra and item.presentacion_compra.strip()
        else (item.presentacion.strip() if item.presentacion and item.presentacion.strip() else "Paquete completo")
    )
    categoria_final = (
        item.categoria.strip()
        if item.categoria and item.categoria.strip()
        else "General"
    )
    subcategoria_final = (
        item.subcategoria.strip()
        if item.subcategoria and item.subcategoria.strip()
        else None
    )
    nuevo = models.Product(
        nombre=nombre_limpio,
        descripcion=item.descripcion.strip() if item.descripcion else None,
        categoria=categoria_final,
        subcategoria=subcategoria_final,
        precio_publico=item.precio_publico,
        presentacion=presentacion_final,
        presentacion_compra=presentacion_final,
        piezas_por_paquete=item.piezas_por_paquete,
        precio_paquete=item.precio_paquete,
        costo_por_pieza=costo_unitario,
        activo=item.activo,
        piezas_disponibles=item.piezas_disponibles,
        piezas_vendidas=item.piezas_vendidas,
    )
    db.add(nuevo)
    db.flush()

    if item.variantes:
        nombres_vistos = set()
        for v in item.variantes:
            v_nom = v.nombre_variante.strip()
            if not v_nom:
                continue
            key = _normalizar_nombre(v_nom)
            if key in nombres_vistos:
                raise HTTPException(
                    status_code=400,
                    detail=f"Variante duplicada '{v_nom}' en el mismo producto",
                )
            nombres_vistos.add(key)
            if v.piezas_disponibles < 0:
                raise HTTPException(
                    status_code=400,
                    detail="Las piezas disponibles de una variante no pueden ser negativas",
                )
            db.add(
                models.ProductVariant(
                    product_id=nuevo.id,
                    nombre_variante=v_nom,
                    color_hex=v.color_hex,
                    imagen_url=v.imagen_url,
                    activo=v.activo,
                    piezas_disponibles=v.piezas_disponibles,
                )
            )
        db.flush()
        _sincronizar_stock_producto(nuevo, db)

    db.commit()
    prod_cargado = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).filter(models.Product.id == nuevo.id).first()
    return _serializar_producto(prod_cargado, incluir_variantes=True)


@app.patch("/productos/{product_id}", tags=["1. Inventario"])
def actualizar_producto(
    product_id: int,
    data: schemas.ProductUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    prod = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).filter(models.Product.id == product_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    if data.nombre is not None:
        nombre_limpio = data.nombre.strip()
        if not nombre_limpio:
            raise HTTPException(status_code=400, detail="El nombre del producto no puede estar vacío")
        duplicado = db.query(models.Product).filter(
            func.lower(models.Product.nombre) == nombre_limpio.lower(),
            models.Product.id != product_id,
        ).first()
        if duplicado:
            raise HTTPException(
                status_code=400,
                detail=f"Ya existe otro producto llamado '{nombre_limpio}'",
            )
        prod.nombre = nombre_limpio

    if data.descripcion is not None:
        prod.descripcion = data.descripcion.strip() or None
    if data.categoria is not None:
        prod.categoria = data.categoria.strip() or "General"
    if data.subcategoria is not None:
        prod.subcategoria = data.subcategoria.strip() or None
    if data.activo is not None:
        prod.activo = data.activo
    if data.presentacion_compra is not None:
        pres = data.presentacion_compra.strip()
        prod.presentacion_compra = pres
        prod.presentacion = pres
    elif data.presentacion is not None:
        pres = data.presentacion.strip()
        prod.presentacion = pres
        prod.presentacion_compra = pres
    if data.precio_publico is not None:
        if data.precio_publico < 0:
            raise HTTPException(status_code=400, detail="El precio al público no puede ser negativo")
        prod.precio_publico = data.precio_publico
    if data.precio_paquete is not None:
        if data.precio_paquete < 0:
            raise HTTPException(status_code=400, detail="El precio de paquete no puede ser negativo")
        prod.precio_paquete = data.precio_paquete
    if data.piezas_por_paquete is not None:
        if data.piezas_por_paquete <= 0:
            raise HTTPException(status_code=400, detail="Las piezas por paquete deben ser mayores a 0")
        prod.piezas_por_paquete = data.piezas_por_paquete
    if data.piezas_disponibles is not None:
        if data.piezas_disponibles < 0:
            raise HTTPException(status_code=400, detail="Las piezas disponibles no pueden ser negativas")
        if len(prod.variants) == 0:
            prod.piezas_disponibles = data.piezas_disponibles

    prod.costo_por_pieza = (
        round(prod.precio_paquete / prod.piezas_por_paquete, 4)
        if prod.piezas_por_paquete > 0
        else 0.0
    )

    if len(prod.variants) > 0:
        _sincronizar_stock_producto(prod, db)

    db.commit()
    db.refresh(prod)
    return _serializar_producto(prod, incluir_variantes=True)


@app.post("/productos/{product_id}/imagen", tags=["1. Inventario"])
def subir_imagen_producto(
    product_id: int,
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    prod = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).filter(models.Product.id == product_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Formato no soportado. Sube una imagen JPG, PNG, WEBP o GIF.",
        )

    contenido = file.file.read()
    if not contenido:
        raise HTTPException(status_code=400, detail="El archivo de imagen está vacío")
    if len(contenido) > MAX_IMAGE_SIZE_BYTES:
        raise HTTPException(status_code=400, detail="La imagen supera el tamaño máximo de 6 MB")

    os.makedirs(PRODUCTS_UPLOADS_DIR, exist_ok=True)

    if prod.imagen_url and prod.imagen_url.startswith("/uploads/products/"):
        old_file = PRODUCTS_UPLOADS_DIR / Path(prod.imagen_url).name
        if old_file.is_file():
            try:
                old_file.unlink()
            except OSError:
                pass

    filename = f"prod_{product_id}_{uuid.uuid4().hex[:10]}{ext}"
    dest_path = PRODUCTS_UPLOADS_DIR / filename
    dest_path.write_bytes(contenido)

    prod.imagen_url = f"/uploads/products/{filename}"
    db.commit()
    db.refresh(prod)

    base = str(request.base_url).rstrip("/")
    return {
        "mensaje": "Imagen actualizada correctamente",
        "imagen_url": prod.imagen_url,
        "full_url": f"{base}{prod.imagen_url}",
        "producto": _serializar_producto(prod, incluir_variantes=True),
    }


@app.post("/productos/{product_id}/variantes", tags=["1. Inventario"])
def crear_variante(
    product_id: int,
    data: schemas.VariantCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    prod = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).filter(models.Product.id == product_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    nombre_limpio = data.nombre_variante.strip()
    if not nombre_limpio:
        raise HTTPException(status_code=400, detail="El nombre del color o modelo es obligatorio")
    if data.piezas_disponibles < 0:
        raise HTTPException(status_code=400, detail="Las piezas disponibles no pueden ser negativas")

    norm = _normalizar_nombre(nombre_limpio)
    if any(_normalizar_nombre(v.nombre_variante) == norm for v in prod.variants):
        raise HTTPException(
            status_code=400,
            detail=f"Ya existe la variante '{nombre_limpio}' en este producto",
        )

    variante = models.ProductVariant(
        product_id=prod.id,
        nombre_variante=nombre_limpio,
        color_hex=data.color_hex,
        imagen_url=data.imagen_url,
        activo=data.activo,
        piezas_disponibles=data.piezas_disponibles,
    )
    db.add(variante)
    db.flush()
    _sincronizar_stock_producto(prod, db)
    db.commit()
    db.refresh(variante)
    return _serializar_variante(variante)


@app.patch("/variantes/{variant_id}", tags=["1. Inventario"])
def actualizar_variante(
    variant_id: int,
    data: schemas.VariantUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    variante = db.get(models.ProductVariant, variant_id)
    if not variante:
        raise HTTPException(status_code=404, detail="Variante no encontrada")

    prod = db.query(models.Product).options(
        joinedload(models.Product.variants)
    ).filter(models.Product.id == variante.product_id).first()

    if data.nombre_variante is not None:
        nombre_limpio = data.nombre_variante.strip()
        if not nombre_limpio:
            raise HTTPException(status_code=400, detail="El nombre de la variante no puede estar vacío")
        norm = _normalizar_nombre(nombre_limpio)
        if any(
            v.id != variant_id and _normalizar_nombre(v.nombre_variante) == norm
            for v in prod.variants
        ):
            raise HTTPException(
                status_code=400,
                detail=f"Ya existe otra variante llamada '{nombre_limpio}' en este producto",
            )
        variante.nombre_variante = nombre_limpio

    if data.piezas_disponibles is not None:
        if data.piezas_disponibles < 0:
            raise HTTPException(status_code=400, detail="Las piezas disponibles no pueden ser negativas")
        variante.piezas_disponibles = data.piezas_disponibles

    if data.color_hex is not None:
        variante.color_hex = data.color_hex.strip() or None
    if data.imagen_url is not None:
        variante.imagen_url = data.imagen_url
    if data.activo is not None:
        variante.activo = data.activo

    db.flush()
    _sincronizar_stock_producto(prod, db)
    db.commit()
    db.refresh(variante)
    return _serializar_variante(variante)


@app.delete("/variantes/{variant_id}", tags=["1. Inventario"])
def eliminar_variante(
    variant_id: int,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    variante = db.get(models.ProductVariant, variant_id)
    if not variante:
        raise HTTPException(status_code=404, detail="Variante no encontrada")

    en_pedidos = db.query(models.OrderItem).filter(
        models.OrderItem.variant_id == variant_id
    ).count()
    if en_pedidos > 0:
        raise HTTPException(
            status_code=400,
            detail="No se puede eliminar esta variante porque tiene pedidos registrados. Deja su stock en 0 en su lugar.",
        )

    prod = db.get(models.Product, variante.product_id)
    db.delete(variante)
    db.flush()

    restantes = db.query(models.ProductVariant).filter(
        models.ProductVariant.product_id == prod.id
    ).all()
    if len(restantes) > 0:
        _sincronizar_stock_producto(prod, db)
    else:
        prod.piezas_disponibles = 0

    db.commit()
    return {"mensaje": "Variante eliminada", "variant_id": variant_id}


# ==========================================
# 2. APARTADOS Y VENTAS DIRECTAS (POS ADMIN)
# ==========================================

@app.get("/clientas-pedidos", tags=["2. Apartados y Ventas"])
def obtener_clientas_con_pedidos(
    solo_pendientes: bool = False,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    clientas = db.query(models.Customer).options(
        joinedload(models.Customer.orders)
        .joinedload(models.Order.items)
        .joinedload(models.OrderItem.product),
        joinedload(models.Customer.orders)
        .joinedload(models.Order.items)
        .joinedload(models.OrderItem.variant),
        joinedload(models.Customer.orders)
        .joinedload(models.Order.payments),
    ).all()

    resultado = []
    for c in clientas:
        pedidos_ordenados = sorted(
            c.orders,
            key=lambda o: (o.fecha_creacion, o.id),
            reverse=True,
        )

        saldo_pendiente_total = round(
            sum(o.saldo_pendiente for o in pedidos_ordenados if o.estado in ESTADOS_ACTIVOS_CON_STOCK),
            2,
        )
        total_historico_comprado = round(
            sum(
                o.total_orden
                for o in pedidos_ordenados
                if o.estado not in ESTADOS_CANCELADOS and o.estado != "PENDIENTE_APROBACION"
            ),
            2,
        )
        pedidos_pendientes_count = sum(
            1 for o in pedidos_ordenados if o.estado in ESTADOS_ACTIVOS_CON_STOCK
        )
        pedidos_liquidados_count = sum(
            1 for o in pedidos_ordenados if o.estado in ESTADOS_FINALIZADOS
        )
        pedidos_cancelados_count = sum(
            1 for o in pedidos_ordenados if o.estado in ESTADOS_CANCELADOS
        )

        if solo_pendientes and saldo_pendiente_total <= 0:
            continue

        resultado.append({
            "id": c.id,
            "nombre": c.nombre,
            "telefono": c.telefono,
            "saldo_pendiente_total": saldo_pendiente_total,
            "total_historico_comprado": total_historico_comprado,
            "pedidos_pendientes_count": pedidos_pendientes_count,
            "pedidos_liquidados_count": pedidos_liquidados_count,
            "pedidos_cancelados_count": pedidos_cancelados_count,
            "pedidos": [_serializar_orden(o) for o in pedidos_ordenados],
        })

    resultado.sort(
        key=lambda c: (
            0 if c["saldo_pendiente_total"] > 0 else 1,
            -c["saldo_pendiente_total"],
            _normalizar_nombre(c["nombre"]),
        )
    )
    return resultado


@app.get("/apartados", tags=["2. Apartados y Ventas"])
def obtener_apartados(
    estado: Optional[str] = None,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    query = db.query(models.Order).options(
        joinedload(models.Order.customer),
        joinedload(models.Order.items).joinedload(models.OrderItem.product),
        joinedload(models.Order.items).joinedload(models.OrderItem.variant),
        joinedload(models.Order.payments),
    )
    if estado:
        query = query.filter(models.Order.estado == estado)
    ordenes = query.order_by(models.Order.id.desc()).all()
    return [_serializar_orden(o) for o in ordenes]


def _validar_items_y_stock(items: List[schemas.OrderItemInput], db: Session):
    """Valida existencia de producto/variante y stock acumulado antes de descontar."""
    if not items:
        raise HTTPException(status_code=400, detail="Debes incluir al menos un producto")

    req_por_clave = {}
    for item in items:
        if item.cantidad <= 0:
            raise HTTPException(status_code=400, detail="La cantidad de cada producto debe ser mayor a 0")
        clave = (item.product_id, item.variant_id)
        req_por_clave[clave] = req_por_clave.get(clave, 0) + item.cantidad

    productos_map = {}
    variantes_map = {}

    for (pid, vid), cant_total in req_por_clave.items():
        prod = productos_map.get(pid)
        if not prod:
            prod = db.query(models.Product).options(
                joinedload(models.Product.variants)
            ).filter(models.Product.id == pid).first()
            if not prod:
                raise HTTPException(status_code=404, detail=f"Producto ID {pid} no encontrado")
            productos_map[pid] = prod

        tiene_variantes = len(prod.variants) > 0
        if tiene_variantes:
            if vid is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"Debes seleccionar un color o modelo para '{prod.nombre}'",
                )
            var = next((v for v in prod.variants if v.id == vid), None)
            if not var:
                raise HTTPException(
                    status_code=404,
                    detail=f"La variante ID {vid} no pertenece al producto '{prod.nombre}'",
                )
            if var.piezas_disponibles < cant_total:
                raise HTTPException(
                    status_code=400,
                    detail=f"Stock insuficiente para '{prod.nombre} ({var.nombre_variante})'. Disponibles: {var.piezas_disponibles}",
                )
            variantes_map[vid] = var
        else:
            if vid is not None:
                raise HTTPException(
                    status_code=400,
                    detail=f"El producto '{prod.nombre}' no maneja variantes",
                )
            if prod.piezas_disponibles < cant_total:
                raise HTTPException(
                    status_code=400,
                    detail=f"Stock insuficiente para '{prod.nombre}'. Disponibles: {prod.piezas_disponibles}",
                )

    return productos_map, variantes_map


@app.post("/apartados", tags=["2. Apartados y Ventas"])
def crear_apartado_o_venta(
    data: schemas.OrderCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    nombre_limpio = " ".join(data.cliente_nombre.strip().split())
    if not nombre_limpio:
        raise HTTPException(status_code=400, detail="El nombre de la clienta es obligatorio")

    productos_map, variantes_map = _validar_items_y_stock(data.items, db)

    tel_limpio = _limpiar_telefono_mx(data.telefono)
    clienta = None
    if tel_limpio:
        clienta = db.query(models.Customer).filter(models.Customer.telefono == tel_limpio).first()

    if not clienta:
        nombre_norm = _normalizar_nombre(nombre_limpio)
        clientas_existentes = db.query(models.Customer).all()
        clienta = next(
            (c for c in clientas_existentes if _normalizar_nombre(c.nombre) == nombre_norm),
            None,
        )

    if not clienta:
        clienta = models.Customer(nombre=nombre_limpio, telefono=tel_limpio)
        db.add(clienta)
        db.flush()
    elif tel_limpio and not clienta.telefono:
        otro_con_tel = db.query(models.Customer).filter(
            models.Customer.telefono == tel_limpio,
            models.Customer.id != clienta.id,
        ).first()
        if not otro_con_tel:
            clienta.telefono = tel_limpio

    fecha_op = data.fecha_creacion or date.today()
    nueva_orden = models.Order(
        customer_id=clienta.id,
        fecha_creacion=fecha_op,
        fecha_limite=data.fecha_limite,
        fecha_entrega=data.fecha_entrega,
        lugar_entrega=data.lugar_entrega,
        entrega_por_confirmar=data.entrega_por_confirmar,
        origen="POS",
        estado="Pendiente",
        observaciones=data.observaciones,
    )
    db.add(nueva_orden)
    db.flush()

    total_orden = 0.0
    costo_total = 0.0
    productos_a_sincronizar = set()

    for item in data.items:
        prod = productos_map[item.product_id]
        precio_unit = item.precio_unitario if item.precio_unitario is not None else prod.precio_publico
        subtotal = round(precio_unit * item.cantidad, 2)
        costo_sub = round(prod.costo_por_pieza * item.cantidad, 2)

        detalle = models.OrderItem(
            order_id=nueva_orden.id,
            product_id=prod.id,
            variant_id=item.variant_id,
            cantidad=item.cantidad,
            precio_unitario=precio_unit,
            costo_pieza=prod.costo_por_pieza,
            subtotal=subtotal,
            costo_subtotal=costo_sub,
            ganancia_bruta=round(subtotal - costo_sub, 2),
        )
        db.add(detalle)
        total_orden += subtotal
        costo_total += costo_sub

        if item.variant_id is not None:
            var = variantes_map[item.variant_id]
            var.piezas_disponibles -= item.cantidad
            var.piezas_apartadas += item.cantidad
            productos_a_sincronizar.add(prod.id)
        else:
            prod.piezas_disponibles -= item.cantidad
            prod.piezas_apartadas += item.cantidad

    nueva_orden.total_orden = round(total_orden, 2)
    nueva_orden.costo_total = round(costo_total, 2)
    nueva_orden.total_pagado = round(data.anticipo, 2)
    nueva_orden.saldo_pendiente = round(total_orden - data.anticipo, 2)

    if data.anticipo > 0:
        pago = models.Payment(
            order_id=nueva_orden.id,
            fecha=fecha_op,
            monto=round(data.anticipo, 2),
            notas="Anticipo / Pago inicial",
        )
        db.add(pago)

    if nueva_orden.saldo_pendiente <= 0:
        nueva_orden.estado = "Liquidado"
        nueva_orden.saldo_pendiente = 0.0
        for item in data.items:
            if item.variant_id is not None:
                var = variantes_map[item.variant_id]
                var.piezas_apartadas = max(0, var.piezas_apartadas - item.cantidad)
                var.piezas_vendidas += item.cantidad
                productos_a_sincronizar.add(item.product_id)
            else:
                prod = productos_map[item.product_id]
                prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
                prod.piezas_vendidas += item.cantidad

    db.flush()
    for pid in productos_a_sincronizar:
        _sincronizar_stock_producto(productos_map[pid], db)

    db.commit()
    orden_cargada = db.query(models.Order).options(
        joinedload(models.Order.customer),
        joinedload(models.Order.items).joinedload(models.OrderItem.product),
        joinedload(models.Order.items).joinedload(models.OrderItem.variant),
        joinedload(models.Order.payments),
    ).filter(models.Order.id == nueva_orden.id).first()
    return _serializar_orden(orden_cargada)


@app.post("/apartados/{order_id}/abonos", tags=["2. Apartados y Ventas"])
def registrar_abono(
    order_id: int,
    abono: schemas.PaymentCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado not in ESTADOS_ACTIVOS_CON_STOCK:
        raise HTTPException(status_code=400, detail=f"El pedido está en estado '{orden.estado}' y no admite abonos")

    nuevo_pago = models.Payment(
        order_id=orden.id,
        fecha=abono.fecha or date.today(),
        monto=round(abono.monto, 2),
        notas=abono.notas or "Abono a apartado",
    )
    db.add(nuevo_pago)

    orden.total_pagado = round(orden.total_pagado + abono.monto, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - orden.total_pagado), 2)

    if orden.saldo_pendiente == 0:
        orden.estado = "Liquidado"
        productos_a_sincronizar = set()
        for item in orden.items:
            if item.variant_id is not None:
                var = db.get(models.ProductVariant, item.variant_id)
                if var:
                    var.piezas_apartadas = max(0, var.piezas_apartadas - item.cantidad)
                    var.piezas_vendidas += item.cantidad
                    productos_a_sincronizar.add(item.product_id)
            else:
                prod = db.get(models.Product, item.product_id)
                if prod:
                    prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
                    prod.piezas_vendidas += item.cantidad
        db.flush()
        for pid in productos_a_sincronizar:
            prod = db.get(models.Product, pid)
            if prod:
                _sincronizar_stock_producto(prod, db)

    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Abono registrado",
        "nuevo_saldo": orden.saldo_pendiente,
        "estado": orden.estado,
    }


@app.post("/apartados/{order_id}/items", tags=["2. Apartados y Ventas"])
def agregar_productos_apartado(
    order_id: int,
    data: schemas.OrderAddItems,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado not in ESTADOS_ACTIVOS_CON_STOCK:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden agregar productos a apartados pendientes o aprobados (estado actual: {orden.estado})",
        )

    productos_map, variantes_map = _validar_items_y_stock(data.items, db)

    monto_agregado = 0.0
    costo_agregado = 0.0
    productos_a_sincronizar = set()

    for item in data.items:
        prod = productos_map[item.product_id]
        precio_unit = item.precio_unitario if item.precio_unitario is not None else prod.precio_publico
        subtotal = round(precio_unit * item.cantidad, 2)
        costo_sub = round(prod.costo_por_pieza * item.cantidad, 2)

        existente = next(
            (
                it for it in orden.items
                if it.product_id == prod.id
                and it.variant_id == item.variant_id
                and abs(it.precio_unitario - precio_unit) < 0.001
                and abs(it.costo_pieza - prod.costo_por_pieza) < 0.001
            ),
            None,
        )
        if existente:
            existente.cantidad += item.cantidad
            existente.subtotal = round(existente.subtotal + subtotal, 2)
            existente.costo_subtotal = round(existente.costo_subtotal + costo_sub, 2)
            existente.ganancia_bruta = round(existente.subtotal - existente.costo_subtotal, 2)
        else:
            detalle = models.OrderItem(
                order_id=orden.id,
                product_id=prod.id,
                variant_id=item.variant_id,
                cantidad=item.cantidad,
                precio_unitario=precio_unit,
                costo_pieza=prod.costo_por_pieza,
                subtotal=subtotal,
                costo_subtotal=costo_sub,
                ganancia_bruta=round(subtotal - costo_sub, 2),
            )
            db.add(detalle)
            orden.items.append(detalle)

        if item.variant_id is not None:
            var = variantes_map[item.variant_id]
            var.piezas_disponibles -= item.cantidad
            var.piezas_apartadas += item.cantidad
            productos_a_sincronizar.add(prod.id)
        else:
            prod.piezas_disponibles -= item.cantidad
            prod.piezas_apartadas += item.cantidad

        monto_agregado += subtotal
        costo_agregado += costo_sub

    orden.total_orden = round(orden.total_orden + monto_agregado, 2)
    orden.costo_total = round(orden.costo_total + costo_agregado, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - orden.total_pagado), 2)

    db.flush()
    for pid in productos_a_sincronizar:
        _sincronizar_stock_producto(productos_map[pid], db)

    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Productos agregados al apartado",
        "order_id": orden.id,
        "monto_agregado": round(monto_agregado, 2),
        "nuevo_total": orden.total_orden,
        "nuevo_saldo": orden.saldo_pendiente,
    }


@app.post("/apartados/{order_id}/cancelar", tags=["2. Apartados y Ventas"])
def cancelar_apartado(
    order_id: int,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")

    if orden.estado == "PENDIENTE_APROBACION":
        orden.estado = "CANCELADO"
        orden.saldo_pendiente = 0.0
        db.commit()
        return {
            "mensaje": "Solicitud pendiente cancelada (no tenía stock descontado)",
            "order_id": orden.id,
            "estado": orden.estado,
        }

    if orden.estado not in ESTADOS_ACTIVOS_CON_STOCK:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden cancelar apartados pendientes o aprobados (estado actual: {orden.estado})",
        )

    orden.estado = "CANCELADO" if orden.origen == "TIENDA_WEB" else "Cancelado"
    orden.saldo_pendiente = 0.0

    productos_a_sincronizar = set()
    for item in orden.items:
        if item.variant_id is not None:
            var = db.get(models.ProductVariant, item.variant_id)
            if var:
                var.piezas_apartadas = max(0, var.piezas_apartadas - item.cantidad)
                var.piezas_disponibles += item.cantidad
                productos_a_sincronizar.add(item.product_id)
        else:
            prod = db.get(models.Product, item.product_id)
            if prod:
                prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
                prod.piezas_disponibles += item.cantidad

    db.flush()
    for pid in productos_a_sincronizar:
        prod = db.get(models.Product, pid)
        if prod:
            _sincronizar_stock_producto(prod, db)

    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Apartado cancelado y stock devuelto al inventario",
        "order_id": orden.id,
        "estado": orden.estado,
    }


# ==========================================
# 3. GASTOS Y MATERIA PRIMA (ADMIN)
# ==========================================

def _obtener_montos_gasto(g: models.Expense) -> tuple[float, float]:
    mv = float(g.monto_ventas or 0.0)
    mp = float(g.monto_aportacion_personal or 0.0)
    total = float(g.costo_total or 0.0)
    if mv == 0.0 and mp == 0.0 and total > 0:
        if g.es_recuperable:
            return 0.0, round(total, 2)
        return round(total, 2), 0.0
    return round(mv, 2), round(mp, 2)


def _serializar_gasto(g: models.Expense) -> dict:
    mv, mp = _obtener_montos_gasto(g)
    return {
        "id": g.id,
        "fecha": g.fecha,
        "concepto": g.concepto,
        "cantidad_comprada": g.cantidad_comprada,
        "costo_total": round(float(g.costo_total or 0.0), 2),
        "monto_ventas": mv,
        "monto_aportacion_personal": mp,
        "categoria": g.categoria,
        "es_recuperable": bool(g.es_recuperable or mp > 0),
    }


def _normalizar_montos_gasto(
    costo_total: Optional[float],
    monto_ventas: Optional[float],
    monto_aportacion_personal: Optional[float],
    es_recuperable: bool,
) -> tuple[float, float, float, bool]:
    if monto_ventas is not None or monto_aportacion_personal is not None:
        mv = round(max(0.0, float(monto_ventas or 0.0)), 2)
        mp = round(max(0.0, float(monto_aportacion_personal or 0.0)), 2)
        total = round(mv + mp, 2)
        if total <= 0:
            raise HTTPException(
                status_code=400,
                detail="El monto total del movimiento debe ser mayor a $0",
            )
        rec = True if mp > 0 else bool(es_recuperable)
        return total, mv, mp, rec

    total = round(float(costo_total or 0.0), 2)
    if total <= 0:
        raise HTTPException(status_code=400, detail="El costo total debe ser mayor a $0")

    if es_recuperable:
        return total, 0.0, total, True
    return total, total, 0.0, False


def _calcular_resumen_gastos(gastos: List[models.Expense], db: Session) -> dict:
    total_aportacion_personal = 0.0
    total_inversion_mercancia = 0.0
    mercancia_desde_ventas = 0.0
    mercancia_aportacion_personal = 0.0
    total_gastos_operativos = 0.0
    total_general = 0.0

    for g in gastos:
        mv, mp = _obtener_montos_gasto(g)
        total_item = round(float(g.costo_total or 0.0), 2)
        total_general += total_item
        total_aportacion_personal += mp

        if g.categoria == models.ExpenseCategory.COMPRA_MERCANCIA:
            total_inversion_mercancia += total_item
            mercancia_desde_ventas += mv
            mercancia_aportacion_personal += mp
        elif g.categoria == models.ExpenseCategory.OPERATIVO_DIARIO:
            total_gastos_operativos += total_item

    cortes_etapa1 = db.query(models.WeeklyCut).filter(models.WeeklyCut.etapa == 1).all()
    total_recuperado_cortes = sum(float(c.monto_recuperacion_o_ahorro or 0.0) for c in cortes_etapa1)

    falta_por_recuperar = max(0.0, total_aportacion_personal - total_recuperado_cortes)
    porcentaje_recuperado = (
        min(100.0, (total_recuperado_cortes / total_aportacion_personal) * 100.0)
        if total_aportacion_personal > 0
        else 100.0
    )

    return {
        "total_aportacion_personal": round(total_aportacion_personal, 2),
        "total_recuperado_cortes": round(total_recuperado_cortes, 2),
        "falta_por_recuperar": round(falta_por_recuperar, 2),
        "porcentaje_recuperado": round(porcentaje_recuperado, 1),
        "total_inversion_mercancia": round(total_inversion_mercancia, 2),
        "mercancia_desde_ventas": round(mercancia_desde_ventas, 2),
        "mercancia_aportacion_personal": round(mercancia_aportacion_personal, 2),
        "total_gastos_operativos": round(total_gastos_operativos, 2),
        "total_general": round(total_general, 2),
        "cantidad_movimientos": len(gastos),
    }


@app.post("/gastos", tags=["3. Gastos y Materia Prima"])
def registrar_gasto(
    gasto: schemas.ExpenseCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    concepto_limpio = gasto.concepto.strip()
    if not concepto_limpio:
        raise HTTPException(status_code=400, detail="El concepto del gasto es obligatorio")

    total, mv, mp, rec = _normalizar_montos_gasto(
        gasto.costo_total,
        gasto.monto_ventas,
        gasto.monto_aportacion_personal,
        gasto.es_recuperable,
    )

    nuevo = models.Expense(
        fecha=gasto.fecha or date.today(),
        concepto=concepto_limpio,
        cantidad_comprada=gasto.cantidad_comprada,
        costo_total=total,
        monto_ventas=mv,
        monto_aportacion_personal=mp,
        categoria=gasto.categoria,
        es_recuperable=rec,
    )
    db.add(nuevo)
    db.commit()
    db.refresh(nuevo)
    return _serializar_gasto(nuevo)


@app.get("/gastos/resumen", tags=["3. Gastos y Materia Prima"])
def obtener_resumen_gastos(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    gastos = db.query(models.Expense).all()
    return _calcular_resumen_gastos(gastos, db)


@app.get("/gastos", tags=["3. Gastos y Materia Prima"])
def obtener_gastos(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    gastos = db.query(models.Expense).order_by(
        models.Expense.fecha.desc(),
        models.Expense.id.desc(),
    ).all()
    return {
        "resumen": _calcular_resumen_gastos(gastos, db),
        "gastos": [_serializar_gasto(g) for g in gastos],
    }


@app.patch("/gastos/{expense_id}", tags=["3. Gastos y Materia Prima"])
def actualizar_gasto(
    expense_id: int,
    data: schemas.ExpenseUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    gasto = db.get(models.Expense, expense_id)
    if not gasto:
        raise HTTPException(status_code=404, detail="Gasto no encontrado")

    if data.concepto is not None:
        concepto_limpio = data.concepto.strip()
        if not concepto_limpio:
            raise HTTPException(status_code=400, detail="El concepto no puede estar vacío")
        gasto.concepto = concepto_limpio

    if data.cantidad_comprada is not None:
        gasto.cantidad_comprada = data.cantidad_comprada.strip()
    if data.categoria is not None:
        gasto.categoria = data.categoria
    if data.fecha is not None:
        gasto.fecha = data.fecha

    cambia_montos = (
        data.costo_total is not None
        or data.monto_ventas is not None
        or data.monto_aportacion_personal is not None
        or data.es_recuperable is not None
    )
    if cambia_montos:
        mv_actual, mp_actual = _obtener_montos_gasto(gasto)
        if data.monto_ventas is not None or data.monto_aportacion_personal is not None:
            mv_in = data.monto_ventas if data.monto_ventas is not None else mv_actual
            mp_in = (
                data.monto_aportacion_personal
                if data.monto_aportacion_personal is not None
                else mp_actual
            )
            rec_in = data.es_recuperable if data.es_recuperable is not None else gasto.es_recuperable
            total, mv, mp, rec = _normalizar_montos_gasto(None, mv_in, mp_in, rec_in)
        else:
            costo_in = data.costo_total if data.costo_total is not None else gasto.costo_total
            rec_in = data.es_recuperable if data.es_recuperable is not None else gasto.es_recuperable
            total, mv, mp, rec = _normalizar_montos_gasto(costo_in, None, None, rec_in)

        gasto.costo_total = total
        gasto.monto_ventas = mv
        gasto.monto_aportacion_personal = mp
        gasto.es_recuperable = rec

    db.commit()
    db.refresh(gasto)
    return _serializar_gasto(gasto)


@app.delete("/gastos/{expense_id}", tags=["3. Gastos y Materia Prima"])
def eliminar_gasto(
    expense_id: int,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    gasto = db.get(models.Expense, expense_id)
    if not gasto:
        raise HTTPException(status_code=404, detail="Gasto no encontrado")
    db.delete(gasto)
    db.commit()
    return {"mensaje": "Movimiento eliminado correctamente", "id": expense_id}


# ==========================================
# 4. CORTE SEMANAL AUTOMÁTICO Y ALCANCÍA (ADMIN)
# ==========================================

def _calcular_datos_corte(
    inicio_semana: date,
    fin_semana: date,
    etapa: int,
    efectivo_inicial: float,
    db: Session,
):
    if etapa not in (1, 2):
        raise HTTPException(status_code=400, detail="La etapa debe ser 1 o 2")
    if inicio_semana > fin_semana:
        raise HTTPException(status_code=400, detail="La fecha de inicio no puede ser posterior a la fecha de fin")

    pagos = db.query(models.Payment).options(
        joinedload(models.Payment.order)
    ).filter(
        models.Payment.fecha >= inicio_semana,
        models.Payment.fecha <= fin_semana,
    ).all()

    ventas_cobradas = sum(p.monto for p in pagos)

    costo_vendido = 0.0
    for p in pagos:
        if p.order and p.order.total_orden > 0:
            proporcion_costo = p.order.costo_total / p.order.total_orden
            costo_vendido += p.monto * proporcion_costo

    gastos = db.query(models.Expense).filter(
        models.Expense.fecha >= inicio_semana,
        models.Expense.fecha <= fin_semana,
        models.Expense.categoria == models.ExpenseCategory.OPERATIVO_DIARIO,
    ).all()
    gastos_negocio = sum(g.costo_total for g in gastos)

    ganancia_disp = max(0.0, ventas_cobradas - costo_vendido - gastos_negocio)

    if etapa == 1:
        mi_retiro = ganancia_disp * 0.35
        hermana = ganancia_disp * 0.05
        reinversion = ganancia_disp * 0.30
        recup_o_ahorro = ganancia_disp * 0.30
        etiqueta_fondo = "Recuperación de inversión (30%)"
    else:
        mi_retiro = ganancia_disp * 0.40
        hermana = ganancia_disp * 0.05
        reinversion = ganancia_disp * 0.35
        recup_o_ahorro = ganancia_disp * 0.20
        etiqueta_fondo = "Ahorro del negocio (20%)"

    volver_a_invertir = costo_vendido + reinversion

    return {
        "inicio_semana": inicio_semana,
        "fin_semana": fin_semana,
        "etapa": etapa,
        "efectivo_inicial": round(efectivo_inicial, 2),
        "ventas_cobradas": round(ventas_cobradas, 2),
        "costo_productos_vendidos": round(costo_vendido, 2),
        "gastos_negocio": round(gastos_negocio, 2),
        "ganancia_disponible": round(ganancia_disp, 2),
        "monto_mi_retiro": round(mi_retiro, 2),
        "monto_hermana": round(hermana, 2),
        "monto_reinversion": round(reinversion, 2),
        "monto_recuperacion_o_ahorro": round(recup_o_ahorro, 2),
        "etiqueta_fondo": etiqueta_fondo,
        "volver_a_invertir_con": round(volver_a_invertir, 2),
    }


@app.get("/corte-semanal/calcular", tags=["4. Corte Semanal"])
def calcular_corte_semanal(
    inicio_semana: date,
    fin_semana: date,
    etapa: int = 1,
    efectivo_inicial: float = 0.0,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    calc = _calcular_datos_corte(inicio_semana, fin_semana, etapa, efectivo_inicial, db)
    return {
        "rango": f"{inicio_semana} al {fin_semana}",
        "etapa_aplicada": calc["etapa"],
        "efectivo_inicial_caja": calc["efectivo_inicial"],
        "ventas_cobradas": calc["ventas_cobradas"],
        "costo_productos_vendidos": calc["costo_productos_vendidos"],
        "gastos_del_negocio": calc["gastos_negocio"],
        "ganancia_disponible": calc["ganancia_disponible"],
        "distribucion": {
            "mi_retiro": calc["monto_mi_retiro"],
            "mi_hermana": calc["monto_hermana"],
            "reinversion": calc["monto_reinversion"],
            calc["etiqueta_fondo"]: calc["monto_recuperacion_o_ahorro"],
        },
        "volver_a_invertir_con": calc["volver_a_invertir_con"],
    }


@app.get("/cortes-semanales", tags=["4. Corte Semanal"])
def obtener_cortes_semanales(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    return db.query(models.WeeklyCut).order_by(
        models.WeeklyCut.inicio_semana.desc(),
        models.WeeklyCut.id.desc(),
    ).all()


@app.post("/cortes-semanales", tags=["4. Corte Semanal"])
def guardar_corte_semanal(
    data: schemas.WeeklyCutCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    calc = _calcular_datos_corte(
        data.inicio_semana,
        data.fin_semana,
        data.etapa,
        data.efectivo_inicial,
        db,
    )
    nuevo_corte = models.WeeklyCut(
        inicio_semana=calc["inicio_semana"],
        fin_semana=calc["fin_semana"],
        etapa=calc["etapa"],
        efectivo_inicial=calc["efectivo_inicial"],
        ventas_cobradas=calc["ventas_cobradas"],
        costo_productos_vendidos=calc["costo_productos_vendidos"],
        gastos_negocio=calc["gastos_negocio"],
        ganancia_disponible=calc["ganancia_disponible"],
        monto_mi_retiro=calc["monto_mi_retiro"],
        monto_hermana=calc["monto_hermana"],
        monto_reinversion=calc["monto_reinversion"],
        monto_recuperacion_o_ahorro=calc["monto_recuperacion_o_ahorro"],
        volver_a_invertir_con=calc["volver_a_invertir_con"],
    )
    db.add(nuevo_corte)
    db.commit()
    db.refresh(nuevo_corte)
    return nuevo_corte


ALCANCIA_INICIO_FECHA = date(2026, 11, 9)


@app.get("/alcancia-surtido", tags=["4. Corte Semanal"])
def obtener_alcancia_surtido(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.require_admin),
):
    cortes = db.query(models.WeeklyCut).filter(
        models.WeeklyCut.inicio_semana >= ALCANCIA_INICIO_FECHA
    ).all()
    total_acumulado = sum(c.volver_a_invertir_con for c in cortes)

    compras = db.query(models.Expense).filter(
        models.Expense.categoria == models.ExpenseCategory.COMPRA_MERCANCIA,
        models.Expense.fecha >= ALCANCIA_INICIO_FECHA,
    ).all()
    total_gastado = sum(_obtener_montos_gasto(g)[0] for g in compras)

    saldo_disponible = total_acumulado - total_gastado

    return {
        "fecha_inicio_alcancia": str(ALCANCIA_INICIO_FECHA),
        "total_acumulado_historico": round(total_acumulado, 2),
        "total_gastado_mercancia": round(total_gastado, 2),
        "saldo_disponible_para_surtir": round(saldo_disponible, 2),
        "cortes_contabilizados": len(cortes),
        "compras_contabilizadas": len(compras),
    }
