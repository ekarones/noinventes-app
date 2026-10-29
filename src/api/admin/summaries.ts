import { apiRequest } from '../client';
import { mapMeta, type PaginationMeta, type RawPaginationMeta } from '../products';
import type { SunatSummary, SunatPendingDate } from '../../types';

// SUNAT daily summaries (resumen diario) — boleta declaration + voiding. The
// scheduler sends/polls automatically; these endpoints let an admin intervene
// manually (force a send, poll a stuck ticket). Admin-only, plan `business`.

type RawSummary = {
  id: number;
  fecha: string;
  correlativo: number;
  display_number: string;
  status: SunatSummary['status'];
  environment: string;
  invoice_count: number;
  total_amount: number | string;
  error_message: string | null;
  sent_at: string | null;
  accepted_at: string | null;
  is_pollable: boolean;
};

type RawPendingDate = { fecha: string; count: number; total: number | string };

function mapSummary(r: RawSummary): SunatSummary {
  return {
    id: r.id,
    fecha: r.fecha,
    correlativo: r.correlativo,
    displayNumber: r.display_number,
    status: r.status,
    environment: r.environment,
    invoiceCount: r.invoice_count,
    totalAmount: Number(r.total_amount),
    errorMessage: r.error_message ?? null,
    sentAt: r.sent_at ?? null,
    acceptedAt: r.accepted_at ?? null,
    isPollable: r.is_pollable === true,
  };
}

function mapPendingDate(r: RawPendingDate): SunatPendingDate {
  return { fecha: r.fecha, count: r.count, total: Number(r.total) };
}

// GET /admin/summaries — paginated history + a widget of days with boletas still
// pending declaration.
export async function fetchSummaries(
  params: { page?: number; perPage?: number } = {}
): Promise<{ items: SunatSummary[]; meta: PaginationMeta; pendingByDate: SunatPendingDate[] }> {
  const q = new URLSearchParams();
  q.set('per_page', String(params.perPage ?? 20));
  q.set('page', String(params.page ?? 1));
  const res = await apiRequest<{
    data: RawSummary[];
    meta: RawPaginationMeta;
    pending_by_date: RawPendingDate[];
  }>(`/admin/summaries?${q.toString()}`);
  return {
    items: res.data.map(mapSummary),
    meta: mapMeta(res.meta),
    pendingByDate: (res.pending_by_date ?? []).map(mapPendingDate),
  };
}

// POST /admin/summaries — force-send the summary for a date (YYYY-MM-DD). Returns
// the created summary (status pending). Throws ApiError: 404 (nothing pending for
// that date), 422 (bad date), 503 (no APIsPerú token).
export async function sendSummary(fecha: string): Promise<SunatSummary> {
  const res = await apiRequest<{ message: string; summary: RawSummary }>(`/admin/summaries`, {
    method: 'POST',
    body: { fecha },
    timeoutMs: 30000, // SUNAT round-trip via APIsPerú can be slow.
  });
  return mapSummary(res.summary);
}

// POST /admin/summaries/{id}/poll — force a status check of a pending ticket.
// Throws ApiError: 409 (already terminal), 503 (APIsPerú down).
export async function pollSummary(id: number): Promise<SunatSummary> {
  const res = await apiRequest<{ summary: RawSummary }>(`/admin/summaries/${id}/poll`, {
    method: 'POST',
    timeoutMs: 30000,
  });
  return mapSummary(res.summary);
}
