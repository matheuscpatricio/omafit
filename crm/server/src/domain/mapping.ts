import { normalizeDomain } from "./normalize.js";
import type { CrmMappingBatch, CrmMappingItem, MappingItemStatus } from "../types.js";

export interface RawMappingItemInput {
  rawInput?: string | null;
  storeName?: string | null;
  name?: string | null;
  domain?: string | null;
  websiteUrl?: string | null;
  url?: string | null;
  website?: string | null;
  instagramHandle?: string | null;
  instagram?: string | null;
  notes?: string | null;
}

export interface ParsedMappingItem {
  rawInput: string;
  storeName: string | null;
  domain: string | null;
  websiteUrl: string | null;
  instagramHandle: string | null;
  notes: string | null;
}

export interface MappingBatchCounts {
  total: number;
  queued: number;
  processing: number;
  inProgress: number;
  mapped: number;
  duplicateProtected: number;
  duplicate_protected: number;
  optedOut: number;
  opted_out: number;
  error: number;
  failed: number;
}

export interface MappingBatchDto {
  id: string;
  name: string;
  ownerUserId: string;
  owner_user_id: string;
  ownerName: string | null;
  owner_name: string | null;
  createdByUserId: string;
  created_by_user_id: string;
  region: string | null;
  notes: string | null;
  autoQueueOutreach: boolean;
  auto_queue_outreach: boolean;
  counts: MappingBatchCounts;
  total_items: number;
  queued_count: number;
  processing_count: number;
  mapped_count: number;
  duplicate_protected_count: number;
  opted_out_count: number;
  failed_count: number;
  progressPct: number;
  createdAt: string;
  created_at: string;
  updatedAt: string;
  updated_at: string;
}

export interface MappingItemDto {
  id: string;
  batchId: string;
  batch_id: string;
  ownerUserId: string;
  owner_user_id: string;
  rawInput: string;
  raw_input: string;
  storeName: string | null;
  store_name: string | null;
  name: string | null;
  domain: string | null;
  websiteUrl: string | null;
  url: string | null;
  instagramHandle: string | null;
  instagram_handle: string | null;
  notes: string | null;
  status: MappingItemStatus;
  accountId: string | null;
  account_id: string | null;
  dealId: string | null;
  deal_id: string | null;
  outreachId: string | null;
  outreach_id: string | null;
  claimedBy: string | null;
  claimed_by: string | null;
  claimedAt: string | null;
  claimed_at: string | null;
  completedAt: string | null;
  completed_at: string | null;
  resultSummary: string | null;
  result_summary: string | null;
  errorMessage: string | null;
  error_message: string | null;
  createdAt: string;
  created_at: string;
  updatedAt: string;
  updated_at: string;
}

const CSV_HEADER_TOKENS = new Set([
  "nome", "name", "loja", "store", "marca", "brand",
  "url", "site", "website", "dominio", "domínio", "domain",
  "instagram", "insta", "handle", "obs", "notas", "notes",
]);

function normalizeInstagram(input: string | null | undefined): string | null {
  if (!input) return null;
  let v = input.trim();
  if (!v) return null;
  const igUrl = v.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-zA-Z0-9._]+)/i);
  if (igUrl?.[1]) v = igUrl[1];
  v = v.replace(/^@+/, "").replace(/\/.*$/, "").trim();
  if (!v || !/^[a-zA-Z0-9._]{1,30}$/.test(v)) return null;
  return `@${v.toLowerCase()}`;
}

function splitCsvLine(line: string): string[] {
  const delimiter = line.includes("\t") ? "\t" : line.includes(";") ? ";" : ",";
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current.trim());
  return out;
}

function isHeaderLine(cols: string[]): boolean {
  if (cols.length < 2) return false;
  const nonEmpty = cols.map((c) => c.trim().toLowerCase()).filter(Boolean);
  if (nonEmpty.length < 2) return false;
  return nonEmpty.every((c) => CSV_HEADER_TOKENS.has(c));
}

function looksLikeInstagram(token: string): boolean {
  const t = token.trim();
  return t.startsWith("@") || /^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i.test(t);
}

