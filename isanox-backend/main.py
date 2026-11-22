import os
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func
from datetime import date
import unicodedata
from pydantic import BaseModel
from typing import List, Optional

import models
from database import engine, get_db

models.Base.metadata.create_all(bind=engine)

app = FastAPI(title="IsaNox POS API", version="2.0.0")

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

# ==========================================
# ESQUEMAS PYDANTIC (Datos que recibe la API)
# ==========================================

class ProductCreate(BaseModel):
    nombre: str
    precio_publico: float
    presentacion: Optional[str] = "Paquete completo"
    piezas_por_paquete: int
    precio_paquete: float
    piezas_disponibles: int
    piezas_vendidas: int = 0

class ProductUpdate(BaseModel):
    nombre: Optional[str] = None
    precio_publico: Optional[float] = None
    presentacion: Optional[str] = None
    piezas_por_paquete: Optional[int] = None
    precio_paquete: Optional[float] = None
    piezas_disponibles: Optional[int] = None

class OrderItemInput(BaseModel):
    product_id: int
    cantidad: int
    precio_unitario: Optional[float] = None # Si no se envía, toma el precio del inventario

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
    costo_total: float
    categoria: models.ExpenseCategory
    es_recuperable: bool = False
    fecha: Optional[date] = None

class WeeklyCutCreate(BaseModel):
    inicio_semana: date
    fin_semana: date
    etapa: int = 1
    efectivo_inicial: float = 0.0


# ==========================================
# 1. INVENTARIO
# ==========================================

@app.get("/productos", tags=["1. Inventario"])
def obtener_inventario(db: Session = Depends(get_db)):
    productos = db.query(models.Product).all()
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
            "ganancia_potencial": round(valor_venta - costo_existencias, 2)
        },
        "productos": productos
    }

@app.post("/productos", tags=["1. Inventario"])
def crear_producto(item: ProductCreate, db: Session = Depends(get_db)):
    nombre_limpio = item.nombre.strip()
    existente = db.query(models.Product).filter(
        func.lower(models.Product.nombre) == nombre_limpio.lower()
    ).first()
    if existente:
        raise HTTPException(status_code=400, detail=f"Ya existe un producto con el nombre '{nombre_limpio}'")

    costo_unitario = round(item.precio_paquete / item.piezas_por_paquete, 4) if item.piezas_por_paquete > 0 else 0.0
    nuevo = models.Product(
        nombre=nombre_limpio,
        precio_publico=item.precio_publico,
        presentacion=item.presentacion,
        piezas_por_paquete=item.piezas_por_paquete,
        precio_paquete=item.precio_paquete,
        costo_por_pieza=costo_unitario,
        piezas_disponibles=item.piezas_disponibles,
        piezas_vendidas=item.piezas_vendidas
    )
    db.add(nuevo)
    db.commit()
    db.refresh(nuevo)
    return nuevo

@app.patch("/productos/{product_id}", tags=["1. Inventario"])
def actualizar_producto(product_id: int, data: ProductUpdate, db: Session = Depends(get_db)):
    prod = db.get(models.Product, product_id)
    if not prod:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    if data.nombre is not None:
        nombre_limpio = data.nombre.strip()
        if not nombre_limpio:
            raise HTTPException(status_code=400, detail="El nombre del producto no puede estar vacío")
        duplicado = db.query(models.Product).filter(
            func.lower(models.Product.nombre) == nombre_limpio.lower(),
            models.Product.id != product_id
        ).first()
        if duplicado:
            raise HTTPException(status_code=400, detail=f"Ya existe otro producto llamado '{nombre_limpio}'")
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
        prod.piezas_disponibles = data.piezas_disponibles

    # Recalcular costo_por_pieza automáticamente
    prod.costo_por_pieza = (
        round(prod.precio_paquete / prod.piezas_por_paquete, 4)
        if prod.piezas_por_paquete > 0
        else 0.0
    )

    db.commit()
    db.refresh(prod)
    return prod


# ==========================================
# 2. APARTADOS Y VENTAS DIRECTAS
# ==========================================

def _normalizar_nombre(texto: str) -> str:
    limpio = " ".join(texto.strip().split()).lower()
    sin_acentos = "".join(
        ch for ch in unicodedata.normalize("NFD", limpio)
        if unicodedata.category(ch) != "Mn"
    )
    return sin_acentos

