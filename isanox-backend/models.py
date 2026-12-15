from datetime import date, datetime
from enum import Enum
from sqlalchemy import (
    Column, Integer, String, Float, Date, DateTime,
    ForeignKey, Text, Enum as SqlEnum, Boolean
)
from sqlalchemy.orm import relationship, synonym
from database import Base


class OrderStatus(str, Enum):
    PENDIENTE = "Pendiente"
    LIQUIDADO = "Liquidado"
    CANCELADO = "Cancelado"
    PENDIENTE_APROBACION = "PENDIENTE_APROBACION"
    APROBADO = "APROBADO"
    ENTREGADO = "ENTREGADO"
    CANCELADO_WEB = "CANCELADO"


class ExpenseCategory(str, Enum):
    MATERIALES_ENTREGA = "Materiales de entrega"
    PUBLICIDAD_HERRAMIENTAS = "Publicidad y herramientas digitales"
    OPERATIVO_DIARIO = "Gasto operativo diario"
    COMPRA_MERCANCIA = "Compra de mercancía"


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String(120), nullable=False)
    username = Column(String(60), nullable=True, unique=True, index=True)
    telefono = Column(String(10), nullable=True, unique=True, index=True)
    password_hash = Column(String(255), nullable=False)
    rol = Column(String(30), nullable=False, default="cliente")
    role = synonym("rol")
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True, index=True)
    activo = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    customer = relationship("Customer", back_populates="user_account")


class Customer(Base):
    __tablename__ = "customers"

    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String(100), nullable=False, index=True)
    telefono = Column(String(20), nullable=True, unique=True, index=True)
    notas = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    orders = relationship("Order", back_populates="customer")
    user_account = relationship("User", back_populates="customer", uselist=False)


class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String(150), nullable=False, unique=True, index=True)
    descripcion = Column(Text, nullable=True)
    categoria = Column(String(80), nullable=True)
    subcategoria = Column(String(100), nullable=True)
    precio_publico = Column(Float, nullable=False)
    presentacion = Column(String(50), nullable=True)
    presentacion_compra = Column(String(80), nullable=True)
    piezas_por_paquete = Column(Integer, nullable=False, default=1)
    precio_paquete = Column(Float, nullable=False, default=0.0)
    costo_por_pieza = Column(Float, nullable=False, default=0.0)
    imagen_url = Column(String(255), nullable=True)
    activo = Column(Boolean, nullable=False, default=True)

    piezas_disponibles = Column(Integer, nullable=False, default=0)
    piezas_apartadas = Column(Integer, nullable=False, default=0)
    piezas_vendidas = Column(Integer, nullable=False, default=0)

    # Alias compatibles con el catálogo público / tienda
    precio_venta = synonym("precio_publico")
    costo_unitario = synonym("costo_por_pieza")
    stock = synonym("piezas_disponibles")

    variants = relationship(
        "ProductVariant",
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductVariant.id",
    )
    order_items = relationship("OrderItem", back_populates="product")


class ProductVariant(Base):
    __tablename__ = "product_variants"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False, index=True)
    nombre_variante = Column(String(100), nullable=False)
    color_hex = Column(String(20), nullable=True)
    imagen_url = Column(String(255), nullable=True)
    activo = Column(Boolean, nullable=False, default=True)

    piezas_disponibles = Column(Integer, nullable=False, default=0)
    piezas_apartadas = Column(Integer, nullable=False, default=0)
    piezas_vendidas = Column(Integer, nullable=False, default=0)

    stock = synonym("piezas_disponibles")

    product = relationship("Product", back_populates="variants")
    order_items = relationship("OrderItem", back_populates="variant")


class Order(Base):
    __tablename__ = "orders"

    id = Column(Integer, primary_key=True, index=True)
    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=False)
    fecha_creacion = Column(Date, nullable=False, default=date.today)
    fecha_limite = Column(Date, nullable=True)
    estado = Column(String(30), default="Pendiente", nullable=False)

    total_orden = Column(Float, nullable=False, default=0.0)
    costo_total = Column(Float, nullable=False, default=0.0)
    total_pagado = Column(Float, nullable=False, default=0.0)
    saldo_pendiente = Column(Float, nullable=False, default=0.0)
    observaciones = Column(Text, nullable=True)

    # Campos de tienda web y coordinación de entrega
    fecha_entrega = Column(String(30), nullable=True)
    lugar_entrega = Column(String(255), nullable=True)
    entrega_por_confirmar = Column(Boolean, nullable=False, default=True)
    origen = Column(String(30), nullable=False, default="POS")

    customer = relationship("Customer", back_populates="orders")
    items = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")
    payments = relationship("Payment", back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    variant_id = Column(Integer, ForeignKey("product_variants.id"), nullable=True)

    cantidad = Column(Integer, nullable=False, default=1)
    precio_unitario = Column(Float, nullable=False)
    costo_pieza = Column(Float, nullable=False)
    subtotal = Column(Float, nullable=False)
    costo_subtotal = Column(Float, nullable=False)
    ganancia_bruta = Column(Float, nullable=False)

    order = relationship("Order", back_populates="items")
    product = relationship("Product", back_populates="order_items")
    variant = relationship("ProductVariant", back_populates="order_items")


class Payment(Base):
    __tablename__ = "payments"

    id = Column(Integer, primary_key=True, index=True)
    order_id = Column(Integer, ForeignKey("orders.id"), nullable=False)
    fecha = Column(Date, nullable=False, default=date.today, index=True)
    monto = Column(Float, nullable=False)
    notas = Column(String(255), nullable=True)

    order = relationship("Order", back_populates="payments")


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    fecha = Column(Date, nullable=False, default=date.today, index=True)
    concepto = Column(String(200), nullable=False)
    cantidad_comprada = Column(String(50), nullable=True)
    costo_total = Column(Float, nullable=False)
    monto_ventas = Column(Float, nullable=False, default=0.0)
    monto_aportacion_personal = Column(Float, nullable=False, default=0.0)
    categoria = Column(SqlEnum(ExpenseCategory), nullable=False)
    es_recuperable = Column(Boolean, default=False)


class WeeklyCut(Base):
    __tablename__ = "weekly_cuts"

    id = Column(Integer, primary_key=True, index=True)
    inicio_semana = Column(Date, nullable=False)
    fin_semana = Column(Date, nullable=False)
    etapa = Column(Integer, nullable=False, default=1)

    efectivo_inicial = Column(Float, nullable=False, default=0.0)
    ventas_cobradas = Column(Float, nullable=False, default=0.0)
    costo_productos_vendidos = Column(Float, nullable=False, default=0.0)
    gastos_negocio = Column(Float, nullable=False, default=0.0)
    ganancia_disponible = Column(Float, nullable=False, default=0.0)

    monto_mi_retiro = Column(Float, nullable=False, default=0.0)
    monto_hermana = Column(Float, nullable=False, default=0.0)
    monto_reinversion = Column(Float, nullable=False, default=0.0)
    monto_recuperacion_o_ahorro = Column(Float, nullable=False, default=0.0)
    volver_a_invertir_con = Column(Float, nullable=False, default=0.0)
