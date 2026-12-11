/**
 * De coordenadas a direccion (geocodificacion inversa), para armar la direccion de entrega con la ubicacion que manda el
 * cliente por WhatsApp. Con GOOGLE_MAPS_API_KEY usa Google (mejor con colonias y numeros en Mexico); sin clave usa
 * OpenStreetMap (Nominatim), que es gratuito pero pide un trafico bajo (un aviso por segundo) y que se identifique la app.
 * Nunca lanza: si falla, devuelve null y el asistente pide la direccion a mano.
 */

export interface GeoAddress {
  street?: string;
  extNumber?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  /** La direccion completa tal como la da el servicio. */
  formatted?: string;
}

export type Geocoder = (latitude: number, longitude: number) => Promise<GeoAddress | null>;

export interface GeocoderOptions {
  googleApiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Identificacion para Nominatim (su politica de uso la exige). */
  userAgent?: string;
}

type Obj = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Lee la respuesta de Google Geocoding (reverse). Exportada para probarla sin red. */
export function parseGoogle(json: unknown): GeoAddress | null {
  const results = (json as { results?: Array<{ address_components?: Array<{ long_name?: string; types?: string[] }>; formatted_address?: string }> })?.results;
  const best = results?.find((r) => r.address_components?.some((c) => c.types?.includes("route"))) ?? results?.[0];
  if (!best) return null;
  const get = (...types: string[]) => best.address_components?.find((c) => types.some((t) => c.types?.includes(t)))?.long_name;
  return {
    street: get("route"),
    extNumber: get("street_number"),
    neighborhood: get("sublocality_level_1", "sublocality", "neighborhood"),
    city: get("locality", "administrative_area_level_2"),
    state: get("administrative_area_level_1"),
    postalCode: get("postal_code"),
    formatted: best.formatted_address,
  };
}

/** Lee la respuesta de Nominatim (reverse, formato jsonv2). Exportada para probarla sin red. */
export function parseNominatim(json: unknown): GeoAddress | null {
  const a = (json as { address?: Obj })?.address;
  if (!a) return null;
  return {
    street: str(a.road) ?? str(a.pedestrian) ?? str(a.street),
    extNumber: str(a.house_number),
    neighborhood: str(a.neighbourhood) ?? str(a.suburb) ?? str(a.quarter) ?? str(a.residential),
    city: str(a.city) ?? str(a.town) ?? str(a.village) ?? str(a.municipality) ?? str(a.county),
    state: str(a.state),
    postalCode: str(a.postcode),
    formatted: str((json as Obj).display_name),
  };
}

export function createGeocoder(options: GeocoderOptions = {}): Geocoder {
  const doFetch = options.fetch ?? fetch;
  const timeout = options.timeoutMs ?? 6000;
  return async (latitude, longitude) => {
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    try {
      if (options.googleApiKey) {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&language=es&key=${encodeURIComponent(options.googleApiKey)}`;
        const res = await doFetch(url, { signal: AbortSignal.timeout(timeout) });
        if (!res.ok) return null;
        return parseGoogle(await res.json());
      }
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=es&lat=${latitude}&lon=${longitude}`;
      const res = await doFetch(url, {
        headers: { "User-Agent": options.userAgent ?? "Jovia/1.0 (+https://www.jovia.mx)" },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) return null;
      return parseNominatim(await res.json());
    } catch {
      return null;
    }
  };
}
