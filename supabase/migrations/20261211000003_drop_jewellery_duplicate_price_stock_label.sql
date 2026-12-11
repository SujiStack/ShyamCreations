-- =============================================================
-- Remove duplicated jewellery catalogue columns: price, stock_label.
--
-- price    (TEXT '₹25,000') duplicated amount (NUMERIC 25000)
-- stock_label (TEXT '4 Available') duplicated stock (INT 4)
-- The label/price strings are now derived in code from the numeric
-- source of truth (see src/lib/supabaseService.ts mapper and the
-- create-razorpay-order / verify-razorpay-payment Edge Functions):
--   amount     -> single source of truth for price (display ₹ formatted)
--   stock      -> single source of truth for availability (label derived)
-- Backfill amount from the price digits first (they were verified equal
-- on existing rows; the text shown in Admin is the entered price), then
-- drop both duplicate columns. Idempotent — safe to re-run.
-- =============================================================

UPDATE public.jewellery
SET amount = NULLIF(regexp_replace(price, '[^0-9]', '', 'g'), '')::numeric
WHERE price IS NOT NULL
  AND regexp_replace(price, '[^0-9]', '', 'g') <> '';

ALTER TABLE public.jewellery
  DROP COLUMN IF EXISTS price,
  DROP COLUMN IF EXISTS stock_label;
