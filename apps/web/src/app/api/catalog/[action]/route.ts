import { addProductImage, deleteProduct, deleteProductImage, saveProduct, setProductActive, setVariantStock } from "@empleado/inbox";
import { authed, failure, readJson, respond, str } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 *  POST /api/catalog/product          { id?, name, description?, category?, price, active?, optionNames?, variants? }
 *  POST /api/catalog/product-delete   { id }
 *  POST /api/catalog/product-active   { id, active }
 *  POST /api/catalog/stock            { id (variante), stock }
 *  POST /api/catalog/photo            { productId, image (data URL JPEG/PNG), variantId? }
 *  POST /api/catalog/photo-delete     { id }
 * Ver el catalogo lo puede cualquier rol; cambiarlo, el dueño y la recepcion (lo valida la logica del dominio).
 */
export const POST = authed<{ action: string }>(async (req, ctx, { action }) => {
  const b = await readJson(req);
  const db = getDb();
  const id = str(b.id);
  if (id && !UUID.test(id)) return failure("bad_request");

  switch (action) {
    case "product":
      return respond(await saveProduct(db, ctx, { ...(id ? { id } : {}), name: b.name, description: b.description, category: b.category, price: b.price, active: b.active, optionNames: b.optionNames, variants: b.variants }));
    case "product-delete":
      return id ? respond(await deleteProduct(db, ctx, id)) : failure("bad_request");
    case "product-active":
      return id ? respond(await setProductActive(db, ctx, id, b.active === true)) : failure("bad_request");
    case "stock":
      return id ? respond(await setVariantStock(db, ctx, id, b.stock)) : failure("bad_request");
    case "photo": {
      const productId = str(b.productId);
      const variantId = str(b.variantId);
      if (!productId || !UUID.test(productId) || (variantId && !UUID.test(variantId))) return failure("bad_request");
      return respond(await addProductImage(db, ctx, { productId, image: b.image, variantId: variantId || null }));
    }
    case "photo-delete":
      return id ? respond(await deleteProductImage(db, ctx, id)) : failure("bad_request");
    default:
      return failure("not_found");
  }
});
