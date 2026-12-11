"use client";

import type { CatalogProduct } from "@empleado/db";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, usePolling, type ApiError } from "@/lib/client";
import { canAct, usePanel } from "./panel-context";
import { Alert, Badge, Button, EmptyState, Spinner, cx } from "./ui";

const field = "w-full rounded-lg bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-slate-300 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600";
const cell = "w-full rounded-md bg-white px-2 py-1.5 text-sm text-slate-900 ring-1 ring-slate-300 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600";
const pesos = (cents: number) => (cents / 100).toLocaleString("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: cents % 100 === 0 ? 0 : 2 });
const toPesos = (cents: number | null) => (cents === null ? "" : cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));
const imageUrl = (id: string) => `/api/catalog/image/${id}`;

/** Con pocas piezas se avisa (igual que el asistente). */
const LOW_STOCK = 5;
const MAX_OPTIONS = 3;
const MAX_PHOTOS = 6;
const PHOTO_MAX_SIDE = 1280;
const PHOTO_MAX_CHARS = 700_000; // el servidor rechaza mas que esto
const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

/**
 * Reduce la foto en el navegador y la convierte a JPEG (lo que acepta WhatsApp), con fondo blanco si tenia transparencia.
 * Baja tamano y calidad hasta que quepa.
 */
async function toJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("unreadable"));
      i.src = url;
    });
    const w0 = img.naturalWidth || PHOTO_MAX_SIDE;
    const h0 = img.naturalHeight || PHOTO_MAX_SIDE;
    for (const side of [PHOTO_MAX_SIDE, 1024, 800]) {
      const scale = Math.min(1, side / Math.max(w0, h0));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w0 * scale));
      canvas.height = Math.max(1, Math.round(h0 * scale));
      const g = canvas.getContext("2d");
      if (!g) throw new Error("unreadable");
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const q of [0.86, 0.76, 0.66]) {
        const data = canvas.toDataURL("image/jpeg", q);
        if (data.length <= PHOTO_MAX_CHARS) return data;
      }
    }
    throw new Error("too_large");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// --------------------------------------------------------------------------------------- resumen

function stockSummary(p: CatalogProduct): { tone: "rose" | "amber" | "slate" | "green"; text: string } {
  const live = p.variants.filter((v) => v.active);
  if (live.length === 0) return { tone: "slate", text: "Sin variantes a la venta" };
  if (live.every((v) => v.stock === null)) return { tone: "slate", text: "Sin control de piezas" };
  const counted = live.filter((v) => v.stock !== null);
  const total = counted.reduce((n, v) => n + (v.stock ?? 0), 0);
  const out = counted.filter((v) => v.stock === 0).length;
  if (live.every((v) => v.stock === 0)) return { tone: "rose", text: "Agotado" };
  if (out > 0) return { tone: "amber", text: `${total} piezas · ${out} ${out === 1 ? "variante agotada" : "variantes agotadas"}` };
  if (counted.some((v) => (v.stock ?? 0) <= LOW_STOCK)) return { tone: "amber", text: `${total} piezas · quedan pocas` };
  return { tone: "green", text: `${total} piezas` };
}

function priceRange(p: CatalogProduct): string {
  const prices = p.variants.filter((v) => v.active).map((v) => v.priceCents ?? p.priceCents);
  if (prices.length === 0) return pesos(p.priceCents);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? pesos(min) : `${pesos(min)} – ${pesos(max)}`;
}

