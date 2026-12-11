-- =============================================================
-- Drop the duplicated stock_count column from jewellery.
--
-- The live table carried both stock (INT) and stock_count (INT) with the
-- same meaning; the app only ever reads/writes `stock` (the stock_count
-- fallback alias in the catalogue mapper is removed alongside), and the
-- two had already drifted apart on some rows (e.g. stock=4 vs
-- stock_count=5). `stock` is the single source of truth; stock_count is
-- dropped here. Idempotent — safe to re-run.
-- =============================================================

ALTER TABLE public.jewellery
  DROP COLUMN IF EXISTS stock_count;
