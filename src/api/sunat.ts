import { apiRequest } from './client';

// RENIEC/SUNAT autofill for the invoice form, proxied by the backend to APIsPerú
// (the token lives server-side). Shared seller + admin, gated by the facturacion
// feature. See §"Autofill del formulario — lookup DNI/RUC" in the API docs.

export type SunatDocKind = 'dni' | 'ruc';

// Normalized shape — identical for DNI and RUC. Fields match the emit body 1:1,
// so the form copies them straight across. DNI address is always null.
export type SunatLookupResult = {
  customerName: string;
  customerAddress: string | null;
};

type RawSunatLookup = {
  customer_name: string;
  customer_address: string | null;
};

// GET /sunat/lookup/{dni|ruc}/{numero}. `numero` must be 8 digits (DNI) or 11
// (RUC) — the server 422s otherwise. Throws ApiError: 404 (not found — the form
// treats it as "type it by hand", not a blocker), 429 (rate limit), 503 (APIsPerú
// down/unconfigured). An abort via `signal` rethrows the original AbortError.
export async function lookupSunatDoc(
  kind: SunatDocKind,
  numero: string,
  signal?: AbortSignal
): Promise<SunatLookupResult> {
  const res = await apiRequest<RawSunatLookup>(`/sunat/lookup/${kind}/${numero}`, { signal });
  return {
    customerName: res.customer_name ?? '',
    customerAddress: res.customer_address ?? null,
  };
}
