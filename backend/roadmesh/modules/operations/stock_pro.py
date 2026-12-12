"""RaRo Stock Pro capabilities over the same product balances and movement ledger."""

from collections import defaultdict
from datetime import date, datetime, time
from decimal import ROUND_CEILING, Decimal
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException
from pydantic import Field

from roadmesh.core.access_control import StrictModel
from roadmesh.core.identifiers import identifier, timestamp
from roadmesh.domain.business_rules import fingerprint, money, text
from roadmesh.infrastructure.database.integrity import tenant_filter as scope, transact
from roadmesh.modules.operations.stock import (
    COUNT_MODULE,
    csv_text,
    movement_view,
)

DEFAULT_LOCATION = "default"
LOCATION_MODULE = "stock_location"
OPEN_ORDERS = ("rascunho", "por_validar", "pendente", "parcial")


async def is_stock_pro(db, user, session=None):
    settings = await db.workshops.find_one({"id": user["workshop_id"]}, {"_id": 0, "stock_mode": 1}, session=session)
    return bool(settings and settings.get("stock_mode") == "pro")


async def require_stock_pro(db, user, session=None):
    if not await is_stock_pro(db, user, session):
        raise HTTPException(403, "Esta operação requer RaRo Stock Pro.")


async def require_location(db, user, location, session=None):
    if location == DEFAULT_LOCATION:
        return
    if not await db.product_records.find_one(scope(user, id=location, module=LOCATION_MODULE), {"_id": 0}, session=session):
        raise HTTPException(404, "Localização de stock não encontrada nesta oficina.")


def location_balance(product, location):
    locations = product.get("stock_locations") or {}
    if location == DEFAULT_LOCATION:
        return Decimal(str(product["stock"])) - sum(Decimal(str(value)) for value in locations.values())
    return Decimal(str(locations.get(location, 0)))


def balance_update(product, change, location, destination=None):
    locations = {key: Decimal(str(value)) for key, value in (product.get("stock_locations") or {}).items()}
    ending = location_balance(product, location) + change
    if ending < 0:
        raise HTTPException(409, "Stock insuficiente na localização de origem.")
    if location != DEFAULT_LOCATION:
        locations[location] = ending
    if destination and destination != DEFAULT_LOCATION:
        locations[destination] = location_balance(product, destination) - change
    return {key: str(value) for key, value in locations.items() if value}


def apply_cost(product, change, balance, kind, incoming_cost):
    """Value all known units at their moving average, and flag incomplete balances."""
    previous_stock = Decimal(str(product["stock"]))
    basis = product.get("stock_cost_basis")
    current_cost = Decimal(basis) if basis is not None and previous_stock else None
    if change < 0:
        unit_cost = Decimal(str(incoming_cost)) if kind == "reversal" and incoming_cost is not None else current_cost
        if not balance or current_cost is None or unit_cost is None:
            return None, str(unit_cost) if unit_cost is not None else None
        remaining = current_cost * previous_stock + unit_cost * change
        average = (remaining / balance).quantize(Decimal(".00000001")) if remaining >= 0 else None
        return str(average) if average is not None else None, str(unit_cost)
    if change == 0:
        return basis, basis
    if incoming_cost is not None:
        unit_cost = Decimal(str(incoming_cost))
    elif kind in {"inventory", "adjustment_in"}:
        unit_cost = current_cost
    else:
        unit_cost = None
    average = None
    if unit_cost is not None and (not previous_stock or current_cost is not None):
        average = ((current_cost or 0) * previous_stock + unit_cost * change) / balance
    return (str(average.quantize(Decimal(".00000001"))) if average is not None else None,
        str(unit_cost) if unit_cost is not None else None)


async def pending_quantities(db, user, session=None):
    pending = defaultdict(Decimal)
    orders = await db.purchase_orders.find(scope(user, status={"$in": list(OPEN_ORDERS)}), {"_id": 0, "items": 1}, session=session).to_list(None)
    for order in orders:
        for line in order["items"]:
            pending[line["product_id"]] += Decimal(str(line["quantity"])) - Decimal(str(line.get("received_quantity", 0)))
    return pending


