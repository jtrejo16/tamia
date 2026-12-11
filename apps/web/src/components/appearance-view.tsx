"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { api } from "@/lib/client";
import { usePanel } from "./panel-context";
import { BusinessMark } from "./panel-shell";
import { Alert, Button, cx } from "./ui";

const MAX_SIDE = 512;
const MAX_CHARS = 300_000; // el servidor rechaza mas que esto
const ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";

/** Carga la imagen y la reduce en el navegador (maximo 512 px por lado), conservando la transparencia. */
async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("unreadable"));
      i.src = url;
    });
    const w0 = img.naturalWidth || MAX_SIDE;
    const h0 = img.naturalHeight || MAX_SIDE;
    for (const side of [MAX_SIDE, 384, 256]) {
      const scale = Math.min(1, side / Math.max(w0, h0));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w0 * scale));
      canvas.height = Math.max(1, Math.round(h0 * scale));
      const g = canvas.getContext("2d");
      if (!g) throw new Error("unreadable");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const q of [0.92, 0.8]) {
        const data = canvas.toDataURL("image/webp", q);
        if (data.length <= MAX_CHARS) return data;
      }
    }
    throw new Error("too_large");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function AppearanceTab({ editable }: { editable: boolean }) {
  const panel = usePanel();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "green" | "rose"; text: string } | null>(null);

  const shown = draft ?? panel.logo;

  async function pick(file: File | undefined) {
    if (!file) return;
    setNotice(null);
    if (!ACCEPT.split(",").includes(file.type)) {
      setNotice({ tone: "rose", text: "Ese archivo no es una imagen PNG, JPG, WebP o SVG." });
      return;
    }
    try {
      setDraft(await shrink(file));
    } catch (e) {
      setNotice({ tone: "rose", text: e instanceof Error && e.message === "too_large" ? "La imagen es demasiado pesada. Prueba con una más sencilla." : "No se pudo leer la imagen." });
    }
  }

  async function save(logo: string | null) {
    setBusy(true);
    setNotice(null);
    const res = await api("/api/appearance", { method: "POST", body: { logo } });
    setBusy(false);
    if (!res.ok) {
      setNotice({ tone: "rose", text: res.message });
      return;
    }
    setDraft(null);
    setNotice({ tone: "green", text: logo ? "Logo guardado ✓" : "Logo quitado" });
    router.refresh(); // la barra lateral lo toma del servidor
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (editable) void pick(e.dataTransfer.files[0]);
  }

  return (
    <section className="space-y-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div>
        <h2 className="font-semibold text-slate-900">Logo de tu negocio</h2>
        <p className="mt-0.5 text-sm text-slate-500">Aparece arriba de la barra lateral, para que todo tu equipo reconozca el panel al instante.</p>
      </div>

      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (editable) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cx(
            "flex min-h-56 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed p-6 text-center transition-colors duration-150",
            dragging ? "border-teal-500 bg-teal-50" : "border-slate-300 bg-slate-50/60",
          )}
        >
          {shown ? (
            <span className="flex h-28 w-28 items-center justify-center rounded-2xl bg-white p-3 shadow-[0_4px_14px_rgb(15_47_82/0.12)] ring-1 ring-slate-200">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={shown} alt="Vista previa del logo" className="h-full w-full object-contain" />
            </span>
          ) : (
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-teal-600 shadow-sm ring-1 ring-slate-200" aria-hidden>
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
              </svg>
            </span>
          )}
          {editable ? (
            <>
              <p className="text-sm text-slate-600">
                {shown ? "Arrastra otra imagen para cambiarlo, o " : "Arrastra tu logo aquí, o "}
                <button type="button" onClick={() => input.current?.click()} className="font-semibold text-teal-700 underline underline-offset-2 hover:text-teal-800">
                  elige un archivo
                </button>
              </p>
              <p className="text-xs text-slate-500">PNG, JPG, WebP o SVG. Se ajusta solo; funciona mejor con fondo transparente.</p>
            </>
          ) : (
            <p className="text-sm text-slate-500">{shown ? "Solo el dueño puede cambiar el logo." : "Tu negocio aún no tiene logo. Solo el dueño puede subirlo."}</p>
          )}
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">Así se verá</p>
          <div className="panel-rail overflow-hidden rounded-2xl p-3 text-white shadow-[0_6px_20px_rgb(7_17_31/0.25)]">
            <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-2.5 ring-1 ring-inset ring-white/10">
              <BusinessMark name={panel.tenantName} logo={shown} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{panel.tenantName}</p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-white/70">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
                  Asistente activo
                </p>
              </div>
            </div>
            <div className="mt-3 space-y-1.5 px-1 pb-1" aria-hidden>
              <div className="h-2 w-2/3 rounded-full bg-white/15" />
              <div className="h-2 w-1/2 rounded-full bg-white/10" />
              <div className="h-2 w-3/5 rounded-full bg-white/10" />
            </div>
          </div>
          <p className="text-xs text-slate-500">Sin logo se muestran las iniciales de tu negocio.</p>
        </div>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      {editable && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => draft && void save(draft)} disabled={!draft || busy}>
            {busy && draft ? "Guardando…" : "Guardar logo"}
          </Button>
          {draft && (
            <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
              Descartar
            </Button>
          )}
          {!draft && panel.logo && (
            <Button variant="secondary" onClick={() => void save(null)} disabled={busy}>
              Quitar logo
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
