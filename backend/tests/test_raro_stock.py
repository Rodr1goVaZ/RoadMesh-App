from uuid import uuid4

from conftest import API, checked


def article(s, **values):
    return checked(s.post(API + "/products", json={
        "name": "Filtro de óleo", "reference": uuid4().hex, "stock_method": "unit",
        "stock_unit": "un", "stock_precision": 0, "min_stock": 2, **values,
    }), 201)


def change(s, pid, kind, amount, **fields):
    return s.post(API + "/stock/movements", json={
        "product_id": pid, "kind": kind, "quantity": amount, "reason": "Teste de stock",
        "idempotency_key": uuid4().hex, **fields,
    })


def test_basic_movements_alerts_and_isolation(session_a, session_b):
    s, other = session_a["session"], session_b["session"]
    p = article(s, stock=10)
    pid = p["id"]
    key = uuid4().hex
    first = checked(change(s, pid, "consumption", 3, idempotency_key=key), 201)
    assert checked(change(s, pid, "consumption", 3, idempotency_key=key), 201)["id"] == first["id"]
    assert change(s, pid, "consumption", 2, idempotency_key=key).status_code == 409
    assert change(s, pid, "purchase", ".5").status_code == 422
    assert change(other, pid, "purchase", 1).status_code == 404
    assert checked(s.get(API + "/products/" + pid))["stock"] == 7
    checked(change(s, pid, "consumption", 5), 201)
    alerts = checked(s.get(API + "/stock/overview"))["alerts"]
    assert [a["state"] for a in alerts if a["id"] == pid] == ["low"]
    checked(change(s, pid, "consumption", 2), 201)
    assert checked(s.get(API + "/products/" + pid))["stock_state"] == "empty"
    assert change(s, pid, "consumption", 1).status_code == 409
    checked(change(s, pid, "return", 5), 201)
    assert all(a["id"] != pid for a in checked(s.get(API + "/stock/overview"))["alerts"])


def test_basic_fractional_and_untracked(session_a):
    s = session_a["session"]
    oil = article(s, stock=5, stock_method="volume", stock_unit="L", stock_precision=3)
    checked(change(s, oil["id"], "consumption", "1.125"), 201)
    assert checked(s.get(API + "/products/" + oil["id"]))["stock"] == 3.875
    rag = article(s, stock_method="untracked", min_stock=0)
    assert rag["stock"] is None
    assert rag["stock_state"] == "untracked"
    assert change(s, rag["id"], "purchase", 1).status_code == 409


def test_basic_count_review_atomic_confirmation_and_csv(session_a):
    s = session_a["session"]
    p = article(s, stock=10)
    pid = p["id"]
    endpoint = API + "/stock/inventories"

    def review():
        count = checked(s.post(endpoint, json={"title": "Contagem A", "product_ids": [pid]}), 201)
        path = endpoint + "/" + count["id"]
        checked(s.put(path + "/review", json={"quantities": {pid: 8}}))
        return path

    stale = review()
    checked(change(s, pid, "purchase", 1), 201)
    assert s.post(stale + "/complete?revision=2").status_code == 409
    checked(s.post(stale + "/cancel?revision=2"))
    assert checked(s.get(API + "/products/" + pid))["stock"] == 11
    path = review()
    checked(s.post(path + "/complete?revision=2"))
    assert checked(s.post(path + "/complete?revision=2"))["already"]
    assert checked(s.get(API + "/products/" + pid))["stock"] == 8
    export = checked(s.get(API + "/stock/export"))
    assert p["reference"] in export["csv"]


def test_basic_consumption_once_on_service_completion(session_a):
    s = session_a["session"]
    product = article(s, stock=10, sale_price=2)
    pid = product["id"]
    car = checked(s.get(API + "/vehicles"))[0]
    payload = {"client_id": car["client_id"], "vehicle_id": car["id"],
        "items": [{"item_type": "peca", "description": product["name"], "product_id": pid,
                   "quantity": 3, "unit_price": 2}]}
    payload["idempotency_key"] = uuid4().hex
    work = checked(s.post(API + "/work-orders", json=payload), 201)
    assert checked(s.post(API + "/work-orders", json=payload), 201)["id"] == work["id"]
    path = API + "/work-orders/" + work["id"]
    balance = lambda: checked(s.get(API + "/products/" + pid))["stock"]
    assert balance() == 10
    payload["status"] = "concluido"
    checked(s.put(path, json=payload))
    checked(s.put(path, json=payload))
    assert balance() == 7
    checked(s.put(path, json={**payload, "status": "diagnostico"}))
    assert balance() == 10
    checked(s.put(path, json=payload))
    checked(s.post(API + "/invoices", json={"work_order_id": work["id"], "document_type": "fatura"}), 201)
    assert balance() == 7
    refund = checked(change(s, pid, "return", 1, work_order_id=work["id"]), 201)
    assert refund["work_order_id"] == work["id"]
    assert balance() == 8
    assert change(s, pid, "return", 3, work_order_id=work["id"]).status_code == 409