@app.get("/clientas-pedidos", tags=["2. Apartados y Ventas"])
def obtener_clientas_con_pedidos(
    solo_pendientes: bool = False,
    db: Session = Depends(get_db)
):
    clientas = db.query(models.Customer).options(
        joinedload(models.Customer.orders)
        .joinedload(models.Order.items)
        .joinedload(models.OrderItem.product),
        joinedload(models.Customer.orders)
        .joinedload(models.Order.payments)
    ).all()

    resultado = []
    for c in clientas:
        pedidos_ordenados = sorted(
            c.orders,
            key=lambda o: (o.fecha_creacion, o.id),
            reverse=True
        )

        saldo_pendiente_total = round(
            sum(o.saldo_pendiente for o in pedidos_ordenados if o.estado == models.OrderStatus.PENDIENTE),
            2
        )
        total_historico_comprado = round(
            sum(o.total_orden for o in pedidos_ordenados if o.estado != models.OrderStatus.CANCELADO),
            2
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

        pedidos_serializados = []
        for o in pedidos_ordenados:
            pagos_ordenados = sorted(o.payments, key=lambda p: (p.fecha, p.id), reverse=True)
            pedidos_serializados.append({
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
                    "id": c.id,
                    "nombre": c.nombre,
                    "telefono": c.telefono,
                    "notas": c.notas
                },
                "items": [
                    {
                        "id": it.id,
                        "order_id": it.order_id,
                        "product_id": it.product_id,
                        "cantidad": it.cantidad,
                        "precio_unitario": it.precio_unitario,
                        "costo_pieza": it.costo_pieza,
                        "subtotal": it.subtotal,
                        "costo_subtotal": it.costo_subtotal,
                        "ganancia_bruta": it.ganancia_bruta,
                        "product": {
                            "id": it.product.id,
                            "nombre": it.product.nombre,
                            "precio_publico": it.product.precio_publico,
                            "presentacion": it.product.presentacion,
                            "piezas_por_paquete": it.product.piezas_por_paquete,
                            "precio_paquete": it.product.precio_paquete,
                            "costo_por_pieza": it.product.costo_por_pieza,
                            "piezas_disponibles": it.product.piezas_disponibles,
                            "piezas_apartadas": it.product.piezas_apartadas,
                            "piezas_vendidas": it.product.piezas_vendidas
                        } if it.product else None
                    }
                    for it in o.items
                ],
                "payments": [
                    {
                        "id": p.id,
                        "order_id": p.order_id,
                        "fecha": p.fecha,
                        "monto": p.monto,
                        "notas": p.notas
                    }
                    for p in pagos_ordenados
                ]
            })

        resultado.append({
            "id": c.id,
            "nombre": c.nombre,
            "telefono": c.telefono,
            "saldo_pendiente_total": saldo_pendiente_total,
            "total_historico_comprado": total_historico_comprado,
            "pedidos_pendientes_count": pedidos_pendientes_count,
            "pedidos_liquidados_count": pedidos_liquidados_count,
            "pedidos_cancelados_count": pedidos_cancelados_count,
            "pedidos": pedidos_serializados
        })

    # Primero las clientas con saldo pendiente > $0 (mayor adeudo primero), luego el resto por nombre
    resultado.sort(
        key=lambda c: (
            0 if c["saldo_pendiente_total"] > 0 else 1,
            -c["saldo_pendiente_total"],
            _normalizar_nombre(c["nombre"])
        )
    )
    return resultado

@app.get("/apartados", tags=["2. Apartados y Ventas"])
def obtener_apartados(estado: Optional[models.OrderStatus] = None, db: Session = Depends(get_db)):
    query = db.query(models.Order).options(
        joinedload(models.Order.customer),
        joinedload(models.Order.items).joinedload(models.OrderItem.product),
        joinedload(models.Order.payments)
    )
    if estado:
        query = query.filter(models.Order.estado == estado)
    return query.order_by(models.Order.id.desc()).all()

