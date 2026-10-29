import { apiRequest } from './client';
import type { SaleInvoice, SaleInvoiceStatus } from '../types';

// Raw SUNAT invoice as embedded in sales and returned by the emit/void endpoints.
// The void fields ship on the sale endpoints' embedded invoice; the emit/void
// responses may omit some of them, so mapInvoice defaults every one.
export type RawInvoice = {
  id: number;
  tipo_doc: string;
  serie: string;
  correlativo: number;
  display_number: string;
  status: SaleInvoiceStatus;
  error_message: string | null;
  void_status?: SaleInvoiceStatus | null;
  voided_at?: string | null;
  void_reason?: string | null;
  void_error_message?: string | null;
  can_be_voided?: boolean;
  summarized_at?: string | null;
  summary_voided_at?: string | null;
  void_pending_sunat?: boolean;
};

export function mapInvoice(i: RawInvoice | null | undefined): SaleInvoice | null {
  if (!i) return null;
  return {
    id: i.id,
    tipoDoc: i.tipo_doc,
    serie: i.serie,
    correlativo: i.correlativo,
    displayNumber: i.display_number,
    status: i.status,
    errorMessage: i.error_message ?? null,
    voidStatus: i.void_status ?? null,
    voidedAt: i.voided_at ?? null,
    voidReason: i.void_reason ?? null,
    voidErrorMessage: i.void_error_message ?? null,
    canBeVoided: i.can_be_voided === true,
    summarizedAt: i.summarized_at ?? null,
    summaryVoidedAt: i.summary_voided_at ?? null,
    voidPendingSunat: i.void_pending_sunat === true,
  };
}

// Customer document type (SUNAT Cat. 06). RUC (6) emits a factura; the rest a boleta.
export type InvoiceDocType = '1' | '4' | '6' | '7';

export type EmitInvoicePayload = {
  customerDocType: InvoiceDocType;
  customerDocNumber: string;
  customerName: string;
  customerAddress?: string;
};

// POST {base}/{id}/invoice — emits the SUNAT receipt. Returns the invoice for
// BOTH 201 (accepted) and 200 (registered but failed/rejected) — inspect
// `status`. Throws ApiError on 409 (already emitted), 403 (plan gate — carries
// `upgradeRequired`), 503 (no APIsPerú token) and 422 (validation).
async function emitInvoiceAt(
  basePath: string,
  saleId: number,
  p: EmitInvoicePayload
): Promise<SaleInvoice> {
  const res = await apiRequest<{ invoice: RawInvoice }>(`${basePath}/${saleId}/invoice`, {
    method: 'POST',
    body: {
      customer_doc_type: p.customerDocType,
      customer_doc_number: p.customerDocNumber.trim(),
      customer_name: p.customerName.trim(),
      customer_address: p.customerAddress?.trim() || undefined,
    },
    timeoutMs: 30000, // SUNAT round-trip via APIsPerú can be slow.
  });
  return mapInvoice(res.invoice) as SaleInvoice;
}

// Seller: only their own sale. Admin: any sale of the tenant.
export const emitSaleInvoice = (saleId: number, p: EmitInvoicePayload) =>
  emitInvoiceAt('/sales', saleId, p);
export const emitAdminSaleInvoice = (saleId: number, p: EmitInvoicePayload) =>
  emitInvoiceAt('/admin/sales', saleId, p);

// POST /admin/sales/{id}/invoice/void — comunicación de baja a SUNAT. Admin-only.
// Facturas (tipo_doc "01") confirm synchronously (voidStatus accepted/rejected/
// failed). Boletas ("03") are registered now (voidStatus pending + voidedAt set +
// voidPendingSunat) and reported in the next daily summary. Gate the button on
// `invoice.canBeVoided` (the server already encodes the per-type rules). Throws
// ApiError on 404 (no comprobante), 409 (already voided/summarized/in progress),
// 422 (not voidable or bad reason), 503 (no APIsPerú token).
export async function voidAdminSaleInvoice(
  saleId: number,
  reason: string
): Promise<{ invoice: SaleInvoice; message: string }> {
  const res = await apiRequest<{ message: string; invoice: RawInvoice }>(
    `/admin/sales/${saleId}/invoice/void`,
    {
      method: 'POST',
      body: { reason: reason.trim() },
      timeoutMs: 30000, // SUNAT round-trip via APIsPerú can be slow.
    }
  );
  return { invoice: mapInvoice(res.invoice) as SaleInvoice, message: res.message };
}
