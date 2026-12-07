import os
import uuid
import unicodedata
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import List, Optional

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload

import auth
import models
from database import SessionLocal, engine, get_db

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
# MIGRACIONES SEGURAS PARA SQLITE EXISTENTE
# ==========================================
def _asegurar_migraciones_sqlite(target_engine=engine) -> None:
    """Crea tablas nuevas y agrega columnas faltantes sin borrar isanox.db."""
    models.Base.metadata.create_all(bind=target_engine)
    if target_engine.dialect.name != "sqlite":
        return

    with target_engine.begin() as conn:
        prod_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(products)")).fetchall()
        }
        if "imagen_url" not in prod_cols:
            conn.execute(text("ALTER TABLE products ADD COLUMN imagen_url VARCHAR(255)"))

        item_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(order_items)")).fetchall()
        }
        if "variant_id" not in item_cols:
            conn.execute(
                text(
                    "ALTER TABLE order_items ADD COLUMN variant_id INTEGER "
                    "REFERENCES product_variants(id)"
                )
            )

        exp_cols = {
            row[1]
            for row in conn.execute(text("PRAGMA table_info(expenses)")).fetchall()
        }
        added_exp_cols = False
        if "monto_ventas" not in exp_cols:
            conn.execute(
                text("ALTER TABLE expenses ADD COLUMN monto_ventas FLOAT NOT NULL DEFAULT 0.0")
            )
            added_exp_cols = True
        if "monto_aportacion_personal" not in exp_cols:
            conn.execute(
                text(
                    "ALTER TABLE expenses ADD COLUMN monto_aportacion_personal "
                    "FLOAT NOT NULL DEFAULT 0.0"
                )
            )
            added_exp_cols = True

        # Compatibilidad con historial existente donde ambos montos están en 0
        if added_exp_cols or ("monto_ventas" in exp_cols and "monto_aportacion_personal" in exp_cols):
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


_asegurar_migraciones_sqlite()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _asegurar_migraciones_sqlite()
    db = SessionLocal()
    try:
        auth.ensure_default_admin(db)
    finally:
        db.close()
    yield


app = FastAPI(title="IsaNox POS API", version="3.0.0", lifespan=lifespan)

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
# ESQUEMAS PYDANTIC (Datos que recibe la API)
# ==========================================

class LoginRequest(BaseModel):
    username: str
    password: str


class VariantCreate(BaseModel):
    nombre_variante: str
    piezas_disponibles: int = 0
    imagen_url: Optional[str] = None


class VariantUpdate(BaseModel):
    nombre_variante: Optional[str] = None
    piezas_disponibles: Optional[int] = None
    imagen_url: Optional[str] = None


class ProductCreate(BaseModel):
    nombre: str
    precio_publico: float
    presentacion: Optional[str] = "Paquete completo"
    piezas_por_paquete: int
    precio_paquete: float
    piezas_disponibles: int = 0
    piezas_vendidas: int = 0
    variantes: Optional[List[VariantCreate]] = None


class ProductUpdate(BaseModel):
    nombre: Optional[str] = None
    precio_publico: Optional[float] = None
    presentacion: Optional[str] = None
    piezas_por_paquete: Optional[int] = None
    precio_paquete: Optional[float] = None
    piezas_disponibles: Optional[int] = None


class OrderItemInput(BaseModel):
    product_id: int
    variant_id: Optional[int] = None
    cantidad: int
    precio_unitario: Optional[float] = None  # Si no se envía, toma el precio del inventario


class OrderCreate(BaseModel):
    cliente_nombre: str
    telefono: Optional[str] = None
    fecha_creacion: Optional[date] = None
    fecha_limite: Optional[date] = None
    anticipo: float = 0.0
    observaciones: Optional[str] = None
    items: List[OrderItemInput]


class OrderAddItems(BaseModel):
    items: List[OrderItemInput]


class PaymentCreate(BaseModel):
    monto: float
    fecha: Optional[date] = None
    notas: Optional[str] = None


class ExpenseCreate(BaseModel):
    concepto: str
    cantidad_comprada: Optional[str] = "1 pieza"
    costo_total: Optional[float] = None
    monto_ventas: Optional[float] = None
    monto_aportacion_personal: Optional[float] = None
    categoria: models.ExpenseCategory
    es_recuperable: bool = False
    fecha: Optional[date] = None


