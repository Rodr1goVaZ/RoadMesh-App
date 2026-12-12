"""Exact table inventories shared by private backup and restore tools."""
BASE = 'workshops clients users vehicles products appointments quotes work_orders work_order_items quote_items purchase_orders purchase_order_items stock_movements media photos damages invoices counters revoked_sessions login_limits support_sessions admin_support_audit'.split()
BUSINESS = 'suppliers financial_movements order_receipts reorder_needs password_resets'.split()
STAND = 'stand_inventory stand_leads stand_sales'.split()
PLATFORM = 'platform_service_periods platform_service_movements'.split()


# Each entry adds tables to the preceding schema. Migration 004 only grants roles.
MIGRATIONS = (
    (2, ("001_initial.sql", "002_backend_compatibility.sql"), BASE),
    (3, ("003_business_modules.sql", "004_runtime_role.sql"), BUSINESS),
    (5, ("005_company_modules_stand.sql",), STAND),
    (6, ("006_platform_service_ledger.sql",), PLATFORM),
    (7, ("007_module_presets.sql",), ["module_presets"]),
    (8, ("008_product_catalog.sql",), ["product_records"]),
    (9, ("009_raro_stock.sql",), []),
)


def schema_for_version(version):
    tables, migrations = [], []
    for number, files, additions in MIGRATIONS:
        tables.extend(additions)
        migrations.extend(files)
        if version == f"RoadMesh PostgreSQL schema version {number}; private server access":
            return tables, migrations
    raise ValueError("Unsupported RoadMesh snapshot schema")


def tables_for_version(version):
    return schema_for_version(version)[0]
