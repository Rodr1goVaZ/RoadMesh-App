"""Workshop stock policies and operations shared by the catalogue and service orders."""

import csv
import io
import re
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal

from fastapi import Depends, HTTPException, Query
from pydantic import Field
from pymongo import ReturnDocument

from roadmesh.core.access_control import StrictModel
from roadmesh.core.identifiers import identifier, timestamp
from roadmesh.domain.business_rules import fingerprint
from roadmesh.infrastructure.database.integrity import tenant_filter as scope, transact

Control = Literal["unit", "volume", "weight", "estimated", "untracked"]
UNITS = {"unit": ("un",), "volume": ("L", "mL"), "weight": ("kg", "g"), "estimated": ("un",), "untracked": ("un",)}
COUNT_MODULE = "stock_inventory"
MANUAL_TYPES = {"purchase": 1, "consumption": -1, "return": 1, "adjustment_in": 1, "adjustment_out": -1}


def check_quantity(product, quantity):
    if product.get("stock_method") is None:
        return
    precision = product.get("stock_precision") or 0
    amount = Decimal(str(quantity))
    if amount != amount.quantize(Decimal(1).scaleb(-precision)):
        raise HTTPException(422, f"A quantidade deve respeitar a precisão do artigo ({precision} casas decimais).")


def validate_product_settings(product):
    method = product.get("stock_method")
    if not method:
        return
    if product.get("stock_unit") not in UNITS[method] or product.get("stock_precision") is None:
        raise HTTPException(422, "Selecione uma unidade e precisão compatíveis com o método de controlo.")
    if method in {"unit", "untracked"} and product["stock_precision"] != 0:
        raise HTTPException(422, "Este método utiliza quantidades inteiras.")
    for field in ("stock", "min_stock", "stock_target", "pack_quantity"):
        if product.get(field) is not None:
            if method == "untracked" and field != "pack_quantity" and product[field]:
                raise HTTPException(422, "Artigos sem controlo individual não têm saldo nem limites de stock.")
            check_quantity(product, product[field])
    if product.get("stock_target") is not None and product["stock_target"] < product["min_stock"]:
        raise HTTPException(422, "O stock alvo deve ser igual ou superior ao mínimo.")


def catalogue_scope(user, *, category, supplier, search, status, low):
    """Apply identical stock filters before pagination and CSV export."""
    query = scope(user)
    if status != "all":
        query["archived"] = True if status == "archived" else {"$ne": True}
    if category:
        query["category"] = category
    if supplier:
        query["supplier"] = supplier
    if search:
        regex = {"$regex": re.escape(search), "$options": "i"}
        query["$or"] = [{key: regex} for key in ("name", "reference", "manufacturer_reference", "barcode", "supplier")]
    if low:
        # Archived, untracked and unknown balances never generate alerts.
        if status == "archived":
            return scope(user, id={"$in": []})
        query.update(archived={"$ne": True}, stock_method={"$ne": "untracked"}, stock={"$ne": None})
        query["$expr"] = {"$lte": ["$stock", "$min_stock"]}
    return query


def stock_state(product):
    if product.get("archived"):
        return "archived"
    if product.get("stock_method") == "untracked":
        return "untracked"
    if product.get("stock") is None:
        return "unknown"
    if product["stock"] <= 0:
        return "empty"
    if product["stock"] <= product["min_stock"]:
        return "low"
    return "ok"


def product_view(product, manager):
    result = {key: value for key, value in product.items() if key not in {"stock_locations", "request_key", "request_hash"}}
    result["stock_state"] = stock_state(product)
    result.pop("stock_cost_basis", None)
    if result["stock_state"] == "untracked":
        result["stock"] = None
    if not manager:
        result.pop("purchase_price", None)
        result.pop("average_cost", None)
    return result


def movement_view(movement, manager):
    return {key: value for key, value in movement.items()
        if key != "request_hash" and (manager or key not in {"unit_cost", "purchase_cost"})}


def csv_text(columns, rows):
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";")
    writer.writerow(columns)
    for row in rows:
        writer.writerow([("'" + value if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@"))
            else value) for value in row])
    return output.getvalue()


class StockMovement(StrictModel):
    product_id: str
    kind: Literal["purchase", "consumption", "return", "adjustment_in", "adjustment_out", "reversal"]
    quantity: Decimal | None = Field(default=None, gt=0, max_digits=16, decimal_places=4)
    reason: str = Field(min_length=3, max_length=300)
    packages: bool = False
    notes: str | None = Field(default=None, max_length=1000)
    reference: str | None = Field(default=None, max_length=150)
    occurred_at: datetime | None = None
    location_id: str | None = None
    unit_cost: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=4)
    reverses_id: str | None = None
    work_order_id: str | None = None
    idempotency_key: str = Field(min_length=8, max_length=150)


