import { apiRequest } from './client';
import type { SaleInvoice, SaleInvoiceStatus } from '../types';

// Raw SUNAT invoice as embedded in sales and returned by the emit endpoints.
export type RawInvoice = {
  id: number;
  tipo_doc: string;
  serie: string;
  correlativo: number;
  display_number: string;
  status: SaleInvoiceStatus;
  error_message: string | null;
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
