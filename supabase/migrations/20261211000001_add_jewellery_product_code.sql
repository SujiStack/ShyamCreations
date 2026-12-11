-- =============================================================
-- Persist the recognizable jewellery code (e.g. JEW-902689)
--
-- Until now the JEW-###### code shown in the app was computed in the
-- browser from the UUID id (FNV-1a hash, see src/lib/productCode.ts) and
-- stored nowhere, so it could not be found/searched in Supabase.
-- This migration adds a product_code column and backfills it using the
-- SAME algorithm in SQL, so existing codes stay identical
-- (41b211a1-6dbc-4f74-8320-7e0b350c342f -> JEW-902689).
-- A BEFORE INSERT trigger fills the code for any future insert that
-- does not supply one. Idempotent — safe to re-run.
-- =============================================================

ALTER TABLE public.jewellery
  ADD COLUMN IF NOT EXISTS product_code TEXT;

COMMENT ON COLUMN public.jewellery.product_code IS
  'Recognizable display code derived from id (JEW-######). See jewellery_code_for().';

-- Same derivation as getJewelleryCode() in src/lib/productCode.ts:
-- FNV-1a 32-bit over the UUID text, then 100000 + (hash % 900000).
CREATE OR REPLACE FUNCTION public.jewellery_code_for(p_id uuid)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  s text := p_id::text;
  h bigint := 2166136261;
  i int;
  b bigint;
  num bigint;
BEGIN
  FOR i IN 1 .. length(s) LOOP
    b := ascii(substr(s, i, 1));
    h := ((h # b) * 16777619) % 4294967296;
  END LOOP;
  num := 100000 + (h % 900000);
  RETURN 'JEW-' || num;
END;
$$;

-- Backfill existing rows with the codes the app already displays.
UPDATE public.jewellery
SET product_code = public.jewellery_code_for(id)
WHERE product_code IS NULL OR product_code = '';

-- Resolve any (unlikely) duplicate codes by bumping the numeric part,
-- keeping the earliest row's code unchanged.
DO $$
DECLARE
  r RECORD;
  v_code text;
  v_num int;
  seen text[] := '{}';
BEGIN
  FOR r IN
    SELECT id, product_code
    FROM public.jewellery
    WHERE product_code IS NOT NULL
    ORDER BY product_code, created_at NULLS LAST, id
  LOOP
    v_code := r.product_code;
    IF v_code = ANY (seen) THEN
      v_num := substring(v_code FROM 5)::int;
      LOOP
        v_num := 100000 + ((v_num - 100000 + 1) % 900000);
        v_code := 'JEW-' || v_num;
        EXIT WHEN NOT (v_code = ANY (seen));
      END LOOP;
      UPDATE public.jewellery SET product_code = v_code WHERE id = r.id;
    END IF;
    seen := array_append(seen, v_code);
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS jewellery_product_code_idx
  ON public.jewellery (product_code);

-- Auto-fill product_code on insert when the writer does not supply one,
-- bumping past any collision with an existing code.
CREATE OR REPLACE FUNCTION public.jewellery_set_product_code()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_num int;
BEGIN
  IF NEW.product_code IS NULL OR NEW.product_code = '' THEN
    NEW.product_code := public.jewellery_code_for(NEW.id);
  END IF;
  WHILE EXISTS (
    SELECT 1 FROM public.jewellery
    WHERE product_code = NEW.product_code AND id <> NEW.id
  ) LOOP
    v_num := substring(NEW.product_code FROM 5)::int;
    v_num := 100000 + ((v_num - 100000 + 1) % 900000);
    NEW.product_code := 'JEW-' || v_num;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jewellery_set_product_code_trigger ON public.jewellery;
CREATE TRIGGER jewellery_set_product_code_trigger
  BEFORE INSERT ON public.jewellery
  FOR EACH ROW EXECUTE FUNCTION public.jewellery_set_product_code();