class ExpenseUpdate(BaseModel):
    concepto: Optional[str] = None
    cantidad_comprada: Optional[str] = None
    costo_total: Optional[float] = None
    monto_ventas: Optional[float] = None
    monto_aportacion_personal: Optional[float] = None
    categoria: Optional[models.ExpenseCategory] = None
    es_recuperable: Optional[bool] = None
    fecha: Optional[date] = None


class WeeklyCutCreate(BaseModel):
    inicio_semana: date
    fin_semana: date
    etapa: int = 1
    efectivo_inicial: float = 0.0


# ==========================================
# HELPERS DE SERIALIZACIÓN Y STOCK
# ==========================================

def _serializar_variante(v: models.ProductVariant) -> dict:
    return {
        "id": v.id,
        "product_id": v.product_id,
        "nombre_variante": v.nombre_variante,
        "imagen_url": v.imagen_url,
        "piezas_disponibles": v.piezas_disponibles,
        "piezas_apartadas": v.piezas_apartadas,
        "piezas_vendidas": v.piezas_vendidas,
    }


def _serializar_producto(p: models.Product, incluir_variantes: bool = True) -> dict:
    data = {
        "id": p.id,
        "nombre": p.nombre,
        "precio_publico": p.precio_publico,
        "presentacion": p.presentacion,
        "piezas_por_paquete": p.piezas_por_paquete,
        "precio_paquete": p.precio_paquete,
        "costo_por_pieza": p.costo_por_pieza,
        "imagen_url": p.imagen_url,
        "piezas_disponibles": p.piezas_disponibles,
        "piezas_apartadas": p.piezas_apartadas,
        "piezas_vendidas": p.piezas_vendidas,
    }
    if incluir_variantes:
        data["variants"] = [_serializar_variante(v) for v in (p.variants or [])]
    return data


def _serializar_order_item(it: models.OrderItem) -> dict:
    return {
        "id": it.id,
        "order_id": it.order_id,
        "product_id": it.product_id,
        "variant_id": it.variant_id,
        "cantidad": it.cantidad,
        "precio_unitario": it.precio_unitario,
        "costo_pieza": it.costo_pieza,
        "subtotal": it.subtotal,
        "costo_subtotal": it.costo_subtotal,
        "ganancia_bruta": it.ganancia_bruta,
        "product": _serializar_producto(it.product, incluir_variantes=False) if it.product else None,
        "variant": _serializar_variante(it.variant) if it.variant else None,
    }