@app.post("/apartados", tags=["2. Apartados y Ventas"])
def crear_apartado_o_venta(data: OrderCreate, db: Session = Depends(get_db)):
    # 1. Homologación automática: normalizar nombre (espacios, mayúsculas y acentos)
    nombre_limpio = " ".join(data.cliente_nombre.strip().split())
    if not nombre_limpio:
        raise HTTPException(status_code=400, detail="El nombre de la clienta es obligatorio")

    nombre_norm = _normalizar_nombre(nombre_limpio)
    clientas_existentes = db.query(models.Customer).all()
    clienta = next(
        (c for c in clientas_existentes if _normalizar_nombre(c.nombre) == nombre_norm),
        None
    )

    if not clienta:
        clienta = models.Customer(
            nombre=nombre_limpio,
            telefono=data.telefono.strip() if data.telefono else None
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
        observaciones=data.observaciones
    )
    db.add(nueva_orden)
    db.flush()

    total_orden = 0.0
    costo_total = 0.0

    # 2. Procesar cada producto y verificar stock
    for item in data.items:
        prod = db.query(models.Product).filter(models.Product.id == item.product_id).first()
        if not prod:
            raise HTTPException(status_code=404, detail=f"Producto ID {item.product_id} no encontrado")
        if prod.piezas_disponibles < item.cantidad:
            raise HTTPException(
                status_code=400, 
                detail=f"Stock insuficiente para '{prod.nombre}'. Disponibles: {prod.piezas_disponibles}"
            )

        precio_unit = item.precio_unitario if item.precio_unitario is not None else prod.precio_publico
        subtotal = round(precio_unit * item.cantidad, 2)
        costo_sub = round(prod.costo_por_pieza * item.cantidad, 2)

        detalle = models.OrderItem(
            order_id=nueva_orden.id,
            product_id=prod.id,
            cantidad=item.cantidad,
            precio_unitario=precio_unit,
            costo_pieza=prod.costo_por_pieza,
            subtotal=subtotal,
            costo_subtotal=costo_sub,
            ganancia_bruta=round(subtotal - costo_sub, 2)
        )
        db.add(detalle)
        total_orden += subtotal
        costo_total += costo_sub

        # Mover inventario disponible a apartado temporalmente
        prod.piezas_disponibles -= item.cantidad
        prod.piezas_apartadas += item.cantidad

    nueva_orden.total_orden = round(total_orden, 2)
    nueva_orden.costo_total = round(costo_total, 2)
    nueva_orden.total_pagado = round(data.anticipo, 2)
    nueva_orden.saldo_pendiente = round(total_orden - data.anticipo, 2)

    # 3. Si dejó anticipo o pagó todo de contado, registrar el pago en Movimientos Diarios
    if data.anticipo > 0:
        pago = models.Payment(
            order_id=nueva_orden.id,
            fecha=fecha_op,
            monto=round(data.anticipo, 2),
            notas="Anticipo / Pago inicial"
        )
        db.add(pago)

    # 4. Si se liquidó desde el inicio, pasar de apartado a vendido definitivo
    if nueva_orden.saldo_pendiente <= 0:
        nueva_orden.estado = models.OrderStatus.LIQUIDADO
        nueva_orden.saldo_pendiente = 0.0
        for item in data.items:
            prod = db.query(models.Product).get(item.product_id)
            prod.piezas_apartadas -= item.cantidad
            prod.piezas_vendidas += item.cantidad

    db.commit()
    db.refresh(nueva_orden)
    return nueva_orden

@app.post("/apartados/{order_id}/abonos", tags=["2. Apartados y Ventas"])
def registrar_abono(order_id: int, abono: PaymentCreate, db: Session = Depends(get_db)):
    orden = db.query(models.Order).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(status_code=400, detail=f"El pedido ya está {orden.estado}")

    nuevo_pago = models.Payment(
        order_id=orden.id,
        fecha=abono.fecha or date.today(),
        monto=round(abono.monto, 2),
        notas=abono.notas or "Abono a apartado"
    )
    db.add(nuevo_pago)

    orden.total_pagado = round(orden.total_pagado + abono.monto, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - orden.total_pagado), 2)

    # Si ya terminó de pagar, pasa el stock apartado a piezas vendidas
    if orden.saldo_pendiente == 0:
        orden.estado = models.OrderStatus.LIQUIDADO
        for item in orden.items:
            prod = db.get(models.Product, item.product_id)
            if prod:
                prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
                prod.piezas_vendidas += item.cantidad

    db.commit()
    db.refresh(orden)
    return {"mensaje": "Abono registrado", "nuevo_saldo": orden.saldo_pendiente, "estado": orden.estado}

