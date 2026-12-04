import { apiRequest } from './client';
import type { AttributeValue, Category, Product, Variation } from '../types';

export type PaginationMeta = {
  currentPage: number;
  lastPage: number;
  perPage: number;
  total: number;
};

// The server's `meta` block, snake_case. Every paginated endpoint returns it and
// used to normalize it inline — the same four lines pasted ten times.
export type RawPaginationMeta = {
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
};

export function mapMeta(m: RawPaginationMeta): PaginationMeta {
  return {
    currentPage: m.current_page,
    lastPage: m.last_page,
    perPage: m.per_page,
    total: m.total,
  };
}

// ---- Raw API shapes (as returned by the server) ----

type RawCategoryRef = { id: number; name: string } | null;

type RawProduct = {
  id: number;
  code: string;
  name: string;
  slug: string | null;
  type: 'simple' | 'variable';
  status: 'public';
  unit_value: string;
  final_price: string;
  // Top of the price range for a variable product ("hasta"); null for simple ones.
  final_price_max: string | null;
  unit_of_measure: string;
  image_url: string | null;
  image_thumb_url: string | null;
  // Detail-only; absent in the listing response.
  images?: {
    id: number;
    url: string;
    thumb_url: string;
    is_featured: boolean;
    sort_order: number;
  }[];
  stock: number;
  variations_count: number;
  category: RawCategoryRef;
  // Detail-only; absent in the listing response (and not yet in the detail one —
  // pending the API adding them to GET /products/{id}).
  description?: string | null;
  short_description?: string | null;
  tags?: { id: number; name: string }[];
};

type RawVariation = {
  id: number;
  code: string;
  unit_value: string;
  final_price: string;
  // Optional: a server build older than the field leaves it out.
  description?: string | null;
  image_url: string | null;
  image_thumb_url: string | null;
  stock: number;
  attribute_values: AttributeValue[];
};

type RawCategory = {
  id: number;
  parent_id: number | null;
  name: string;
  depth: number;
  has_children: boolean;
};

type ProductsResponse = {
  data: RawProduct[];
  meta: { current_page: number; last_page: number; per_page: number; total: number };
};

// ---- Mappers ----

function mapProduct(p: RawProduct): Product {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    slug: p.slug,
    type: p.type,
    status: p.status,
    unitValue: parseFloat(p.unit_value),
    finalPrice: parseFloat(p.final_price),
    finalPriceMax: p.final_price_max != null ? parseFloat(p.final_price_max) : null,
    unitOfMeasure: p.unit_of_measure,
    imageUrl: p.image_url,
    imageThumbUrl: p.image_thumb_url,
    // Empty from the listing; the detail endpoint fills it.
    images: (p.images ?? []).map((i) => ({
      id: i.id,
      url: i.url,
      thumbUrl: i.thumb_url,
      isFeatured: i.is_featured,
      sortOrder: i.sort_order,
    })),
    stock: p.stock,
    variationsCount: p.variations_count,
    category: p.category,
    description: p.description ?? null,
    shortDescription: p.short_description ?? null,
    tags: p.tags ?? [],
  };
}

function mapVariation(v: RawVariation): Variation {
  return {
    id: v.id,
    code: v.code,
    unitValue: parseFloat(v.unit_value),
    finalPrice: parseFloat(v.final_price),
    description: v.description || null,
    imageUrl: v.image_url,
    imageThumbUrl: v.image_thumb_url,
    stock: v.stock,
    attributeValues: v.attribute_values ?? [],
  };
}

// ---- Endpoints ----

// Server-side whitelist. Anything else falls back to the API default (`name`
// for the seller catalog).
export type ProductSortBy = 'id' | 'created_at' | 'name' | 'code' | 'final_price';
export type SortDir = 'asc' | 'desc';

export type FetchProductsParams = {
  search?: string;
  categoryId?: number | null;
  sortBy?: ProductSortBy;
  sortDir?: SortDir;
  page?: number;
  perPage?: number;
  // Admin-only: scope stock to a branch. The server ignores it for sellers (their
  // branch is fixed) and 422s if it isn't a branch of this tenant. An admin who
  // omits it sees stock 0, so the POS passes the selected sales branch.
  branchId?: number | null;
};

export async function fetchProducts(
  params: FetchProductsParams = {}
): Promise<{ items: Product[]; meta: PaginationMeta }> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.categoryId) query.set('category_id', String(params.categoryId));
  if (params.sortBy) query.set('sort_by', params.sortBy);
  if (params.sortDir) query.set('sort_dir', params.sortDir);
  if (params.branchId) query.set('branch_id', String(params.branchId));
  query.set('per_page', String(params.perPage ?? 30));
  query.set('page', String(params.page ?? 1));

  const res = await apiRequest<ProductsResponse>(`/products?${query.toString()}`);
  return {
    items: res.data.map(mapProduct),
    meta: mapMeta(res.meta),
  };
}

// GET /products/{id} — full product detail (branch-contextualized). Used to open
// a product's detail from places that only have its id (e.g. the dashboard "top
// products"). For variable products the server returns final_price = "desde"
// (min of its variations). Throws ApiError 404 if it no longer exists / isn't
// visible to the seller.
export async function fetchProduct(id: number, branchId?: number | null): Promise<Product> {
  const q = branchId ? `?branch_id=${branchId}` : '';
  const res = await apiRequest<{ product: RawProduct }>(`/products/${id}${q}`);
  return mapProduct(res.product);
}

export async function fetchVariations(
  productId: number,
  branchId?: number | null
): Promise<Variation[]> {
  const q = branchId ? `?branch_id=${branchId}` : '';
  const res = await apiRequest<{ data: RawVariation[] }>(`/products/${productId}/variations${q}`);
  return res.data.map(mapVariation);
}

// GET /lookup — resolves a scanned QR code to a simple product or a variation
// (+ its parent). Throws ApiError: 422 if the code is a variable parent, 404 if
// not found.
export type LookupResult =
  | { type: 'product'; product: Product; variation: null }
  | { type: 'variation'; product: Product; variation: Variation };

export async function lookupByCode(code: string, branchId?: number | null): Promise<LookupResult> {
  const branchQ = branchId ? `&branch_id=${branchId}` : '';
  const res = await apiRequest<{
    type: 'product' | 'variation';
    product: RawProduct;
    variation: RawVariation | null;
  }>(`/lookup?code=${encodeURIComponent(code)}${branchQ}`);

  const product = mapProduct(res.product);
  if (res.type === 'variation' && res.variation) {
    return { type: 'variation', product, variation: mapVariation(res.variation) };
  }
  return { type: 'product', product, variation: null };
}

// GET /categories — the tree already flattened depth-first, siblings sorted with
// Spanish collation. Order and `depth` are the server's; the app renders as-is.
export async function fetchCategories(): Promise<Category[]> {
  const res = await apiRequest<{ data: RawCategory[] }>(`/categories`);
  return res.data.map((c) => ({
    id: c.id,
    parentId: c.parent_id,
    name: c.name,
    depth: c.depth,
    hasChildren: c.has_children,
  }));
}
