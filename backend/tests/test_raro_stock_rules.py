import csv
import io
from decimal import Decimal

import pytest
from fastapi import HTTPException
from roadmesh.modules.operations.stock import (
    check_quantity,
    csv_text,
    product_view,
    stock_state,
    validate_product_settings,
)


def test_basic_quantity_precision_and_modes():
    unit = {"stock_method": "unit", "stock_unit": "un", "stock_precision": 0, "stock": 10, "min_stock": 2}
    validate_product_settings(unit)
    with pytest.raises(HTTPException, match="precisão"):
        check_quantity(unit, Decimal("1.1"))
    volume = {**unit, "stock_method": "volume", "stock_unit": "L", "stock_precision": 3}
    validate_product_settings(volume)
    check_quantity(volume, Decimal("1.125"))
    with pytest.raises(HTTPException, match="compatíveis"):
        validate_product_settings({**volume, "stock_unit": "kg"})
    with pytest.raises(HTTPException, match="saldo"):
        validate_product_settings({**unit, "stock_method": "untracked"})


def test_basic_alert_precedence_and_cost_visibility():
    article = {"stock": 0, "min_stock": 2, "purchase_price": 12}
    assert stock_state(article) == "empty"
    assert stock_state({**article, "stock": 2}) == "low"
    assert stock_state({**article, "stock": 3}) == "ok"
    assert stock_state({**article, "stock": None}) == "unknown"
    result = product_view({**article, "stock_method": "untracked"}, False)
    assert result["stock"] is None
    assert result["stock_state"] == "untracked"
    assert "purchase_price" not in result


def test_basic_operational_csv_escapes_formulas_and_delimiters():
    content = csv_text(("Artigo", "Saldo"), [(" =TEST()", 0), ("Filtro; óleo", Decimal("1.25"))])
    rows = list(csv.reader(io.StringIO(content), delimiter=";"))
    assert rows[1:] == [["' =TEST()", "0"], ["Filtro; óleo", "1.25"]]


def test_pro_cost_and_location_balances():
    from roadmesh.modules.operations.stock_pro import (
        apply_cost,
        balance_update,
        location_balance,
    )

    article = {"stock": 10, "stock_cost_basis": "2", "stock_locations": {"shelf": "4"}}
    assert location_balance(article, "default") == 6
    assert balance_update(article, Decimal(-3), "default", "shelf") == {"shelf": "7"}
    assert balance_update(article, Decimal(-4), "shelf", "default") == {}
    with pytest.raises(HTTPException, match="insuficiente"):
        balance_update(article, Decimal(-5), "shelf", "default")
    assert apply_cost(article, Decimal(2), Decimal(12), "purchase", Decimal(8)) == ("3.00000000", "8")
    assert apply_cost(article, Decimal(-10), Decimal(0), "consumption", None) == (None, "2")
    assert apply_cost(article, Decimal(1), Decimal(11), "purchase", None) == (None, None)


def test_pro_replenishment_respects_packaging_and_pending():
    from roadmesh.modules.operations.stock_pro import restock_row

    article = {"id": "p", "name": "Óleo", "stock": 2, "min_stock": 2, "stock_target": 9, "pack_quantity": 3}
    assert restock_row(article, Decimal(5))["suggestion"] == 3
    assert restock_row(article, Decimal(7))["suggestion"] == 0
    assert restock_row({**article, "stock_target": None}, Decimal(0))["suggestion"] is None