def _serializar_orden(o: models.Order) -> dict:
    pagos_ordenados = sorted(o.payments or [], key=lambda p: (p.fecha, p.id), reverse=True)
    return {
        "id": o.id,
        "customer_id": o.customer_id,
        "fecha_creacion": o.fecha_creacion,
        "fecha_limite": o.fecha_limite,
        "estado": o.estado,
        "total_orden": o.total_orden,
        "costo_total": o.costo_total,
        "total_pagado": o.total_pagado,
        "saldo_pendiente": o.saldo_pendiente,
        "observaciones": o.observaciones,
        "customer": {
            "id": o.customer.id,
            "nombre": o.customer.nombre,
            "telefono": o.customer.telefono,
            "notas": o.customer.notas,
        } if o.customer else None,
        "items": [_serializar_order_item(it) for it in (o.items or [])],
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


def _sincronizar_stock_producto(prod: models.Product, db: Session) -> None:
    """Si el producto tiene variantes, sus totales siempre reflejan la suma de sus variantes."""
    variantes = db.query(models.ProductVariant).filter(
        models.ProductVariant.product_id == prod.id
    ).all()
    if len(variantes) > 0:
        prod.piezas_disponibles = sum(v.piezas_disponibles for v in variantes)
        prod.piezas_apartadas = sum(v.piezas_apartadas for v in variantes)
        prod.piezas_vendidas = sum(v.piezas_vendidas for v in variantes)


def _normalizar_nombre(texto: str) -> str:
    limpio = " ".join(texto.strip().split()).lower()
    return "".join(
        ch for ch in unicodedata.normalize("NFD", limpio)
        if unicodedata.category(ch) != "Mn"
    )


# ==========================================
# 0. AUTENTICACIÓN Y SEGURIDAD (JWT)
# ==========================================

@app.post("/auth/login", tags=["0. Autenticación"])
def iniciar_sesion(payload: LoginRequest, db: Session = Depends(get_db)):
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


# ==========================================
# 1. INVENTARIO, FOTOS Y VARIANTES
# ==========================================

@app.get("/productos", tags=["1. Inventario"])
def obtener_inventario(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
    item: ProductCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
    nuevo = models.Product(
        nombre=nombre_limpio,
        precio_publico=item.precio_publico,
        presentacion=item.presentacion,
        piezas_por_paquete=item.piezas_por_paquete,
        precio_paquete=item.precio_paquete,
        costo_por_pieza=costo_unitario,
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
                    imagen_url=v.imagen_url,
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
    data: ProductUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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

    if data.presentacion is not None:
        prod.presentacion = data.presentacion.strip()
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
        # Solo editar stock directo si el producto no tiene variantes
        if len(prod.variants) == 0:
            prod.piezas_disponibles = data.piezas_disponibles

    # Recalcular costo_por_pieza automáticamente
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
    _current_user: models.User = Depends(auth.get_current_user),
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

    # Limpiar imagen previa si existía en uploads/products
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
    data: VariantCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
        imagen_url=data.imagen_url,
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
    data: VariantUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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

    if data.imagen_url is not None:
        variante.imagen_url = data.imagen_url

    db.flush()
    _sincronizar_stock_producto(prod, db)
    db.commit()
    db.refresh(variante)
    return _serializar_variante(variante)


@app.delete("/variantes/{variant_id}", tags=["1. Inventario"])
def eliminar_variante(
    variant_id: int,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
# 2. APARTADOS Y VENTAS DIRECTAS
# ==========================================

@app.get("/clientas-pedidos", tags=["2. Apartados y Ventas"])
def obtener_clientas_con_pedidos(
    solo_pendientes: bool = False,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
            sum(o.saldo_pendiente for o in pedidos_ordenados if o.estado == models.OrderStatus.PENDIENTE),
            2,
        )
        total_historico_comprado = round(
            sum(o.total_orden for o in pedidos_ordenados if o.estado != models.OrderStatus.CANCELADO),
            2,
        )
        pedidos_pendientes_count = sum(
            1 for o in pedidos_ordenados if o.estado == models.OrderStatus.PENDIENTE
        )
        pedidos_liquidados_count = sum(
            1 for o in pedidos_ordenados if o.estado == models.OrderStatus.LIQUIDADO
        )
        pedidos_cancelados_count = sum(
            1 for o in pedidos_ordenados if o.estado == models.OrderStatus.CANCELADO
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
    estado: Optional[models.OrderStatus] = None,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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


def _validar_items_y_stock(items: List[OrderItemInput], db: Session):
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
    data: OrderCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
):
    # 1. Homologación automática: normalizar nombre (espacios, mayúsculas y acentos)
    nombre_limpio = " ".join(data.cliente_nombre.strip().split())
    if not nombre_limpio:
        raise HTTPException(status_code=400, detail="El nombre de la clienta es obligatorio")

    productos_map, variantes_map = _validar_items_y_stock(data.items, db)

    nombre_norm = _normalizar_nombre(nombre_limpio)
    clientas_existentes = db.query(models.Customer).all()
    clienta = next(
        (c for c in clientas_existentes if _normalizar_nombre(c.nombre) == nombre_norm),
        None,
    )

    if not clienta:
        clienta = models.Customer(
            nombre=nombre_limpio,
            telefono=data.telefono.strip() if data.telefono else None,
        )
        db.add(clienta)
        db.flush()
    elif data.telefono and data.telefono.strip() and not clienta.telefono:
        clienta.telefono = data.telefono.strip()

    fecha_op = data.fecha_creacion or date.today()
    nueva_orden = models.Order(
        customer_id=clienta.id,
        fecha_creacion=fecha_op,
        fecha_limite=data.fecha_limite,
        observaciones=data.observaciones,
    )
    db.add(nueva_orden)
    db.flush()

    total_orden = 0.0
    costo_total = 0.0
    productos_a_sincronizar = set()

    # 2. Procesar cada producto/variante y apartar stock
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

    # 3. Si dejó anticipo o pagó todo de contado, registrar el pago
    if data.anticipo > 0:
        pago = models.Payment(
            order_id=nueva_orden.id,
            fecha=fecha_op,
            monto=round(data.anticipo, 2),
            notas="Anticipo / Pago inicial",
        )
        db.add(pago)

    # 4. Si se liquidó desde el inicio, pasar de apartado a vendido definitivo
    if nueva_orden.saldo_pendiente <= 0:
        nueva_orden.estado = models.OrderStatus.LIQUIDADO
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
    abono: PaymentCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(status_code=400, detail=f"El pedido ya está {orden.estado}")

    nuevo_pago = models.Payment(
        order_id=orden.id,
        fecha=abono.fecha or date.today(),
        monto=round(abono.monto, 2),
        notas=abono.notas or "Abono a apartado",
    )
    db.add(nuevo_pago)

    orden.total_pagado = round(orden.total_pagado + abono.monto, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - orden.total_pagado), 2)

    # Si ya terminó de pagar, pasa el stock apartado a piezas vendidas
    if orden.saldo_pendiente == 0:
        orden.estado = models.OrderStatus.LIQUIDADO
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
    data: OrderAddItems,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden agregar productos a apartados pendientes (estado actual: {orden.estado.value})",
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
    _current_user: models.User = Depends(auth.get_current_user),
):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden cancelar apartados pendientes (estado actual: {orden.estado.value})",
        )

    orden.estado = models.OrderStatus.CANCELADO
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
# 3. GASTOS Y MATERIA PRIMA
# ==========================================

def _obtener_montos_gasto(g: models.Expense) -> tuple[float, float]:
    """Devuelve (monto_ventas, monto_aportacion_personal) con compatibilidad histórica."""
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
    gasto: ExpenseCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
    _current_user: models.User = Depends(auth.get_current_user),
):
    gastos = db.query(models.Expense).all()
    return _calcular_resumen_gastos(gastos, db)


