/**
 * Recognizable display code for a jewellery item, e.g. "JEW-482913".
 *
 * The internal product id is a random UUID (the `jewellery.id` primary key) —
 * impossible to recognize or quote. This derives a short 6-digit numeric code
 * deterministically from that id (FNV-1a hash), so the same item always shows
 * the same code across screens and reloads, and staff/customers can refer to
 * "JEW-482913" instead of a 36-character UUID. Display/reference only — all
 * cart, wishlist and DB operations keep using the real id.
 */
export function getJewelleryCode(id: string): string {
  const s = String(id || '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const digits = 100000 + ((hash >>> 0) % 900000);
  return `JEW-${digits}`;
}

/**
 * The code to display for a product: the persisted `product_code` from the
 * database when present, otherwise the derived code (pre-migration rows and
 * local-only/mock items). The DB backfill uses the same derivation, so both
 * agree for existing items.
 */
export function resolveJewelleryCode(product: { id: string; productCode?: string }): string {
  return product.productCode || getJewelleryCode(product.id);
}