function extractDomainFromToken(token: string): string | null {
  const t = token.trim();
  if (!t || looksLikeInstagram(t) || /\s/.test(t)) return null;
  return normalizeDomain(t);
}

function toWebsiteUrl(rawUrl: string | null | undefined, domain: string | null): string | null {
  if (rawUrl && /^https?:\/\//i.test(rawUrl.trim())) return rawUrl.trim();
  return domain ? `https://${domain}` : null;
}

/**
 * Parses a single text/CSV line into a structured mapping item.
 * Accepts:
 * - "https://loja.com.br" or "loja.com.br"
 * - "Loja Exemplo, https://loja.com.br, @lojaexemplo"
 * - "loja.com.br; Loja Exemplo; @lojaexemplo; observação"
 */
export function parseMappingLine(line: string): ParsedMappingItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const cols = splitCsvLine(trimmed);
  if (isHeaderLine(cols)) return null;

  let domain: string | null = null;
  let rawWebsite: string | null = null;
  let instagramHandle: string | null = null;
  let storeName: string | null = null;
  const extraNotes: string[] = [];

  if (cols.length === 1) {
    const single = cols[0]!;
    // Handle whitespace-separated tokens like "Loja X https://lojax.com.br @lojax"
    const parts = single.split(/\s+/).filter(Boolean);
    const nameParts: string[] = [];
    for (const part of parts) {
      if (!instagramHandle && looksLikeInstagram(part)) {
        instagramHandle = normalizeInstagram(part);
        continue;
      }
      if (!domain) {
        const d = extractDomainFromToken(part);
        if (d) {
          domain = d;
          rawWebsite = part;
          continue;
        }
      }
      nameParts.push(part);
    }
    if (nameParts.length > 0) storeName = nameParts.join(" ");
  } else {
    for (const col of cols) {
      const c = col.trim();
      if (!c) continue;
      if (!instagramHandle && looksLikeInstagram(c)) {
        instagramHandle = normalizeInstagram(c);
        continue;
      }
      if (!domain) {
        const d = extractDomainFromToken(c);
        if (d) {
          domain = d;
          rawWebsite = c;
          continue;
        }
      }
      if (!storeName) {
        storeName = c;
      } else {
        extraNotes.push(c);
      }
    }
  }

  return {
    rawInput: trimmed,
    storeName: storeName?.trim() || null,
    domain,
    websiteUrl: toWebsiteUrl(rawWebsite, domain),
    instagramHandle,
    notes: extraNotes.length > 0 ? extraNotes.join(" | ") : null,
  };
}

export function normalizeMappingInputs(input: {
  text?: string | null;
  items?: RawMappingItemInput[] | null;
}): ParsedMappingItem[] {
  const parsed: ParsedMappingItem[] = [];

  if (Array.isArray(input.items)) {
    for (const item of input.items) {
      if (!item || typeof item !== "object") continue;
      const rawUrl = item.websiteUrl ?? item.url ?? item.website ?? item.domain ?? null;
      const domain = normalizeDomain(item.domain ?? item.websiteUrl ?? item.url ?? item.website ?? null);
      const instagramHandle = normalizeInstagram(item.instagramHandle ?? item.instagram ?? null);
      const storeName = (item.storeName ?? item.name)?.trim() || null;
      const notes = item.notes?.trim() || null;
      const rawInput = (item.rawInput ?? rawUrl ?? storeName ?? instagramHandle ?? "").trim();
      if (!rawInput) continue;

      if (!domain && item.rawInput && !item.domain && !item.url && !item.website && !item.websiteUrl) {
        const fromLine = parseMappingLine(item.rawInput);
        if (fromLine) {
          parsed.push({
            rawInput: fromLine.rawInput,
            storeName: storeName ?? fromLine.storeName,
            domain: fromLine.domain,
            websiteUrl: fromLine.websiteUrl,
            instagramHandle: instagramHandle ?? fromLine.instagramHandle,
            notes: notes ?? fromLine.notes,
          });
          continue;
        }
      }

      parsed.push({
        rawInput,
        storeName,
        domain,
        websiteUrl: toWebsiteUrl(rawUrl, domain),
        instagramHandle,
        notes,
      });
    }
  }

  if (typeof input.text === "string" && input.text.trim()) {
    for (const line of input.text.split(/\r?\n/)) {
      const p = parseMappingLine(line);
      if (p) parsed.push(p);
    }
  }

  // Deduplicate identical domains within the same submission (keep first occurrence).
  const seenDomains = new Set<string>();
  const deduped: ParsedMappingItem[] = [];
  for (const row of parsed) {
    if (row.domain) {
      if (seenDomains.has(row.domain)) continue;
      seenDomains.add(row.domain);
    }
    deduped.push(row);
  }
  return deduped;
}