@app.get("/gastos", tags=["3. Gastos y Materia Prima"])
def obtener_gastos(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
    data: ExpenseUpdate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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
    _current_user: models.User = Depends(auth.get_current_user),
):
    gasto = db.get(models.Expense, expense_id)
    if not gasto:
        raise HTTPException(status_code=404, detail="Gasto no encontrado")
    db.delete(gasto)
    db.commit()
    return {"mensaje": "Movimiento eliminado correctamente", "id": expense_id}


# ==========================================
# 4. CORTE SEMANAL AUTOMÁTICO Y ALCANCÍA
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

    # 1. Sumar todos los cobros recibidos en ese rango de fechas (sin incluir efectivo_inicial)
    pagos = db.query(models.Payment).options(
        joinedload(models.Payment.order)
    ).filter(
        models.Payment.fecha >= inicio_semana,
        models.Payment.fecha <= fin_semana,
    ).all()

    ventas_cobradas = sum(p.monto for p in pagos)

    # 2. Calcular el costo proporcional de los productos cobrados en la semana
    costo_vendido = 0.0
    for p in pagos:
        if p.order and p.order.total_orden > 0:
            proporcion_costo = p.order.costo_total / p.order.total_orden
            costo_vendido += p.monto * proporcion_costo

    # 3. Sumar gastos operativos de esa semana
    gastos = db.query(models.Expense).filter(
        models.Expense.fecha >= inicio_semana,
        models.Expense.fecha <= fin_semana,
        models.Expense.categoria == models.ExpenseCategory.OPERATIVO_DIARIO,
    ).all()
    gastos_negocio = sum(g.costo_total for g in gastos)

    # 4. Calcular Ganancia Disponible y Porcentajes según Etapa 1 o Etapa 2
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
    _current_user: models.User = Depends(auth.get_current_user),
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
    _current_user: models.User = Depends(auth.get_current_user),
):
    return db.query(models.WeeklyCut).order_by(
        models.WeeklyCut.inicio_semana.desc(),
        models.WeeklyCut.id.desc(),
    ).all()


@app.post("/cortes-semanales", tags=["4. Corte Semanal"])
def guardar_corte_semanal(
    data: WeeklyCutCreate,
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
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


# Fecha de arranque de la alcancía acumulativa (Semana 3: 9 Nov 2026).
ALCANCIA_INICIO_FECHA = date(2026, 11, 9)


@app.get("/alcancia-surtido", tags=["4. Corte Semanal"])
def obtener_alcancia_surtido(
    db: Session = Depends(get_db),
    _current_user: models.User = Depends(auth.get_current_user),
):
    cortes = db.query(models.WeeklyCut).filter(
        models.WeeklyCut.inicio_semana >= ALCANCIA_INICIO_FECHA
    ).all()
    total_acumulado = sum(c.volver_a_invertir_con for c in cortes)

    compras = db.query(models.Expense).filter(
        models.Expense.categoria == models.ExpenseCategory.COMPRA_MERCANCIA,
        models.Expense.fecha >= ALCANCIA_INICIO_FECHA,
    ).all()
    # Solo se descuenta lo pagado con dinero del negocio/alcancía (monto_ventas), nunca la aportación personal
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