function ProductCard({ p, onOpen }: { p: CatalogProduct; onOpen: () => void }) {
  const cover = p.images.find((i) => i.variantId === null) ?? p.images[0];
  const stock = stockSummary(p);
  return (
    <button
      onClick={onOpen}
      className={cx(
        "group flex flex-col overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-1 ring-slate-200 transition hover:shadow-md hover:ring-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600",
        !p.active && "opacity-60",
      )}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto del catalogo servida por la API del panel
          <img src={imageUrl(cover.id)} alt="" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-slate-400">
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="text-xs">Sin foto</span>
          </div>
        )}
        {p.images.length > 1 && <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 px-2 py-0.5 text-[11px] font-medium text-white">{p.images.length} fotos</span>}
        {!p.active && <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-300">Oculto</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <p className="line-clamp-2 text-sm font-semibold text-slate-900">{p.name}</p>
          <p className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{priceRange(p)}</p>
        </div>
        <p className="text-xs text-slate-500">
          {[p.category, p.optionNames.length ? `${p.variants.length} ${p.variants.length === 1 ? "variante" : "variantes"} (${p.optionNames.join(", ").toLowerCase()})` : null].filter(Boolean).join(" · ") || "Sin categoría"}
        </p>
        <div className="mt-auto pt-1">
          <Badge tone={stock.tone}>{stock.text}</Badge>
        </div>
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------------------- editor

interface OptionDraft {
  name: string;
  /** Valores separados por comas: "S, M, L". */
  values: string;
}
interface RowDraft {
  id?: string;
  stock: string;
  price: string;
  sku: string;
  active: boolean;
}

const splitValues = (s: string) => [...new Map(s.split(",").map((v) => v.trim()).filter(Boolean).map((v) => [v.toLowerCase(), v])).values()];
const keyOf = (values: readonly string[]) => values.map((v) => v.toLowerCase()).join("\u0000");

/** Todas las combinaciones de los valores, en el orden de las opciones. */
function combos(options: OptionDraft[]): string[][] {
  const lists = options.filter((o) => o.name.trim()).map((o) => splitValues(o.values));
  if (lists.length === 0) return [[]];
  if (lists.some((l) => l.length === 0)) return [];
  return lists.reduce<string[][]>((acc, list) => acc.flatMap((prefix) => list.map((v) => [...prefix, v])), [[]]);
}

function draftFrom(p?: CatalogProduct) {
  const options: OptionDraft[] = (p?.optionNames ?? []).map((name, i) => ({ name, values: [...new Set(p!.variants.map((v) => v.values[i] ?? ""))].filter(Boolean).join(", ") }));
  const rows = new Map<string, RowDraft>();
  for (const v of p?.variants ?? []) rows.set(keyOf(v.values), { id: v.id, stock: v.stock === null ? "" : String(v.stock), price: toPesos(v.priceCents), sku: v.sku ?? "", active: v.active });
  return { options, rows };
}

/** Se dibuja en <body> para quedar encima de todo el panel (incluida la barra inferior del celular). */
function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button onClick={onClose} className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-100" aria-label="Cerrar">✕</button>
        </div>
        <div className="scroll-thin flex-1 space-y-6 overflow-y-auto overflow-x-hidden px-5 py-5">{children}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>
      </div>
    </div>,
    document.body,
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

const Problem = ({ error }: { error: ApiError | null }) =>
  error ? (
    <Alert>
      <p>{error.message}</p>
      {error.details?.map((d) => <p key={d}>{d}</p>)}
    </Alert>
  ) : null;

function ProductEditor({
  product,
  categories,
  allowed,
  onClose,
  onSaved,
}: {
  product?: CatalogProduct;
  categories: string[];
  allowed: boolean;
  onClose: () => void;
  /** Despues de guardar: recarga el catalogo y, si era nuevo, queda abierto con su id (para subir fotos). */
  onSaved: (id: string) => Promise<void>;
}) {
  const initial = useMemo(() => draftFrom(product), [product]);
  const [name, setName] = useState(product?.name ?? "");
  const [category, setCategory] = useState(product?.category ?? "");
  const [price, setPrice] = useState(product ? toPesos(product.priceCents) : "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [active, setActive] = useState(product?.active ?? true);
  const [options, setOptions] = useState<OptionDraft[]>(initial.options);
  const [rows, setRows] = useState<Map<string, RowDraft>>(initial.rows);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFor, setPhotoFor] = useState("");
  const [saved, setSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const combinations = useMemo(() => combos(options), [options]);
  const hasOptions = options.length > 0;
  const row = (values: string[]): RowDraft => rows.get(keyOf(values)) ?? { stock: "", price: "", sku: "", active: true };
  const setRow = (values: string[], patch: Partial<RowDraft>) =>
    setRows((prev) => {
      const next = new Map(prev);
      next.set(keyOf(values), { ...row(values), ...patch });
      return next;
    });

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    const named = options.filter((o) => o.name.trim());
    const body = {
      ...(product ? { id: product.id } : {}),
      name,
      category,
      price,
      description,
      active,
      optionNames: named.map((o) => o.name.trim()),
      variants: combinations.map((values) => {
        const r = row(values);
        return { id: r.id, values, stock: r.stock, price: r.price, sku: r.sku, active: r.active };
      }),
    };
    const r = await api<{ ok: true; id: string }>("/api/catalog/product", { method: "POST", body });
    setBusy(false);
    if (!r.ok) return setError(r);
    await onSaved(r.id);
    setSaved(true);
  }

  async function remove() {
    if (!product || !window.confirm(`¿Borrar «${product.name}» con sus variantes y fotos? No se puede deshacer.`)) return;
    setBusy(true);
    const r = await api<{ ok: true }>("/api/catalog/product-delete", { method: "POST", body: { id: product.id } });
    setBusy(false);
    if (!r.ok) return setError(r);
    onClose();
  }

  async function upload(files: FileList | null) {
    if (!product || !files || files.length === 0) return;
    setError(null);
    setPhotoBusy(true);
    try {
      for (const file of [...files].slice(0, MAX_PHOTOS - product.images.length)) {
        let image: string;
        try {
          image = await toJpeg(file);
        } catch {
          setError({ ok: false, error: "invalid_image", message: `No se pudo leer «${file.name}». Prueba con una foto JPG o PNG.` });
          continue;
        }
        const r = await api<{ ok: true; id: string }>("/api/catalog/photo", { method: "POST", body: { productId: product.id, image, variantId: photoFor || null } });
        if (!r.ok) {
          setError(r);
          break;
        }
      }
      await onSaved(product.id);
    } finally {
      setPhotoBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function removePhoto(id: string) {
    if (!product) return;
    setPhotoBusy(true);
    const r = await api<{ ok: true }>("/api/catalog/photo-delete", { method: "POST", body: { id } });
    if (!r.ok) setError(r);
    await onSaved(product.id);
    setPhotoBusy(false);
  }

  const variantName = (id: string | null) => (id ? product?.variants.find((v) => v.id === id)?.label ?? "Variante" : null);

  return (
    <Modal
      title={product ? product.name : "Nuevo producto"}
      onClose={onClose}
      footer={
        allowed ? (
          <>
            {product && <Button variant="danger" className="mr-auto" onClick={() => void remove()} disabled={busy}>Borrar</Button>}
            {saved && <span className="text-sm font-medium text-green-700" role="status">Guardado</span>}
            <Button variant="secondary" onClick={onClose}>Cerrar</Button>
            <Button onClick={() => void save()} loading={busy}>{product ? "Guardar cambios" : "Crear producto"}</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>Cerrar</Button>
        )
      }
    >
      <Problem error={error} />
      <fieldset disabled={!allowed} className="space-y-6">
        <Section title="Producto">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">Nombre</span>
              <input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Playera básica de algodón" />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-600">Categoría</span>
              <input className={field} value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} list="catalog-categories" placeholder="Playeras" />
              <datalist id="catalog-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-600">Precio (MXN)</span>
              <input className={field} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="349.90" />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-xs font-medium text-slate-600">Descripción <span className="font-normal text-slate-400">(material, medidas, cuidados: el asistente la usa para contestar)</span></span>
              <textarea className={cx(field, "min-h-20")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-teal-700" checked={active} onChange={(e) => setActive(e.target.checked)} />
            A la venta (si lo desmarcas, el asistente no lo ofrece)
          </label>
        </Section>

        <Section title="Tallas, colores y existencias" hint="Escribe las opciones y sus valores separados por comas. Se arma una fila por combinación con sus piezas. Deja las piezas vacías si no llevas inventario.">
          {options.map((o, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-2">
              <input className={cell} value={o.name} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder={["Talla", "Color", "Material"][i]} maxLength={30} aria-label={`Opción ${i + 1}`} />
              <input className={cell} value={o.values} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, values: e.target.value } : x)))} placeholder={["S, M, L, XL", "Negro, Blanco, Rojo", "Algodón, Poliéster"][i]} aria-label={`Valores de la opción ${i + 1}`} />
              <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setOptions(options.filter((_, j) => j !== i))}>Quitar</Button>
            </div>
          ))}
          {options.length < MAX_OPTIONS && (
            <Button variant="secondary" className="py-1.5 text-xs" onClick={() => setOptions([...options, { name: "", values: "" }])}>
              + {options.length === 0 ? "Agregar tallas, colores u otra opción" : "Otra opción"}
            </Button>
          )}

          {combinations.length === 0 ? (
            <p className="text-xs text-amber-700">Escribe al menos un valor en cada opción.</p>
          ) : !hasOptions ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-600">Piezas disponibles</span>
                <input className={field} value={row([]).stock} onChange={(e) => setRow([], { stock: e.target.value })} inputMode="numeric" placeholder="Sin control de inventario" />
              </label>
              <label className="space-y-1">
                <span className="text-xs font-medium text-slate-600">SKU <span className="font-normal text-slate-400">(opcional)</span></span>
                <input className={field} value={row([]).sku} onChange={(e) => setRow([], { sku: e.target.value })} maxLength={60} />
              </label>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
              <table className="w-full text-sm sm:min-w-[34rem]">
                <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Variante</th>
                    <th className="w-20 px-2 py-2 sm:w-24">Piezas</th>
                    <th className="w-24 px-2 py-2 sm:w-28">Precio</th>
                    <th className="hidden w-32 px-2 py-2 sm:table-cell">SKU</th>
                    <th className="w-12 px-2 py-2 text-center sm:w-16">Venta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {combinations.map((values) => {
                    const r = row(values);
                    const out = r.stock.trim() === "0";
                    return (
                      <tr key={keyOf(values)} className={cx(!r.active && "bg-slate-50 text-slate-400")}>
                        <td className="px-3 py-1.5 font-medium">
                          {values.join(" / ")}
                          {out && r.active && <span className="ml-2 text-xs font-normal text-rose-600">agotada</span>}
                        </td>
                        <td className="px-2 py-1.5"><input className={cell} value={r.stock} onChange={(e) => setRow(values, { stock: e.target.value })} inputMode="numeric" placeholder="—" aria-label={`Piezas de ${values.join(" / ")}`} /></td>
                        <td className="px-2 py-1.5"><input className={cell} value={r.price} onChange={(e) => setRow(values, { price: e.target.value })} inputMode="decimal" placeholder={price || "Igual"} aria-label={`Precio de ${values.join(" / ")}`} /></td>
                        <td className="hidden px-2 py-1.5 sm:table-cell"><input className={cell} value={r.sku} onChange={(e) => setRow(values, { sku: e.target.value })} maxLength={60} aria-label={`SKU de ${values.join(" / ")}`} /></td>
                        <td className="px-2 py-1.5 text-center"><input type="checkbox" className="h-4 w-4 accent-teal-700" checked={r.active} onChange={(e) => setRow(values, { active: e.target.checked })} aria-label={`Vender ${values.join(" / ")}`} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </fieldset>

      <Section title="Fotos" hint="El asistente las manda por WhatsApp cuando el cliente pide ver el producto. Hasta 6 fotos; se reducen solas antes de subirse.">
        {!product ? (
          <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200">Crea el producto y después agrega sus fotos aquí mismo.</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {product.images.map((img) => (
                <figure key={img.id} className="group relative overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
                  {/* eslint-disable-next-line @next/next/no-img-element -- foto del catalogo servida por la API del panel */}
                  <img src={imageUrl(img.id)} alt="" className="aspect-square w-full object-cover" />
                  {variantName(img.variantId) && <figcaption className="absolute inset-x-0 bottom-0 truncate bg-slate-900/65 px-1.5 py-0.5 text-[10px] font-medium text-white">{variantName(img.variantId)}</figcaption>}
                  {allowed && (
                    <button
                      onClick={() => void removePhoto(img.id)}
                      disabled={photoBusy}
                      className="absolute right-1 top-1 rounded-full bg-white/90 px-1.5 text-xs text-rose-700 opacity-100 shadow ring-1 ring-slate-200 transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
                      aria-label="Borrar foto"
                    >
                      ✕
                    </button>
                  )}
                </figure>
              ))}
              {product.images.length === 0 && <p className="col-span-3 text-sm text-slate-500 sm:col-span-6">Todavía no tiene fotos.</p>}
            </div>
            {allowed && product.images.length < MAX_PHOTOS && (
              <div className="flex flex-wrap items-center gap-2">
                {product.variants.some((v) => v.label) && (
                  <select className="rounded-md bg-white px-2 py-1.5 text-sm text-slate-900 ring-1 ring-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600" value={photoFor} onChange={(e) => setPhotoFor(e.target.value)} aria-label="De qué variante es la foto">
                    <option value="">Foto general del producto</option>
                    {product.variants.filter((v) => v.label).map((v) => <option key={v.id} value={v.id}>Solo de {v.label}</option>)}
                  </select>
                )}
                <input ref={fileInput} type="file" accept={PHOTO_ACCEPT} multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
                <Button variant="secondary" className="py-1.5" onClick={() => fileInput.current?.click()} loading={photoBusy}>Subir fotos</Button>
              </div>
            )}
          </div>
        )}
      </Section>
    </Modal>
  );
}