class CountStart(StrictModel):
    title: str = Field(min_length=1, max_length=150)
    product_ids: list[str] = Field(min_length=1, max_length=200)
    location_id: str | None = None


class CountReview(StrictModel):
    revision: int | None = Field(default=None, ge=1)
    quantities: dict[str, Decimal] = Field(max_length=200)


def register_stock(api, db, access, apply_delta):
    workshop = Depends(access.workshop)
    revision_query = Query(ge=1)
    @api.get("/stock/overview")
    async def overview(user=workshop):
        from roadmesh.modules.operations.stock_pro import is_stock_pro

        manager = await access.is_workshop_manager(user)
        pro_manager = manager and await is_stock_pro(db, user)
        fields = {"_id": 0, "stock": 1, "min_stock": 1, "stock_method": 1}
        if manager:
            fields.update(id=1, name=1)
        totals = {"active": 0, "low": 0, "empty": 0}
        alerts = []
        async for product in db.products.find(scope(user, archived={"$ne": True}), fields):
            totals["active"] += 1
            state = stock_state(product)
            if state in ("low", "empty"):
                totals[state] += 1
                if manager:
                    alerts.append({"id": product["id"], "name": product["name"], "stock": product["stock"], "state": state})
        movements = await db.stock_movements.find(scope(user), {"_id": 0}).sort("created_at", -1).to_list(5)
        return {**totals, "alerts": alerts, "recent": [movement_view(m, pro_manager) for m in movements]}

    @api.put("/stock/articles/{product_id}/archive")
    async def archive(product_id: str, archived: bool = True, user=workshop):
        async def operation(session):
            await access.require_workshop_manager(user, session)
            product = await db.products.find_one_and_update(scope(user, id=product_id),
                {"$set": {"archived": archived}, "$inc": {"stock_revision": 1}},
                return_document=ReturnDocument.AFTER, session=session)
            if not product:
                raise HTTPException(404, "Artigo não encontrado.")
            if archived and await db.purchase_orders.find_one(
                scope(user, status={"$in": ["rascunho", "por_validar", "pendente", "parcial"]},
                    **{"items.product_id": product_id}), session=session
            ):
                raise HTTPException(409, "Encerre as encomendas abertas antes de arquivar o artigo.")
            await access.audit(user, "product.archive_changed", user["workshop_id"], product_id,
                details={"archived": archived}, session=session)
            return {"ok": True}
        return await transact(db, operation)

    @api.post("/stock/movements", status_code=201)
    async def move(body: StockMovement, user=workshop):
        from roadmesh.modules.operations.stock_pro import (
            DEFAULT_LOCATION,
            require_location,
            require_stock_pro,
        )

        if body.work_order_id and body.kind != "return":
            raise HTTPException(422, "A ligação à ordem de serviço aplica-se à devolução de materiais.")
        if body.unit_cost is not None and body.kind != "purchase":
            raise HTTPException(422, "O custo de aquisição aplica-se a entradas por compra.")
        if body.occurred_at is not None and body.occurred_at.utcoffset() is None:
            raise HTTPException(422, "Indique o fuso horário do movimento.")
        digest = fingerprint(body.model_dump(mode="json", exclude={"idempotency_key"}))

        async def operation(session):
            await access.require_workshop_manager(user, session)
            # Serialize keys even when two concurrent requests name different products.
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$inc": {"stock_request_revision": 1}}, session=session)
            previous = await db.stock_movements.find_one(scope(user, request_key=body.idempotency_key), {"_id": 0}, session=session)
            if previous:
                if previous["request_hash"] != digest:
                    raise HTTPException(409, "A referência do pedido já foi usada com outros dados.")
                return movement_view(previous, True)
            location = body.location_id or DEFAULT_LOCATION
            cost = body.unit_cost
            if body.kind == "reversal":
                original = await db.stock_movements.find_one(
                    scope(user, id=body.reverses_id, product_id=body.product_id, origin="manual"), {"_id": 0}, session=session
                ) if body.reverses_id else None
                if not original or original.get("kind") not in MANUAL_TYPES or body.quantity is not None:
                    raise HTTPException(422, "Selecione um movimento manual válido para estornar na totalidade.")
                if await db.stock_movements.find_one(scope(user, reverses_id=original["id"]), session=session):
                    raise HTTPException(409, "Este movimento já foi estornado.")
                delta = -Decimal(str(original["delta"]))
                cost = original.get("unit_cost")
                location = original.get("location_id", DEFAULT_LOCATION)
            else:
                if body.quantity is None or body.reverses_id is not None:
                    raise HTTPException(422, "Indique uma quantidade positiva para o movimento.")
                delta = body.quantity * MANUAL_TYPES[body.kind]
            product = await db.products.find_one(scope(user, id=body.product_id), {"_id": 0}, session=session)
            if not product:
                raise HTTPException(404, "Artigo não encontrado.")
            if product.get("archived") or product.get("stock_method") == "untracked":
                raise HTTPException(409, "O artigo deve estar ativo e ter controlo de stock.")
            if body.work_order_id:
                order = await db.work_orders.find_one(scope(user, id=body.work_order_id), {"_id": 0}, session=session)
                if not order:
                    raise HTTPException(404, "Ordem de serviço não encontrada.")
                invoice = await db.invoices.find_one(scope(user, work_order_id=body.work_order_id), {"_id": 0}, session=session)
                if order["status"] != "concluido" or not invoice:
                    raise HTTPException(409, "Numa ordem sem documentos emitidos, corrija as quantidades na própria ordem.")
                history = await db.stock_movements.find(
                    scope(user, product_id=body.product_id, work_order_id=body.work_order_id), {"_id": 0}, session=session
                ).to_list(None)
                remainder = -sum(Decimal(str(m["delta"])) for m in history)
                if remainder <= 0 or delta > remainder:
                    raise HTTPException(409, "A quantidade excede os materiais consumidos que ainda podem ser devolvidos.")
                if history and all(m.get("unit_cost") is not None for m in history):
                    cost = -sum(Decimal(str(m["delta"])) * Decimal(str(m["unit_cost"])) for m in history) / remainder
            if location != DEFAULT_LOCATION or body.unit_cost is not None:
                await require_stock_pro(db, user, session)
                await require_location(db, user, location, session)
            if body.packages:
                if body.kind != "purchase" or not product.get("pack_quantity") or delta != delta.to_integral_value():
                    raise HTTPException(422, "Indique um número inteiro de embalagens para uma entrada por compra e configure a embalagem no artigo.")
                delta *= Decimal(str(product["pack_quantity"]))
                if delta > 1000000000:
                    raise HTTPException(422, "A quantidade convertida excede o limite permitido.")
            result = await apply_delta(user, body.product_id, delta, body.reason, session=session, kind=body.kind,
                location_id=location, incoming_cost=cost,
                origin="work_order_return" if body.work_order_id else "manual", work_order_id=body.work_order_id,
                request_key=body.idempotency_key, request_hash=digest, reverses_id=body.reverses_id,
                notes=body.notes, reference=body.reference, occurred_at=body.occurred_at.astimezone(UTC).isoformat() if body.occurred_at else timestamp())
            return movement_view(result, True)
        return await transact(db, operation)

    @api.get("/stock/inventories")
    async def inventories(user=workshop):
        await access.require_workshop_manager(user)
        return await db.product_records.find(scope(user, module=COUNT_MODULE), {"_id": 0}).sort("created_at", -1).to_list(100)

    @api.post("/stock/inventories", status_code=201)
    async def start_count(body: CountStart, user=workshop):
        from roadmesh.modules.operations.stock_pro import (
            location_balance,
            require_location,
            require_stock_pro,
        )

        async def operation(session):
            await access.require_workshop_manager(user, session)
            if body.location_id:
                await require_stock_pro(db, user, session)
                await require_location(db, user, body.location_id, session)
            products = await db.products.find(scope(user, id={"$in": body.product_ids}), {"_id": 0}, session=session).to_list(None)
            if len(products) != len(body.product_ids) or any(p.get("archived") or p.get("stock_method") == "untracked" for p in products):
                raise HTTPException(422, "Selecione artigos ativos com controlo de stock, sem repetir artigos.")
            rows = [{"product_id": p["id"], "name": p["name"], "unit": p.get("stock_unit"), "expected": float(location_balance(p, body.location_id)) if body.location_id else p["stock"],
                "stock_revision": p.get("stock_revision", 0)} for p in products]
            record = {"id": identifier(), **scope(user), "module": COUNT_MODULE, "title": body.title,
                "status": "draft", "revision": 1, "location_id": body.location_id, "lines": rows, "created_at": timestamp(), "updated_at": timestamp(),
                "actor_id": user["id"]}
            await db.product_records.insert_one(record, session=session)
            record.pop("_id", None)
            return record
        return await transact(db, operation)

    @api.put("/stock/inventories/{count_id}/review")
    async def review_count(count_id: str, body: CountReview, user=workshop):
        async def operation(session):
            await access.require_workshop_manager(user, session)
            query = scope(user, module=COUNT_MODULE, id=count_id)
            record = await db.product_records.find_one_and_update(query, {"$inc": {"revision": 1}},
                return_document=ReturnDocument.AFTER, session=session)
            if not record:
                raise HTTPException(404, "Inventário não encontrado.")
            if record["status"] not in {"draft", "review"}:
                raise HTTPException(409, "Este inventário já foi encerrado.")
            if body.revision is not None and record["revision"] != body.revision + 1:
                raise HTTPException(409, "A contagem foi alterada entretanto. Atualize a página.")
            if set(body.quantities) != {line["product_id"] for line in record["lines"]}:
                raise HTTPException(422, "Indique uma quantidade contada para cada artigo.")
            products = await db.products.find(
                scope(user, id={"$in": list(body.quantities)}),
                {"_id": 0, "id": 1, "stock_method": 1, "stock_precision": 1},
                session=session,
            ).to_list(None)
            by_id = {product["id"]: product for product in products}
            for line in record["lines"]:
                product = by_id.get(line["product_id"])
                counted = body.quantities[line["product_id"]]
                if not product or not counted.is_finite() or counted < 0 or counted > 1000000000 or counted != counted.quantize(Decimal(".0001")):
                    raise HTTPException(422, "Quantidade contada inválida.")
                check_quantity(product, counted)
                line["counted"] = float(counted)
                line["difference"] = float(counted - Decimal(str(line["expected"])))
            await db.product_records.update_one(query, {"$set": {"lines": record["lines"], "status": "review", "updated_at": timestamp()}}, session=session)
            return {"ok": True}
        return await transact(db, operation)

    @api.post("/stock/inventories/{count_id}/{action}")
    async def finish_count(count_id: str, action: Literal["complete", "cancel"], revision: int = revision_query,
            user=workshop):
        from roadmesh.modules.operations.stock_pro import (
            DEFAULT_LOCATION,
            location_balance,
            require_stock_pro,
        )

        async def operation(session):
            await access.require_workshop_manager(user, session)
            query = scope(user, module=COUNT_MODULE, id=count_id)
            record = await db.product_records.find_one(query, {"_id": 0}, session=session)
            if not record:
                raise HTTPException(404, "Inventário não encontrado.")
            final_status = "completed" if action == "complete" else "cancelled"
            if record["status"] == final_status:
                return {"ok": True, "already": True}
            if record["revision"] != revision or record["status"] in {"completed", "cancelled"}:
                raise HTTPException(409, "O inventário foi alterado. Atualize a página.")
            await db.product_records.update_one(query, {"$inc": {"revision": 1}}, session=session)
            if action == "complete":
                location = record.get("location_id")
                if location:
                    await require_stock_pro(db, user, session)
                if record["status"] != "review":
                    raise HTTPException(409, "Reveja a contagem antes de concluir.")
                for line in sorted(record["lines"], key=lambda item: item["product_id"]):
                    product = await db.products.find_one_and_update(scope(user, id=line["product_id"]), {"$inc": {"stock_revision": 1}},
                        return_document=ReturnDocument.AFTER, session=session)
                    if not product or product.get("archived") or product.get("stock_method") == "untracked" or (
                        product["stock_revision"] != line["stock_revision"] + 1 or (
                            location_balance(product, location) if location else Decimal(str(product["stock"]))
                        ) != Decimal(str(line["expected"]))
                    ):
                        raise HTTPException(409, "O saldo mudou após a abertura. Cancele e inicie nova contagem.")
                    await apply_delta(user, line["product_id"], line["difference"], f"Inventário: {record['title']}",
                        session=session, kind="inventory", origin="inventory", inventory_id=count_id,
                        location_id=location or DEFAULT_LOCATION)
            await db.product_records.update_one(query, {"$set": {"revision": revision + 1,
                "status": final_status, "closed_by": user["id"], "updated_at": timestamp()}}, session=session)
            return {"ok": True}
        return await transact(db, operation)

    @api.get("/stock/export")
    async def export(category: str | None = None, supplier: str | None = None, search: str = "",
            status: Literal["active", "archived", "all"] = "active", low: bool = False, user=workshop):
        await access.require_workshop_manager(user)
        query = catalogue_scope(user, category=category, supplier=supplier, search=search, status=status, low=low)
        fields = {"_id": 0, "reference": 1, "name": 1, "category": 1, "supplier": 1, "stock_unit": 1,
                  "stock_method": 1, "stock": 1, "min_stock": 1, "archived": 1}
        products = await db.products.find(query, fields).sort([("name", 1), ("id", 1)]).to_list(None)
        snapshot = timestamp()
        rows = ((p["reference"], p["name"], p.get("category"), p.get("supplier"), p.get("stock_unit"),
            None if p.get("stock_method") == "untracked" else p.get("stock"), stock_state(p),
            "Sim" if p.get("stock_method") == "estimated" else "Não", snapshot) for p in products)
        return {"filename": "inventario-operacional.csv", "csv": csv_text(
            ("Referência", "Artigo", "Categoria", "Fornecedor", "Unidade", "Quantidade", "Estado", "Estimado", "Data UTC"), rows)}
