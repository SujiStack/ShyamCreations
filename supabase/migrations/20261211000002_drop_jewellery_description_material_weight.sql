-- =============================================================
-- Drop unused jewellery catalogue columns: description, material, weight.
--
-- These were only ever entered in the Admin form and displayed nowhere in
-- the storefront. The app no longer selects or writes them (removed from
-- src/lib/supabaseService.ts fetch/insert payloads and the Product type),
-- so dropping the columns is safe. Idempotent — safe to re-run.
-- =============================================================

ALTER TABLE public.jewellery
  DROP COLUMN IF EXISTS description,
  DROP COLUMN IF EXISTS material,
  DROP COLUMN IF EXISTS weight;