// ----------------------------------------------------------------------------------------- vista

export function CatalogView() {
  const panel = usePanel();
  const res = usePolling<{ ok: true; products: CatalogProduct[] }>(panel.modules.includes("tienda") ? "/api/catalog" : null, 20000);
  const [open, setOpen] = useState<{ id?: string } | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const allowed = canAct(panel.role);
  const products = res.data?.products;

  const categories = useMemo(() => [...new Set((products ?? []).map((p) => p.category).filter((c): c is string => Boolean(c)))].sort((a, b) => a.localeCompare(b, "es")), [products]);
  const shown = useMemo(() => {
    const q = query.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    return (products ?? []).filter((p) => {
      if (category && p.category !== category) return false;
      if (!q) return true;
      return [p.name, p.category ?? "", ...p.variants.map((v) => v.label), ...p.variants.map((v) => v.sku ?? "")].join(" ").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes(q);
    });
  }, [products, query, category]);

  if (!panel.modules.includes("tienda")) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Alert tone="amber">El catálogo es de las tiendas en línea: no está activado para tu negocio.</Alert>
      </div>
    );
  }

  const editing = open?.id ? products?.find((p) => p.id === open.id) : undefined;
  const soldOut = (products ?? []).filter((p) => p.active && stockSummary(p).tone === "rose").length;

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Catálogo</h1>
            <p className="text-sm text-slate-500">
              {products ? `${products.length} ${products.length === 1 ? "producto" : "productos"}${soldOut ? ` · ${soldOut} agotado${soldOut === 1 ? "" : "s"}` : ""}. ` : ""}
              El asistente vende con esto: precios, tallas, colores, piezas y fotos.
            </p>
          </div>
          {allowed && <Button onClick={() => setOpen({})}>+ Producto</Button>}
        </div>

        {products && products.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <input className={cx(field, "max-w-xs")} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar producto, talla o SKU" aria-label="Buscar en el catálogo" />
            {categories.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {[null, ...categories].map((c) => (
                  <button key={c ?? "todas"} onClick={() => setCategory(c)} className={cx("rounded-full px-3 py-1 text-sm font-medium ring-1", category === c ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50")}>
                    {c ?? "Todas"}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {res.loading && !products ? (
          <div className="flex justify-center p-10 text-slate-400"><Spinner /></div>
        ) : res.error && !products ? (
          <Alert>{res.error.message}</Alert>
        ) : !products ? null : products.length === 0 ? (
          <div className="rounded-2xl bg-white py-14 ring-1 ring-slate-200">
            <EmptyState title="Todavía no hay productos" hint="Agrega tu primer producto con sus tallas, colores, piezas y fotos. El asistente solo ofrece lo que esté aquí." />
            {allowed && <div className="mt-4 flex justify-center"><Button onClick={() => setOpen({})}>+ Agregar producto</Button></div>}
          </div>
        ) : shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">Ningún producto coincide con la búsqueda.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {shown.map((p) => <ProductCard key={p.id} p={p} onOpen={() => setOpen({ id: p.id })} />)}
          </div>
        )}
      </div>

      {/* Al abrir uno existente se espera a tenerlo cargado: el editor toma sus valores al montarse. */}
      {open && (!open.id || editing) && (
        <ProductEditor
          key={open.id ?? "nuevo"}
          product={editing}
          categories={categories}
          allowed={allowed}
          onClose={() => {
            setOpen(null);
            void res.reload();
          }}
          onSaved={async (id) => {
            await res.reload();
            setOpen({ id });
          }}
        />
      )}
    </div>
  );
}
