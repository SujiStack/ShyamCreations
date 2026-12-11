-- =============================================================
-- Drop the legacy `images` JSONB column from jewellery.
--
-- `images` held base64 duplicates of the single `image` field
-- (~20 MB across the catalogue), and every catalogue fetch selected it,
-- making product loads/saves take seconds. The app reads only `image`
-- (mapper prefers it; new inserts never wrote `images`), and every row
-- already has its photo in `image` (verified). Any row relying solely
-- on images[0] is copied over first. Idempotent — safe to re-run.
-- =============================================================

UPDATE public.jewellery
SET image = images->>0
WHERE (image IS NULL OR image = '')
  AND images IS NOT NULL
  AND jsonb_typeof(images) = 'array'
  AND jsonb_array_length(images) > 0
  AND (images->>0) IS NOT NULL;

ALTER TABLE public.jewellery
  DROP COLUMN IF EXISTS images;
