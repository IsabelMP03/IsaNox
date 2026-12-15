from datetime import date
from typing import List, Optional

from pydantic import BaseModel, Field

import models


# ==========================================
# AUTENTICACIÓN (ADMIN Y CLIENTAS)
# ==========================================

class LoginRequest(BaseModel):
    username: str
    password: str


class ClienteRegisterRequest(BaseModel):
    nombre: str = Field(..., min_length=2, max_length=120)
    telefono: str = Field(..., pattern=r"^\d{10}$")
    password: str = Field(..., min_length=4, max_length=100)


class ClienteLoginRequest(BaseModel):
    telefono: str = Field(..., pattern=r"^\d{10}$")
    password: str = Field(..., min_length=1)


class CambiarPasswordRequest(BaseModel):
    nueva_password: str = Field(..., min_length=4, max_length=100)


class ResetPasswordResponse(BaseModel):
    mensaje: str
    user_id: int
    cliente_nombre: str
    cliente_telefono: Optional[str] = None
    password_temporal: str
    whatsapp_url: Optional[str] = None
    whatsapp_texto: str


# ==========================================
# CATÁLOGO PÚBLICO (SIN EXPONER COSTOS)
# ==========================================

class CatalogoVarianteOut(BaseModel):
    id: int
    nombre_variante: str
    color_hex: Optional[str] = None
    imagen_url: Optional[str] = None
    stock: int


class CatalogoProductoOut(BaseModel):
    id: int
    nombre: str
    descripcion: Optional[str] = None
    categoria: Optional[str] = None
    subcategoria: Optional[str] = None
    precio_venta: float
    imagen_url: Optional[str] = None
    stock_total: int
    variantes: List[CatalogoVarianteOut] = Field(default_factory=list)


# ==========================================
# APARTADOS TIENDA WEB (CLIENTA Y ADMIN)
# ==========================================

class ApartadoItemCreate(BaseModel):
    product_id: int
    variant_id: Optional[int] = None
    cantidad: int = Field(..., gt=0)


class ApartadoClienteCreate(BaseModel):
    items: List[ApartadoItemCreate] = Field(..., min_length=1)
    fecha_entrega: Optional[str] = None
    lugar_entrega: Optional[str] = None
    entrega_por_confirmar: bool = True
    observaciones: Optional[str] = None


class ApartadoEntregaUpdate(BaseModel):
    fecha_entrega: Optional[str] = None
    lugar_entrega: Optional[str] = None
    entrega_por_confirmar: bool = True


class RechazarApartadoRequest(BaseModel):
    motivo: Optional[str] = None


class ApartadoPendienteAdminUpdate(BaseModel):
    items: List[ApartadoItemCreate] = Field(..., min_length=1)
    fecha_entrega: Optional[str] = None
    lugar_entrega: Optional[str] = None
    entrega_por_confirmar: Optional[bool] = None
    observaciones: Optional[str] = None


class AprobarApartadoResponse(BaseModel):
    mensaje: str
    order_id: int
    estado: str
    cliente_nombre: str
    cliente_telefono: Optional[str] = None
    whatsapp_url: Optional[str] = None
    whatsapp_texto: str


# ==========================================
# ESQUEMAS POS EXISTENTES (ADMIN)
# ==========================================

class VariantCreate(BaseModel):
    nombre_variante: str
    piezas_disponibles: int = 0
    color_hex: Optional[str] = None
    imagen_url: Optional[str] = None
    activo: bool = True


class VariantUpdate(BaseModel):
    nombre_variante: Optional[str] = None
    piezas_disponibles: Optional[int] = None
    color_hex: Optional[str] = None
    imagen_url: Optional[str] = None
    activo: Optional[bool] = None


class ProductCreate(BaseModel):
    nombre: str
    descripcion: Optional[str] = None
    categoria: Optional[str] = "General"
    subcategoria: Optional[str] = None
    precio_publico: float
    presentacion: Optional[str] = "Paquete completo"
    presentacion_compra: Optional[str] = None
    piezas_por_paquete: int
    precio_paquete: float
    piezas_disponibles: int = 0
    piezas_vendidas: int = 0
    activo: bool = True
    variantes: Optional[List[VariantCreate]] = None


class ProductUpdate(BaseModel):
    nombre: Optional[str] = None
    descripcion: Optional[str] = None
    categoria: Optional[str] = None
    subcategoria: Optional[str] = None
    precio_publico: Optional[float] = None
    presentacion: Optional[str] = None
    presentacion_compra: Optional[str] = None
    piezas_por_paquete: Optional[int] = None
    precio_paquete: Optional[float] = None
    piezas_disponibles: Optional[int] = None
    activo: Optional[bool] = None


class OrderItemInput(BaseModel):
    product_id: int
    variant_id: Optional[int] = None
    cantidad: int
    precio_unitario: Optional[float] = None


class OrderCreate(BaseModel):
    cliente_nombre: str
    telefono: Optional[str] = None
    fecha_creacion: Optional[date] = None
    fecha_limite: Optional[date] = None
    fecha_entrega: Optional[str] = None
    lugar_entrega: Optional[str] = None
    entrega_por_confirmar: bool = True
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
