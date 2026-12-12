-- Preserve the existing purchase order lines while accepting base-unit decimals.
BEGIN;
ALTER TABLE roadmesh.purchase_order_items ALTER COLUMN quantity TYPE numeric(18,4);
CREATE UNIQUE INDEX stock_request_key_unique ON roadmesh.stock_movements(workshop_id, (metadata->>'request_key'))
 WHERE metadata->>'request_key' IS NOT NULL;
CREATE UNIQUE INDEX work_order_request_key_unique ON roadmesh.work_orders(workshop_id, (metadata->>'request_key'))
 WHERE metadata->>'request_key' IS NOT NULL;
CREATE UNIQUE INDEX product_request_key_unique ON roadmesh.products(workshop_id, (metadata->>'request_key'))
 WHERE metadata->>'request_key' IS NOT NULL;
COMMENT ON SCHEMA roadmesh IS 'RoadMesh PostgreSQL schema version 9; private server access';
COMMIT;
