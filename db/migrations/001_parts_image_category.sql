-- Run ONCE on an existing database, as trace_admin. Keeps all current data.
-- Adds: product category, product photo (stored in the database), photo type.
-- Safe to run twice.
ALTER TABLE parts
  ADD COLUMN IF NOT EXISTS category   TEXT NOT NULL DEFAULT 'General',
  ADD COLUMN IF NOT EXISTS image      BYTEA,
  ADD COLUMN IF NOT EXISTS image_type TEXT;

-- Nicer starting categories for the 3 demo parts (only touches parts still on 'General').
UPDATE parts SET category = 'Bearings'     WHERE name = 'Bearing 6204'   AND category = 'General';
UPDATE parts SET category = 'Hydraulics'   WHERE name = 'Hydraulic pump' AND category = 'General';
UPDATE parts SET category = 'Transmission' WHERE name = 'Gearbox GX-20'  AND category = 'General';
