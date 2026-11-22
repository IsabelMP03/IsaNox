import openpyxl
from datetime import date, datetime
from database import SessionLocal, engine
import models

# Asegurar que todas las tablas existan
models.Base.metadata.create_all(bind=engine)
db = SessionLocal()

wb = openpyxl.load_workbook("Excel_IsaNox.xlsx", data_only=True)

# ==========================================================
# 1. IMPORTAR INVENTARIO (42 productos)
# ==========================================================
ws_inv = wb["Inventario"]
mapa_productos = {}

for r in range(3, 45):
    nombre = ws_inv.cell(r, 2).value
    if not nombre:
        continue
    nombre_limpio = str(nombre).strip()
    
    prod = db.query(models.Product).filter_by(nombre=nombre_limpio).first()
    if not prod:
        precio_pub = float(ws_inv.cell(r, 3).value or 0.0)
        disp = int(ws_inv.cell(r, 4).value or 0)
        vend = int(ws_inv.cell(r, 5).value or 0)
        pres = str(ws_inv.cell(r, 7).value or "").strip()
        pzas_paq = int(ws_inv.cell(r, 8).value or 1)
        precio_paq = float(ws_inv.cell(r, 9).value or 0.0)
        costo_pza = round(precio_paq / pzas_paq, 4) if pzas_paq > 0 else 0.0

        prod = models.Product(
            nombre=nombre_limpio,
            precio_publico=precio_pub,
            presentacion=pres,
            piezas_por_paquete=pzas_paq,
            precio_paquete=precio_paq,
            costo_por_pieza=costo_pza,
            piezas_disponibles=disp,
            piezas_vendidas=vend
        )
        db.add(prod)
        db.flush()
    mapa_productos[nombre_limpio.lower()] = prod

# Producto comodín para artículos históricos que no están en la tabla principal
prod_varios = db.query(models.Product).filter_by(nombre="Varios / Histórico").first()
if not prod_varios:
    prod_varios = models.Product(
        nombre="Varios / Histórico",
        precio_publico=0.0,
        presentacion="Histórico",
        piezas_por_paquete=1,
        precio_paquete=0.0,
        costo_por_pieza=0.0,
        piezas_disponibles=0,
        piezas_vendidas=0
    )
    db.add(prod_varios)
    db.flush()

def buscar_producto_id(nombre_item: str) -> int:
    n = nombre_item.strip().lower()
    if n in mapa_productos:
        return mapa_productos[n].id
    for k, p in mapa_productos.items():
        if n[:7] in k or k[:7] in n:
            return p.id
    return prod_varios.id


# ==========================================================
# 2. LEER SUB-TABLAS DE DETALLE DE APARTADOS
# ==========================================================
ws_ap = wb["Apartados"]

def extraer_bloques_detalle(ws, col_inicio, fila_inicio, fila_fin):
    bloques = []
    actual = None
    for r in range(fila_inicio, fila_fin + 1):
        c_num = ws.cell(r, col_inicio).value
        c_nom = ws.cell(r, col_inicio + 1).value
        c_prod = ws.cell(r, col_inicio + 2).value
        c_cant = ws.cell(r, col_inicio + 3).value
        c_prec = ws.cell(r, col_inicio + 4).value
        c_cost = ws.cell(r, col_inicio + 6).value

        if c_num == "Núm" or c_prec in ("TOTALES", "TOTAL"):
            continue
        if isinstance(c_num, (int, float)) and c_nom is not None:
            if actual:
                bloques.append(actual)
            actual = {"num": int(c_num), "nombre": str(c_nom).strip(), "items": []}
        if actual and c_prod is not None:
            cant = int(c_cant or 1)
            prec = float(c_prec or 0.0)
            cost = float(c_cost or 0.0)
            actual["items"].append({
                "producto": str(c_prod).strip(),
                "cantidad": cant,
                "precio_unitario": prec,
                "costo_pieza": cost,
                "subtotal": round(cant * prec, 2),
                "costo_subtotal": round(cant * cost, 2)
            })
    if actual:
        bloques.append(actual)
    return bloques

bloques_izq = extraer_bloques_detalle(ws_ap, 1, 27, 145)
bloques_der = extraer_bloques_detalle(ws_ap, 11, 29, 64)


# ==========================================================
# 3. IMPORTAR CLIENTAS, APARTADOS, DETALLES Y ABONOS (Filas 3 a 21)
# ==========================================================
ordenes_existentes = db.query(models.Order).count()

