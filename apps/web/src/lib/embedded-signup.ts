/**
 * Registro integrado de WhatsApp (Embedded Signup de Meta), del lado del navegador. Abre la ventana de Meta donde el dueño
 * escanea un QR con su app WhatsApp Business (coexistencia: el numero sigue funcionando en su celular) y devuelve el codigo
 * de autorizacion y los identificadores del numero. El servidor canjea el codigo por la clave: aqui nunca se ve ninguna clave.
 */
export interface SignupConfig {
  appId: string;
  configId: string;
  apiVersion: string;
}

export type SignupOutcome =
  | { ok: true; code: string; phoneNumberId: string; wabaId: string; coexistence: boolean }
  | { ok: false; reason: "cancelled" | "incomplete" | "sdk" }
  | { ok: false; reason: "error"; message: string };

interface FacebookSdk {
  init(o: { appId: string; autoLogAppEvents?: boolean; xfbml?: boolean; version: string }): void;
  login(cb: (r: { authResponse?: { code?: string } | null }) => void, o: Record<string, unknown>): void;
}
declare global {
  interface Window {
    FB?: FacebookSdk;
  }
}

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js";
/** Meta publica los avisos desde un subdominio de facebook.com (www, web...): se acepta solo https y ese dominio. */
function fromMeta(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === "https:" && (u.hostname === "facebook.com" || u.hostname.endsWith(".facebook.com"));
  } catch {
    return false;
  }
}
/** Mensajes de Meta que cierran el registro con un numero conectado. */
const FINISH = new Set(["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"]);

function loadSdk(cfg: SignupConfig): Promise<FacebookSdk | null> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = SDK_URL;
    s.async = true;
    s.defer = true;
    // 'strict-dynamic' acepta el script porque lo crea un script de la pagina; el nonce se copia por si acaso.
    const nonce = (document.querySelector("script[nonce]") as HTMLScriptElement | null)?.nonce;
    if (nonce) s.nonce = nonce;
    s.onload = () => {
      if (!window.FB) return resolve(null);
      window.FB.init({ appId: cfg.appId, autoLogAppEvents: true, xfbml: false, version: cfg.apiVersion });
      resolve(window.FB);
    };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

export async function runEmbeddedSignup(cfg: SignupConfig): Promise<SignupOutcome> {
  const FB = await loadSdk(cfg);
  if (!FB) return { ok: false, reason: "sdk" };

  return new Promise<SignupOutcome>((resolve) => {
    let code: string | null = null;
    let session: { phoneNumberId: string; wabaId: string; coexistence: boolean } | null = null;
    let done = false;
    const finish = (o: SignupOutcome) => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
      resolve(o);
    };
    const check = () => {
      if (code && session) finish({ ok: true, code, ...session });
    };

    function onMessage(e: MessageEvent) {
      if (!fromMeta(e.origin)) return; // solo Meta
      let data: { type?: string; event?: string; data?: { phone_number_id?: string; waba_id?: string; error_message?: string } } | null = null;
      try {
        data = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (!data || data.type !== "WA_EMBEDDED_SIGNUP") return;
      if (data.event && FINISH.has(data.event)) {
        const phoneNumberId = data.data?.phone_number_id;
        const wabaId = data.data?.waba_id;
        if (!phoneNumberId || !wabaId) return finish({ ok: false, reason: "incomplete" });
        session = { phoneNumberId: String(phoneNumberId), wabaId: String(wabaId), coexistence: data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" };
        check();
      } else if (data.event === "CANCEL") {
        finish({ ok: false, reason: "cancelled" });
      } else if (data.event === "ERROR") {
        // Meta explica que fallo (numero no elegible, app sin permisos, etc.).
        finish({ ok: false, reason: "error", message: String(data.data?.error_message ?? "Meta no pudo completar el registro.").slice(0, 300) });
      }
    }
    window.addEventListener("message", onMessage);
    const timer = setTimeout(() => finish({ ok: false, reason: "incomplete" }), 15 * 60_000);

    FB.login(
      (r) => {
        const c = r.authResponse?.code;
        if (!c) return finish({ ok: false, reason: "cancelled" });
        code = c;
        // El aviso con los identificadores puede llegar justo despues del codigo: se le da un momento.
        check();
        setTimeout(() => !session && finish({ ok: false, reason: "incomplete" }), 8_000);
      },
      {
        config_id: cfg.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" },
      },
    );
  });
}