def restock_row(product, pending):
    if product.get("archived") or product.get("stock_method") == "untracked" or product["stock"] > product["min_stock"]:
        return None
    stock = Decimal(str(product["stock"]))
    target = product.get("stock_target")
    suggestion = None
    if target is not None:
        suggestion = max(Decimal(0), Decimal(str(target)) - stock - pending)
        packaging = product.get("pack_quantity")
        if packaging:
            pack = Decimal(str(packaging))
            suggestion = (suggestion / pack).to_integral_value(rounding=ROUND_CEILING) * pack
    return {"product_id": product["id"], "name": product["name"], "unit": product.get("stock_unit"),
        "supplier": product.get("supplier"), "stock": product["stock"], "minimum": product["min_stock"],
        "target": target, "pending": float(pending), "suggestion": float(suggestion) if suggestion is not None else None}


class Mode(StrictModel):
    mode: Literal["basic", "pro"]


class Location(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: str | None = None


class Transfer(StrictModel):
    product_id: str
    source: str
    destination: str
    quantity: Decimal = Field(gt=0, max_digits=16, decimal_places=4)
    reason: str = Field(default="Transferência interna", min_length=3, max_length=300)
    idempotency_key: str = Field(min_length=8, max_length=150)


def register_stock_pro(api, db, access, apply_delta):
    workshop = Depends(access.workshop)

    async def manager_pro(user, session=None):
        await access.require_workshop_manager(user, session)
        await require_stock_pro(db, user, session)

    @api.get("/stock/mode")
    async def stock_mode(user=workshop):
        return {"mode": "pro" if await is_stock_pro(db, user) else "basic"}

    @api.put("/stock/mode")
    async def set_mode(body: Mode, user=workshop):
        async def operation(session):
            await access.require_workshop_manager(user, session)
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$inc": {"stock_request_revision": 1}}, session=session)
            if body.mode == "pro" and getattr(db, "is_postgres", False) is True and db.columns["purchase_order_items"]["quantity"] != "numeric":
                raise HTTPException(409, "Aplique a migração SQL 009 antes de ativar RaRo Stock Pro.")
            if body.mode == "basic":
                products = await db.products.find(scope(user), {"_id": 0, "stock_locations": 1}, session=session).to_list(None)
                if any(p.get("stock_locations") for p in products):
                    raise HTTPException(409, "Transfira primeiro os saldos para o Stock principal. O histórico e as localizações serão preservados.")
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$set": {"stock_mode": body.mode}}, session=session)
            await access.audit(user, "stock.mode_changed", user["workshop_id"], details={"mode": body.mode}, session=session)
            return {"mode": body.mode}
        return await transact(db, operation)

    @api.get("/stock/pro/locations")
    async def locations(user=workshop):
        await require_stock_pro(db, user)
        records = await db.product_records.find(scope(user, module=LOCATION_MODULE), {"_id": 0}).sort("created_at", 1).to_list(None)
        return [{"id": DEFAULT_LOCATION, "title": "Stock principal", "parent_id": None}, *records]

    @api.post("/stock/pro/locations", status_code=201)
    async def create_location(body: Location, user=workshop):
        async def operation(session):
            await manager_pro(user, session)
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$inc": {"stock_request_revision": 1}}, session=session)
            if body.parent_id:
                await require_location(db, user, body.parent_id, session)
            key = text(body.name)
            dimensions = scope(user, module=LOCATION_MODULE, parent_id=body.parent_id, name_key=key)
            if await db.product_records.find_one(dimensions, session=session) or (not body.parent_id and key == "stock principal"):
                raise HTTPException(409, "Já existe uma localização com este nome ao mesmo nível.")
            record = {"id": identifier(), **dimensions, "title": body.name, "status": "active",
                "revision": 1, "created_at": timestamp(), "updated_at": timestamp()}
            await db.product_records.insert_one(record, session=session)
            record.pop("_id", None)
            return record
        return await transact(db, operation)

    @api.get("/stock/pro/balances")
    async def balances(location_id: str | None = None, user=workshop):
        await require_stock_pro(db, user)
        if location_id:
            await require_location(db, user, location_id)
        products = await db.products.find(scope(user), {"_id": 0}).sort("name", 1).to_list(None)
        rows = []
        for p in products:
            if p.get("stock_method") == "untracked":
                continue
            quantity = location_balance(p, location_id) if location_id else Decimal(str(p["stock"]))
            if quantity or (not location_id and not p.get("archived")):
                rows.append({"id": p["id"], "name": p["name"], "unit": p.get("stock_unit"),
                    "quantity": float(quantity), "archived": bool(p.get("archived"))})
        return rows

    @api.post("/stock/pro/transfers", status_code=201)
    async def transfer(body: Transfer, user=workshop):
        if body.source == body.destination:
            raise HTTPException(422, "A origem e o destino devem ser diferentes.")
        digest = fingerprint(body.model_dump(mode="json", exclude={"idempotency_key"}))

        async def operation(session):
            await manager_pro(user, session)
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$inc": {"stock_request_revision": 1}}, session=session)
            existing = await db.stock_movements.find_one(scope(user, request_key=body.idempotency_key), {"_id": 0}, session=session)
            if existing:
                if existing.get("request_hash") != digest:
                    raise HTTPException(409, "A referência do pedido já foi usada com outros dados.")
                return movement_view(existing, True)
            await require_location(db, user, body.source, session)
            await require_location(db, user, body.destination, session)
            result = await apply_delta(user, body.product_id, 0, body.reason, session=session, kind="transfer", origin="manual",
                location_id=body.source, destination_id=body.destination, transfer_quantity=body.quantity,
                request_hash=digest, request_key=body.idempotency_key)
            return movement_view(result, True)
        return await transact(db, operation)

    @api.get("/stock/pro/replenishment")
    async def replenishment(user=workshop):
        await manager_pro(user)
        pending = await pending_quantities(db, user)
        products = await db.products.find(scope(user), {"_id": 0}).sort([("supplier", 1), ("name", 1)]).to_list(None)
        return [row for p in products if (row := restock_row(p, pending.get(p["id"], Decimal(0)))) is not None]

    @api.post("/stock/pro/replenishment/{product_id}/draft")
    async def propose(product_id: str, user=workshop):
        from roadmesh.modules.operations.service import draft_product

        async def operation(session):
            await manager_pro(user, session)
            await db.workshops.update_one({"id": user["workshop_id"]}, {"$inc": {"draft_revision": 1}}, session=session)
            product = await db.products.find_one_and_update(scope(user, id=product_id), {"$inc": {"reference_revision": 1}},
                return_document=True, session=session)
            if not product:
                raise HTTPException(404, "Artigo não encontrado.")
            pending = await pending_quantities(db, user, session)
            row = restock_row(product, pending[product_id])
            if not row or not row["suggestion"]:
                raise HTTPException(409, "Sem quantidade a propor. Reveja o alvo e as encomendas abertas.")
            return await draft_product(db, user, product, session, quantity=row["suggestion"])
        return await transact(db, operation)

    @api.get("/stock/pro/report")
    async def report(start: date | None = None, end: date | None = None, location_id: str | None = None,
            product_id: str | None = None, kind: str | None = None, supplier: str | None = None,
            work_order_id: str | None = None, actor_id: str | None = None,
            output: Literal["json", "csv", "valuation_csv"] = "json", user=workshop):
        await manager_pro(user)
        if start and end and start > end:
            raise HTTPException(422, "A data inicial deve anteceder a data final.")
        location_ids = None
        if location_id:
            await require_location(db, user, location_id)
            records = await db.product_records.find(scope(user, module=LOCATION_MODULE), {"_id": 0}).sort("created_at", 1).to_list(None)
            location_ids = {location_id}
            for record in records:
                if record.get("parent_id") in location_ids:
                    location_ids.add(record["id"])
        product_scope = scope(user)
        if product_id:
            product_scope["id"] = product_id
        if supplier:
            product_scope["supplier"] = supplier
        products = []
        if output != "csv":
            fields = {"_id": 0, "id": 1, "name": 1, "category": 1, "stock": 1, "stock_unit": 1,
                      "stock_method": 1, "stock_cost_basis": 1, "stock_locations": 1}
            products = await db.products.find(product_scope, fields).sort("name", 1).to_list(None)
        categories = {p["id"]: p.get("category") for p in products}
        valuations = []
        for p in products:
            if p.get("stock_method") == "untracked":
                continue
            qty = sum(location_balance(p, loc) for loc in location_ids) if location_ids else Decimal(str(p["stock"]))
            if not qty:
                continue
            average = p.get("stock_cost_basis")
            valuations.append({"product_id": p["id"], "name": p["name"], "category": p.get("category"), "quantity": float(qty),
                "unit": p.get("stock_unit"), "average": average, "value": str(money(qty * Decimal(average))) if average is not None else None})
        if output == "valuation_csv":
            return {"filename": "valorizacao-stock-pro.csv", "csv": csv_text(
                ("Artigo", "Categoria", "Quantidade", "Unidade", "Custo médio", "Valor", "Estado"),
                ((row["name"], row["category"], row["quantity"], row["unit"], row["average"], row["value"],
                  "Custo incompleto" if row["value"] is None else "Valorizado") for row in valuations))}
        zone = ZoneInfo("Europe/Lisbon")
        since = datetime.combine(start, time.min, zone) if start else None
        until = datetime.combine(end, time.max, zone) if end else None
        movement_scope = scope(user, **{key: value for key, value in {
            "product_id": product_id, "kind": kind, "supplier": supplier, "work_order_id": work_order_id, "actor_id": actor_id,
        }.items() if value})
        movements = []
        movement_count = 0
        actors = {}
        consumption = defaultdict(lambda: {"quantity": Decimal(0), "value": Decimal(0), "incomplete": False})
        order_costs = defaultdict(lambda: {"value": Decimal(0), "incomplete": False})
        async for move in db.stock_movements.find(movement_scope, {"_id": 0}).sort([("created_at", -1), ("id", 1)]):
            at = datetime.fromisoformat(move.get("occurred_at") or move["created_at"])
            if (since and at < since) or (until and at > until):
                continue
            if location_ids and not ({move.get("location_id", DEFAULT_LOCATION), move.get("destination_id")} & location_ids):
                continue
            movement_count += 1
            if output == "csv":
                movements.append(move)
                continue
            if len(movements) < 200:
                movements.append(movement_view(move, True))
            if move.get("actor_id") and move.get("actor_name"):
                actors[move["actor_id"]] = move["actor_name"]
            delta = Decimal(str(move["delta"]))
            if delta < 0 and move.get("kind", "consumption") == "consumption":
                entry = consumption[(move.get("product_id"), move.get("product_name"), move.get("unit"))]
                entry["quantity"] -= delta
                if move.get("unit_cost") is None:
                    entry["incomplete"] = True
                else:
                    entry["value"] -= delta * Decimal(str(move["unit_cost"]))
            if move.get("work_order_id"):
                entry = order_costs[move["work_order_id"]]
                if move.get("unit_cost") is None:
                    entry["incomplete"] = True
                else:
                    entry["value"] -= delta * Decimal(str(move["unit_cost"]))
        if output == "csv":
            return {"filename": "historico-stock-pro.csv", "csv": csv_text(
                ("Data", "Artigo", "Tipo", "Movimento", "Unidade", "Saldo", "Origem", "Destino", "Fornecedor", "OS", "Responsável", "Motivo", "Custo unitário"),
                ((m.get("occurred_at") or m["created_at"], m.get("product_name"), m.get("kind"), m.get("quantity") if m.get("kind") == "transfer" else m["delta"],
                  m.get("unit"), m.get("balance"), m.get("location_id", DEFAULT_LOCATION), m.get("destination_id"), m.get("supplier"),
                  m.get("work_order_id"), m.get("actor_name"), m.get("reason"), m.get("unit_cost")) for m in movements))}
        inventory = []
        counts = await db.product_records.find(scope(user, module=COUNT_MODULE, status="completed"), {"_id": 0}).sort("updated_at", -1).to_list(None)
        for count in counts:
            at = datetime.fromisoformat(count["updated_at"])
            if (since and at < since) or (until and at > until) or (location_ids and count.get("location_id") not in location_ids):
                continue
            inventory.extend({"inventory": count["title"], "product": line["name"], "difference": line["difference"],
                "unit": line.get("unit")} for line in count["lines"] if line["difference"] and
                (not product_id or line["product_id"] == product_id))
        return {"valuations": valuations, "movements": movements, "movement_count": movement_count, "actors": actors,
            "consumption": [{"name": name, "category": categories.get(pid), "unit": unit, **entry}
                for (pid, name, unit), entry in
                sorted(consumption.items(), key=lambda pair: pair[1]["quantity"], reverse=True)],
            "order_costs": [{"work_order_id": wo, **entry} for wo, entry in order_costs.items()],
            "divergences": inventory}