if ordenes_existentes == 0:
    for r in range(3, 22):
        cliente_nombre = str(ws_ap.cell(r, 3).value or "").strip()
        if not cliente_nombre:
            continue

        # Buscar o crear clienta
        clienta = db.query(models.Customer).filter_by(nombre=cliente_nombre).first()
        if not clienta:
            clienta = models.Customer(nombre=cliente_nombre)
            db.add(clienta)
            db.flush()

        f_crea = ws_ap.cell(r, 2).value
        fecha_creacion = f_crea.date() if isinstance(f_crea, datetime) else date(2026, 10, 29)
        
        f_lim = ws_ap.cell(r, 8).value
        fecha_limite = f_lim.date() if isinstance(f_lim, datetime) else None

        prod_texto = str(ws_ap.cell(r, 4).value or "Varios").strip()
        total_orden = float(ws_ap.cell(r, 5).value or 0.0)
        total_pagado = float(ws_ap.cell(r, 6).value or 0.0)
        estado_celda = str(ws_ap.cell(r, 9).value or "").strip()
        obs = str(ws_ap.cell(r, 10).value or "").strip() or None

        if estado_celda == "Cancelado":
            estado = models.OrderStatus.CANCELADO
            saldo_pendiente = 0.0
        else:
            saldo_pendiente = round(max(0.0, total_orden - total_pagado), 2)
            estado = models.OrderStatus.LIQUIDADO if saldo_pendiente == 0 else models.OrderStatus.PENDIENTE

        # Cruzar con su bloque de detalle de productos
        pool_bloques = bloques_izq if r <= 14 else bloques_der
        items_encontrados = []
        for b in pool_bloques:
            suma_b = round(sum(i["subtotal"] for i in b["items"]), 2)
            if b["nombre"].lower().startswith(cliente_nombre.lower()[:4]) and abs(suma_b - total_orden) < 0.01:
                items_encontrados = b["items"]
                break

        if not items_encontrados:
            items_encontrados = [{
                "producto": prod_texto,
                "cantidad": 1,
                "precio_unitario": total_orden,
                "costo_pieza": 0.0,
                "subtotal": total_orden,
                "costo_subtotal": 0.0
            }]

        costo_total = round(sum(i["costo_subtotal"] for i in items_encontrados), 2)

        orden = models.Order(
            customer_id=clienta.id,
            fecha_creacion=fecha_creacion,
            fecha_limite=fecha_limite,
            estado=estado,
            total_orden=total_orden,
            costo_total=costo_total,
            total_pagado=total_pagado,
            saldo_pendiente=saldo_pendiente,
            observaciones=obs
        )
        db.add(orden)
        db.flush()

        for it in items_encontrados:
            pid = buscar_producto_id(it["producto"])
            detalle = models.OrderItem(
                order_id=orden.id,
                product_id=pid,
                cantidad=it["cantidad"],
                precio_unitario=it["precio_unitario"],
                costo_pieza=it["costo_pieza"],
                subtotal=it["subtotal"],
                costo_subtotal=it["costo_subtotal"],
                ganancia_bruta=round(it["subtotal"] - it["costo_subtotal"], 2)
            )
            db.add(detalle)

        if total_pagado > 0:
            pago = models.Payment(
                order_id=orden.id,
                fecha=fecha_creacion,
                monto=total_pagado,
                notas=obs or "Pago / Anticipo registrado en Excel"
            )
            db.add(pago)


# ==========================================================
# 4. IMPORTAR GASTOS Y MATERIA PRIMA (Sheet3 y Movimientos)
# ==========================================================
if db.query(models.Expense).count() == 0:
    ws_s3 = wb["Sheet3"]
    for r in range(3, 7):
        concepto = str(ws_s3.cell(r, 2).value or "").strip()
        cant = str(ws_s3.cell(r, 3).value or "").strip()
        costo = float(ws_s3.cell(r, 4).value or 0.0)
        tipo = str(ws_s3.cell(r, 5).value or "").strip()

        cat = (
            models.ExpenseCategory.MATERIALES_ENTREGA
            if "Materiales" in tipo
            else models.ExpenseCategory.PUBLICIDAD_HERRAMIENTAS
        )
        db.add(models.Expense(
            fecha=date(2026, 10, 1),
            concepto=concepto,
            cantidad_comprada=cant,
            costo_total=costo,
            categoria=cat,
            es_recuperable=True
        ))

    # Gasto operativo del 28 de octubre en Movimientos Diarios ($58 recarga y pasajes)
    db.add(models.Expense(
        fecha=date(2026, 10, 28),
        concepto="Recarga y pasajes (Movimientos Diarios)",
        cantidad_comprada="1 servicio",
        costo_total=58.0,
        categoria=models.ExpenseCategory.OPERATIVO_DIARIO,
        es_recuperable=False
    ))


# ==========================================================
# 5. IMPORTAR HISTORIAL DE CORTES SEMANALES
# ==========================================================
if db.query(models.WeeklyCut).count() == 0:
    cortes_hist = [
        # Semana 1: 26 Oct al 1 Nov
        models.WeeklyCut(
            inicio_semana=date(2026, 10, 26), fin_semana=date(2026, 11, 1), etapa=1,
            efectivo_inicial=336.0, ventas_cobradas=757.0, costo_productos_vendidos=232.35,
            gastos_negocio=0.0, ganancia_disponible=524.65,
            monto_mi_retiro=183.63, monto_hermana=26.23, monto_reinversion=157.40,
            monto_recuperacion_o_ahorro=157.40, volver_a_invertir_con=389.75
        ),
        # Semana 2: 2 Nov al 8 Nov
        models.WeeklyCut(
            inicio_semana=date(2026, 11, 2), fin_semana=date(2026, 11, 8), etapa=1,
            efectivo_inicial=390.0, ventas_cobradas=174.0, costo_productos_vendidos=49.70,
            gastos_negocio=28.0, ganancia_disponible=96.30,
            monto_mi_retiro=33.71, monto_hermana=4.82, monto_reinversion=28.89,
            monto_recuperacion_o_ahorro=28.89, volver_a_invertir_con=78.59
        ),
        # Semana 3: 9 Nov al 15 Nov (Corrigiendo los $79 de efectivo inicial por separado)
        models.WeeklyCut(
            inicio_semana=date(2026, 11, 9), fin_semana=date(2026, 11, 15), etapa=1,
            efectivo_inicial=79.0, ventas_cobradas=372.0, costo_productos_vendidos=160.39,
            gastos_negocio=0.0, ganancia_disponible=211.61,
            monto_mi_retiro=74.06, monto_hermana=10.58, monto_reinversion=63.48,
            monto_recuperacion_o_ahorro=63.48, volver_a_invertir_con=223.87
        ),
    ]
    db.add_all(cortes_hist)

db.commit()
db.close()
print("¡Migración completada! Productos, 18 Clientas, 19 Apartados, Gastos y Cortes cargados en isanox.db.")