def test_pro_transfers_permissions_and_downgrade(session_a, session_b):
    s, other = session_a["session"], session_b["session"]
    p = article(s, stock=10)
    locations = API + "/stock/pro/locations"
    transfers = API + "/stock/pro/transfers"
    assert s.get(locations).status_code == 403
    checked(s.put(API + "/stock/mode", json={"mode": "pro"}))
    warehouse = checked(s.post(locations, json={"name": uuid4().hex}), 201)
    shelf = checked(s.post(locations, json={"name": "Estante A", "parent_id": warehouse["id"]}), 201)
    payload = {"product_id": p["id"], "source": "default", "destination": shelf["id"], "quantity": 4, "idempotency_key": uuid4().hex}
    moved = checked(s.post(transfers, json=payload), 201)
    assert moved["delta"] == 0 and moved["quantity"] == 4
    assert checked(s.post(transfers, json=payload), 201)["id"] == moved["id"]
    assert s.post(transfers, json={**payload, "quantity": 7, "idempotency_key": uuid4().hex}).status_code == 409
    assert checked(s.get(API + "/products/" + p["id"]))["stock"] == 10
    local = checked(s.get(API + "/stock/pro/balances", params={"location_id": shelf["id"]}))
    assert next(row for row in local if row["id"] == p["id"])["quantity"] == 4
    assert s.put(API + "/stock/mode", json={"mode": "basic"}).status_code == 409
    checked(other.put(API + "/stock/mode", json={"mode": "pro"}))
    assert other.get(API + "/stock/pro/balances", params={"location_id": shelf["id"]}).status_code == 404
    checked(s.post(transfers, json={**payload, "source": shelf["id"], "destination": "default", "idempotency_key": uuid4().hex}), 201)
    checked(s.put(API + "/stock/mode", json={"mode": "basic"}))
    assert s.get(locations).status_code == 403
    checked(s.put(API + "/stock/mode", json={"mode": "pro"}))
    assert shelf["id"] in {loc["id"] for loc in checked(s.get(locations))}


def test_pro_valuation_replenishment_and_fractional_receipt(session_a):
    s = session_a["session"]
    checked(s.put(API + "/stock/mode", json={"mode": "pro"}))
    p = article(s, name="Óleo", stock=2, stock_method="volume", stock_unit="L", stock_precision=3,
        stock_target=7, pack_quantity=2.5, supplier=uuid4().hex, purchase_price=8)
    pid = p["id"]
    def needs():
        return next(row for row in checked(s.get(API + "/stock/pro/replenishment")) if row["product_id"] == pid)

    assert needs()["suggestion"] == 5
    endpoint = API + "/stock/pro/replenishment/" + pid + "/draft"
    order = checked(s.post(endpoint))
    assert order["items"][0]["quantity"] == 5
    assert s.post(endpoint).status_code == 409
    assert needs()["pending"] == 5 and needs()["suggestion"] == 0
    path = API + "/purchase-orders/" + order["id"]
    checked(s.post(path + "/validate"))
    partial = {"idempotency_key": uuid4().hex, "items": [{"product_id": pid, "quantity": "2.5"}]}
    checked(s.post(path + "/receive", json=partial))
    assert checked(s.post(path + "/receive", json=partial))["already"]
    assert checked(s.get(API + "/products/" + pid))["stock"] == 4.5
    checked(s.post(path + "/receive", json={**partial, "idempotency_key": uuid4().hex}))
    assert checked(s.get(API + "/products/" + pid))["stock"] == 7
    checked(change(s, pid, "purchase", 1, unit_cost=16), 201)
    report = checked(s.get(API + "/stock/pro/report", params={"product_id": pid}))
    assert report["valuations"][0]["value"] == "72.00"
    assert report["movements"][0]["unit_cost"] == "16"
    unknown = article(s, stock=1)
    assert checked(s.get(API + "/stock/pro/report", params={"product_id": unknown["id"]}))["valuations"][0]["value"] is None
    export = checked(s.get(API + "/stock/pro/report", params={"product_id": pid, "output": "valuation_csv"}))
    assert "Óleo" in export["csv"] and "72.00" in export["csv"]
    assert "Filtro de óleo" not in export["csv"]


def test_basic_reversal_and_archiving_preserve_ledger(session_a):
    s = session_a["session"]
    request_key = uuid4().hex
    p = article(s, stock=10, reference="", idempotency_key=request_key)
    pid = p["id"]
    assert article(s, stock=10, reference="", idempotency_key=request_key)["id"] == pid
    out = checked(change(s, pid, "consumption", 3), 201)
    checked(change(s, pid, "reversal", None, reverses_id=out["id"]), 201)
    assert change(s, pid, "reversal", None, reverses_id=out["id"]).status_code == 409
    checked(s.put(f"{API}/stock/articles/{pid}/archive"))
    assert all(row["id"] != pid for row in checked(s.get(API + "/products")))
    archived = checked(s.get(API + "/products", params={"archived": True}))
    assert any(row["id"] == pid for row in archived)
    restored = checked(s.get(API + "/products/" + pid))
    assert restored["stock"] == 10 and len(restored["movements"]) == 3


def test_low_stock_is_filtered_before_pagination_and_matches_export(session_a):
    s = session_a["session"]
    prefix = uuid4().hex
    article(s, name=prefix + " A", stock=10)
    low = article(s, name=prefix + " B", stock=2)
    article(s, name=prefix + " C", stock_method="untracked", min_stock=0)
    empty = article(s, name=prefix + " D", stock=0)
    archived = article(s, name=prefix + " E", stock=0)
    checked(s.put(API + "/stock/articles/" + archived["id"] + "/archive"))
    params = {"search": prefix, "low": True}
    for page, expected in enumerate(([low["id"]], [empty["id"]], [])):
        results = checked(s.get(API + "/products", params={**params, "skip": page, "limit": 1}))
        assert [row["id"] for row in results] == expected
    assert checked(s.get(API + "/products", params={**params, "archived": True})) == []
    export = checked(s.get(API + "/stock/export", params={**params, "status": "all"}))["csv"]
    assert export.count(prefix) == 2
    assert low["reference"] in export and empty["reference"] in export