@app.post("/apartados/{order_id}/items", tags=["2. Apartados y Ventas"])
def agregar_productos_apartado(order_id: int, data: OrderAddItems, db: Session = Depends(get_db)):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden agregar productos a apartados pendientes (estado actual: {orden.estado.value})"
        )
    if not data.items:
        raise HTTPException(status_code=400, detail="Debes incluir al menos un producto para agregar")

    # Validar stock acumulado por producto antes de modificar nada
    cantidades_por_prod = {}
    for item in data.items:
        if item.cantidad <= 0:
            raise HTTPException(status_code=400, detail="La cantidad de cada producto debe ser mayor a 0")
        cantidades_por_prod[item.product_id] = cantidades_por_prod.get(item.product_id, 0) + item.cantidad

    productos_map = {}
    for pid, cant_total in cantidades_por_prod.items():
        prod = db.get(models.Product, pid)
        if not prod:
            raise HTTPException(status_code=404, detail=f"Producto ID {pid} no encontrado")
        if prod.piezas_disponibles < cant_total:
            raise HTTPException(
                status_code=400,
                detail=f"Stock insuficiente para '{prod.nombre}'. Disponibles: {prod.piezas_disponibles}"
            )
        productos_map[pid] = prod

    monto_agregado = 0.0
    costo_agregado = 0.0

    for item in data.items:
        prod = productos_map[item.product_id]
        precio_unit = item.precio_unitario if item.precio_unitario is not None else prod.precio_publico
        subtotal = round(precio_unit * item.cantidad, 2)
        costo_sub = round(prod.costo_por_pieza * item.cantidad, 2)

        # Si ya existe el mismo producto con el mismo precio y costo en la orden, acumular cantidad
        existente = next(
            (
                it for it in orden.items
                if it.product_id == prod.id
                and abs(it.precio_unitario - precio_unit) < 0.001
                and abs(it.costo_pieza - prod.costo_por_pieza) < 0.001
            ),
            None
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
                cantidad=item.cantidad,
                precio_unitario=precio_unit,
                costo_pieza=prod.costo_por_pieza,
                subtotal=subtotal,
                costo_subtotal=costo_sub,
                ganancia_bruta=round(subtotal - costo_sub, 2)
            )
            db.add(detalle)
            orden.items.append(detalle)

        prod.piezas_disponibles -= item.cantidad
        prod.piezas_apartadas += item.cantidad

        monto_agregado += subtotal
        costo_agregado += costo_sub

    orden.total_orden = round(orden.total_orden + monto_agregado, 2)
    orden.costo_total = round(orden.costo_total + costo_agregado, 2)
    orden.saldo_pendiente = round(max(0.0, orden.total_orden - orden.total_pagado), 2)

    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Productos agregados al apartado",
        "order_id": orden.id,
        "monto_agregado": round(monto_agregado, 2),
        "nuevo_total": orden.total_orden,
        "nuevo_saldo": orden.saldo_pendiente
    }

@app.post("/apartados/{order_id}/cancelar", tags=["2. Apartados y Ventas"])
def cancelar_apartado(order_id: int, db: Session = Depends(get_db)):
    orden = db.query(models.Order).options(
        joinedload(models.Order.items)
    ).filter(models.Order.id == order_id).first()
    if not orden:
        raise HTTPException(status_code=404, detail="Apartado no encontrado")
    if orden.estado != models.OrderStatus.PENDIENTE:
        raise HTTPException(
            status_code=400,
            detail=f"Solo se pueden cancelar apartados pendientes (estado actual: {orden.estado.value})"
        )

    orden.estado = models.OrderStatus.CANCELADO
    orden.saldo_pendiente = 0.0

    for item in orden.items:
        prod = db.get(models.Product, item.product_id)
        if prod:
            prod.piezas_apartadas = max(0, prod.piezas_apartadas - item.cantidad)
            prod.piezas_disponibles += item.cantidad

    db.commit()
    db.refresh(orden)
    return {
        "mensaje": "Apartado cancelado y stock devuelto al inventario",
        "order_id": orden.id,
        "estado": orden.estado
    }


# ==========================================
# 3. GASTOS Y MATERIA PRIMA
# ==========================================

@app.post("/gastos", tags=["3. Gastos y Materia Prima"])
def registrar_gasto(gasto: ExpenseCreate, db: Session = Depends(get_db)):
    nuevo = models.Expense(
        fecha=gasto.fecha or date.today(),
        concepto=gasto.concepto,
        cantidad_comprada=gasto.cantidad_comprada,
        costo_total=gasto.costo_total,
        categoria=gasto.categoria,
        es_recuperable=gasto.es_recuperable
    )
    db.add(nuevo)
    db.commit()
    db.refresh(nuevo)
    return nuevo

