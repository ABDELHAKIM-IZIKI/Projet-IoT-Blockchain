-- Delivery address and phone on orders. Run once as trace_admin; safe to run twice.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS phone            TEXT NOT NULL DEFAULT '';
