-- Adds the role usine_technicien (maintenance only). Run once as trace_admin; safe to run twice.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin','usine','usine_technicien','transport','client'));