@app.get("/gastos", tags=["3. Gastos y Materia Prima"])
def obtener_gastos(db: Session = Depends(get_db)):
    return db.query(models.Expense).order_by(models.Expense.fecha.desc()).all()


# ==========================================
# 4. CORTE SEMANAL AUTOMÁTICO
# ==========================================

def _calcular_datos_corte(
    inicio_semana: date,
    fin_semana: date,
    etapa: int,
    efectivo_inicial: float,
    db: Session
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
        models.Payment.fecha <= fin_semana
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
        models.Expense.categoria == models.ExpenseCategory.OPERATIVO_DIARIO
    ).all()
    gastos_negocio = sum(g.costo_total for g in gastos)

    # 4. Calcular Ganancia Disponible y Porcentajes según Etapa 1 o Etapa 2
    ganancia_disp = max(0.0, ventas_cobradas - costo_vendido - gastos_negocio)

    if etapa == 1:
        # Etapa 1: 35% Retiro, 5% Hermana, 30% Reinversión, 30% Recuperación
        mi_retiro = ganancia_disp * 0.35
        hermana = ganancia_disp * 0.05
        reinversion = ganancia_disp * 0.30
        recup_o_ahorro = ganancia_disp * 0.30
        etiqueta_fondo = "Recuperación de inversión (30%)"
    else:
        # Etapa 2: 40% Retiro, 5% Hermana, 35% Reinversión, 20% Ahorro del negocio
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
        "volver_a_invertir_con": round(volver_a_invertir, 2)
    }

@app.get("/corte-semanal/calcular", tags=["4. Corte Semanal"])
def calcular_corte_semanal(
    inicio_semana: date,
    fin_semana: date,
    etapa: int = 1,
    efectivo_inicial: float = 0.0,
    db: Session = Depends(get_db)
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
            calc["etiqueta_fondo"]: calc["monto_recuperacion_o_ahorro"]
        },
        "volver_a_invertir_con": calc["volver_a_invertir_con"]
    }

@app.get("/cortes-semanales", tags=["4. Corte Semanal"])
def obtener_cortes_semanales(db: Session = Depends(get_db)):
    return db.query(models.WeeklyCut).order_by(
        models.WeeklyCut.inicio_semana.desc(),
        models.WeeklyCut.id.desc()
    ).all()

@app.post("/cortes-semanales", tags=["4. Corte Semanal"])
def guardar_corte_semanal(data: WeeklyCutCreate, db: Session = Depends(get_db)):
    calc = _calcular_datos_corte(
        data.inicio_semana,
        data.fin_semana,
        data.etapa,
        data.efectivo_inicial,
        db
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
        volver_a_invertir_con=calc["volver_a_invertir_con"]
    )
    db.add(nuevo_corte)
    db.commit()
    db.refresh(nuevo_corte)
    return nuevo_corte

# Fecha de arranque de la alcancía acumulativa (Semana 3: 9 Nov 2026).
# Semana 1 y Semana 2 ya fueron surtidas antes de iniciar con IsaNox POS.
ALCANCIA_INICIO_FECHA = date(2026, 11, 9)

@app.get("/alcancia-surtido", tags=["4. Corte Semanal"])
def obtener_alcancia_surtido(db: Session = Depends(get_db)):
    # Suma todos los "volver_a_invertir_con" (costo vendido + reinversión) a partir de Semana 3
    cortes = db.query(models.WeeklyCut).filter(
        models.WeeklyCut.inicio_semana >= ALCANCIA_INICIO_FECHA
    ).all()
    total_acumulado = sum(c.volver_a_invertir_con for c in cortes)

    # Resta todas las "Compra de mercancía" registradas desde esa fecha en adelante
    compras = db.query(models.Expense).filter(
        models.Expense.categoria == models.ExpenseCategory.COMPRA_MERCANCIA,
        models.Expense.fecha >= ALCANCIA_INICIO_FECHA
    ).all()
    total_gastado = sum(g.costo_total for g in compras)

    saldo_disponible = total_acumulado - total_gastado

    return {
        "fecha_inicio_alcancia": str(ALCANCIA_INICIO_FECHA),
        "total_acumulado_historico": round(total_acumulado, 2),
        "total_gastado_mercancia": round(total_gastado, 2),
        "saldo_disponible_para_surtir": round(saldo_disponible, 2),
        "cortes_contabilizados": len(cortes),
        "compras_contabilizadas": len(compras)
    }