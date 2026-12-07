// Supabase Edge Function — one-time migration of base64 `image` / `images`
// payloads in the public.jewellery catalogue table into Supabase Storage.
//
// What it does, per product (one row at a time to stay well under the
// statement timeout):
//   0. Accepts ONLY an authorized admin request (service_role JWT).
//   1. Ensures the public Storage bucket `jewellery-images` exists.
//   2. Lists catalogue product ids (light query, no base64 columns).
//   3. For each product:
//      - fetches that single product row,
//      - picks ONE base64 image field (image, else images[0]),
//      - skips rows that already hold a Storage URL (rerun-safe / resumable),
//      - backs the payload up persistently (jewellery_image_backups),
//      - uploads the image to Storage,
//      - updates the DB row ONLY after the upload succeeded.
//
// IMPORTANT / SAFETY
// - Run ONCE. Rows without base64 data (already Storage URLs) are skipped, so reruns are safe.
// - Admin-only: requires a service_role JWT; never public while holding the service key.
// - Backup is persisted before the replacement; the DB row is updated only after a successful upload.
// - One product per iteration keeps every statement tiny (no multi-row base64 reads).

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BUCKET_NAME = "jewellery-images";

function base64ToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] || dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function detectImageFormat(dataUrl: string): { mime: string; ext: string } {
  const m = /^data:([^;]+);base64,/.exec(dataUrl);
  const mime = m ? m[1] : "image/png";
  const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
  return { mime, ext };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Admin-only: the caller's JWT must carry the service_role claim.
  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  let callerRole: string | undefined;
  if (token) {
    try {
      const payloadPart = token.split(".")[1];
      if (payloadPart) {
        const base64 = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
        callerRole = JSON.parse(atob(base64)).role;
      }
    } catch {
      callerRole = undefined;
    }
  }
  if (callerRole !== "service_role") {
    return new Response(JSON.stringify({ error: "Admin only" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return new Response(JSON.stringify({ error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 0. Ensure the public Storage bucket exists (public read for catalogue).
  const { data: buckets, error: bucketErr } = await supabaseAdmin.storage.listBuckets();
  let bucketReady = buckets?.some((b) => b.name === BUCKET_NAME) ?? false;
  if (!bucketReady) {
    const { error: createErr } = await supabaseAdmin.storage.createBucket(BUCKET_NAME, { public: true });
    bucketReady = !createErr;
  }

  // 1. List product ids only (light query — no base64 columns involved).
  const { data: products, error: fetchErr } = await supabaseAdmin
    .from("jewellery")
    .select("id, name")
    .order("created_at", { ascending: false });

  if (fetchErr) {
    return new Response(JSON.stringify({ error: fetchErr.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const migrated: string[] = [];
  const failed: Array<Record<string, unknown>> = [];
  const skipped: string[] = [];

  const storage = supabaseAdmin.storage.from(BUCKET_NAME);

  // 2. Process one product at a time.
  for (const p of products ?? []) {
    const productId = (p as { id: string }).id;

    // Fetch this single product row (id + image fields). One row at a time keeps
    // every statement small — the previous all-rows base64 select timed out.
    const { data: row, error: rowErr } = await supabaseAdmin
      .from("jewellery")
      .select("id, name, image, images")
      .eq("id", productId)
      .maybeSingle();

    if (rowErr) {
      failed.push({ id: productId, name: p.name, error: rowErr.message });
      continue;
    }
    if (!row) continue;

    const images = row.images as unknown;
    const imagesArr = Array.isArray(images) ? (images as string[]) : [];
    const base64 =
      typeof row.image === "string" && row.image.trim().startsWith("data:")
        ? row.image
        : typeof imagesArr[0] === "string" && imagesArr[0].trim().startsWith("data:")
          ? imagesArr[0]
          : null;

    if (!base64) {
      // Skip rows that already contain Storage URLs — rerun-safe / resumable.
      skipped.push(String(row.id));
      continue;
    }

    // 3. Persistent backup before replacing.
    const { error: backupErr } = await supabaseAdmin
      .from("jewellery_image_backups")
      .upsert(
        { product_id: row.id, name: row.name, image: row.image, images: row.images },
        { onConflict: "product_id" },
      );
    if (backupErr) {
      failed.push({ id: row.id, name: row.name, error: "backup failed: " + backupErr.message });
      continue;
    }

    // 4. Upload the base64 image to Storage.
    const bytes = base64ToBytes(base64);
    const { mime, ext } = detectImageFormat(base64);
    const path = `${row.id}.${ext}`;
    const { data: upload, error: uploadErr } = await storage.upload(path, bytes, {
      contentType: mime,
    });
    if (uploadErr || !upload?.path) {
      failed.push({ id: row.id, name: row.name, error: uploadErr?.message ?? "upload failed" });
      continue;
    }

    // 5. Update the DB row ONLY after the upload succeeded.
    const { data: pub } = await storage.getPublicUrl(path);
    const publicUrl = pub?.publicUrl;
    if (!publicUrl) {
      failed.push({ id: row.id, name: row.name, error: "public url missing" });
      continue;
    }

    const { error: updateErr } = await supabaseAdmin
      .from("jewellery")
      .update({ image: publicUrl })
      .eq("id", row.id);
    if (updateErr) {
      failed.push({ id: row.id, name: row.name, error: updateErr.message });
      continue;
    }

    migrated.push(String(row.id));
  }

  const body = JSON.stringify({
    bucket: BUCKET_NAME,
    migrated,
    failed,
    skipped,
  });

  return new Response(body, {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