export function computeMappingBatchCounts(items: Pick<CrmMappingItem, "status">[]): MappingBatchCounts {
  const counts: MappingBatchCounts = {
    total: items.length,
    queued: 0,
    processing: 0,
    inProgress: 0,
    mapped: 0,
    duplicateProtected: 0,
    duplicate_protected: 0,
    optedOut: 0,
    opted_out: 0,
    error: 0,
    failed: 0,
  };
  for (const item of items) {
    switch (item.status) {
      case "queued": counts.queued++; break;
      case "processing": counts.processing++; counts.inProgress++; break;
      case "mapped": counts.mapped++; break;
      case "duplicate_protected": counts.duplicateProtected++; counts.duplicate_protected++; break;
      case "opted_out": counts.optedOut++; counts.opted_out++; break;
      case "error": counts.error++; counts.failed++; break;
    }
  }
  return counts;
}

export function computeProgressPct(counts: MappingBatchCounts): number {
  if (counts.total === 0) return 100;
  const terminal = counts.mapped + counts.duplicateProtected + counts.optedOut + counts.error;
  return Math.round((terminal / counts.total) * 100);
}

export function toMappingBatchDto(
  batch: CrmMappingBatch,
  items: Pick<CrmMappingItem, "status">[],
  ownerName: string | null = null,
): MappingBatchDto {
  const counts = computeMappingBatchCounts(items);
  return {
    id: batch.id,
    name: batch.name,
    ownerUserId: batch.owner_user_id,
    owner_user_id: batch.owner_user_id,
    ownerName,
    owner_name: ownerName,
    createdByUserId: batch.created_by_user_id,
    created_by_user_id: batch.created_by_user_id,
    region: batch.region,
    notes: batch.notes,
    autoQueueOutreach: batch.auto_queue_outreach,
    auto_queue_outreach: batch.auto_queue_outreach,
    counts,
    total_items: counts.total,
    queued_count: counts.queued,
    processing_count: counts.processing,
    mapped_count: counts.mapped,
    duplicate_protected_count: counts.duplicateProtected,
    opted_out_count: counts.optedOut,
    failed_count: counts.error,
    progressPct: computeProgressPct(counts),
    createdAt: batch.created_at,
    created_at: batch.created_at,
    updatedAt: batch.updated_at,
    updated_at: batch.updated_at,
  };
}

export function toMappingItemDto(item: CrmMappingItem): MappingItemDto {
  return {
    id: item.id,
    batchId: item.batch_id,
    batch_id: item.batch_id,
    ownerUserId: item.owner_user_id,
    owner_user_id: item.owner_user_id,
    rawInput: item.raw_input,
    raw_input: item.raw_input,
    storeName: item.store_name,
    store_name: item.store_name,
    name: item.store_name,
    domain: item.domain,
    websiteUrl: item.website_url,
    url: item.website_url,
    instagramHandle: item.instagram_handle,
    instagram_handle: item.instagram_handle,
    notes: item.notes,
    status: item.status,
    accountId: item.account_id,
    account_id: item.account_id,
    dealId: item.deal_id,
    deal_id: item.deal_id,
    outreachId: item.outreach_id,
    outreach_id: item.outreach_id,
    claimedBy: item.claimed_by,
    claimed_by: item.claimed_by,
    claimedAt: item.claimed_at,
    claimed_at: item.claimed_at,
    completedAt: item.completed_at,
    completed_at: item.completed_at,
    resultSummary: item.result_summary,
    result_summary: item.result_summary,
    errorMessage: item.error_message,
    error_message: item.error_message,
    createdAt: item.created_at,
    created_at: item.created_at,
    updatedAt: item.updated_at,
    updated_at: item.updated_at,
  };
}
