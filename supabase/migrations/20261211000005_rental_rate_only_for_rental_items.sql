-- =============================================================
-- Store rental_price_day only for Rental items.
--
-- Every Sale row currently carries the column DEFAULT '₹1,500/day' even
-- though no rental rate was ever entered for sale products. Clear it on
-- Sale rows and drop the column DEFAULT so future inserts (app or manual)
-- no longer repopulate it. The app additionally only sends a rental rate
-- when type = 'Rental' (see insertSupabaseJewellery / Admin form).
-- Idempotent — safe to re-run.
-- =============================================================

UPDATE public.jewellery
SET rental_price_day = NULL
WHERE type IS DISTINCT FROM 'Rental';

ALTER TABLE public.jewellery
  ALTER COLUMN rental_price_day DROP DEFAULT;
