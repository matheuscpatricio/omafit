import type {
  CreateMappingBatchItemPayload,
  MappingBatch,
  MappingBatchCounts,
  MappingBatchItem,
  MappingItemStatus,
} from "../types/crm";

export type NormalizedMappingStatus =
  | "queued"
  | "processing"
  | "mapped"
  | "duplicate_protected"
  | "opted_out"
  | "failed";

export interface ParsedMappingResult {
  items: CreateMappingBatchItemPayload[];
  skippedDuplicates: number;
  skippedHeader: boolean;
}

const HEADER_TOKENS = new Set([
  "nome",
  "name",
  "loja",
  "store",
  "marca",
  "brand",
  "url",
  "site",
  "website",
  "dominio",
  "domínio",
  "domain",
  "instagram",
  "ig",
  "insta",
]);

function splitDelimitedLine(line: string): string[] {
  let delimiter = ",";
  if (line.includes("\t")) {
    delimiter = "\t";
  } else if (line.includes(";") && !line.includes(",")) {
    delimiter = ";";
  }

  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells.filter((c) => c.length > 0);
}

export function normalizeInstagramHandle(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  const igUrlMatch = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9._]+)/i,
  );
  if (igUrlMatch?.[1]) {
    return `@${igUrlMatch[1].replace(/\/+$/, "")}`;
  }

  if (trimmed.startsWith("@") && trimmed.length > 1) {
    return trimmed.replace(/\s+/g, "");
  }

  return undefined;
}

export function extractNormalizedDomain(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("@")) return undefined;

  // Reject pure Instagram profile URLs as store domain
  if (/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i.test(trimmed)) {
    return undefined;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || !host.includes(".") || /\s/.test(host)) {
      return undefined;
    }
    return host;
  } catch {
    return undefined;
  }
}

function isLikelyHeaderRow(cells: string[]): boolean {
  if (cells.length === 0) return false;
  const normalized = cells.map((c) =>
    c
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, ""),
  );
  const matches = normalized.filter((token) => HEADER_TOKENS.has(token)).length;
  return matches >= Math.min(2, cells.length) && cells.every((c) => !extractNormalizedDomain(c));
}

export function parseMappingInput(rawText: string): ParsedMappingResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const items: CreateMappingBatchItemPayload[] = [];
  const seenKeys = new Set<string>();
  let skippedDuplicates = 0;
  let skippedHeader = false;

  lines.forEach((line, index) => {
    const cells = splitDelimitedLine(line);
    if (cells.length === 0) return;

    if (index === 0 && isLikelyHeaderRow(cells)) {
      skippedHeader = true;
      return;
    }

    let name: string | undefined;
    let url: string | undefined;
    let domain: string | undefined;
    let instagram: string | undefined;

    for (const cell of cells) {
      const ig = normalizeInstagramHandle(cell);
      if (ig && !instagram) {
        instagram = ig;
        continue;
      }

      const dom = extractNormalizedDomain(cell);
      if (dom && !domain) {
        domain = dom;
        url = /^https?:\/\//i.test(cell) ? cell : `https://${dom}`;
        continue;
      }

      if (!name) {
        name = cell;
      }
    }

    if (!domain && !name && !instagram) {
      return;
    }

    const dedupeKey = (
      domain ??
      instagram?.toLowerCase() ??
      name?.toLowerCase() ??
      line.toLowerCase()
    ).trim();

    if (seenKeys.has(dedupeKey)) {
      skippedDuplicates += 1;
      return;
    }
    seenKeys.add(dedupeKey);

    items.push({
      rawInput: line,
      ...(name ? { name } : {}),
      ...(url ? { url } : {}),
      ...(domain ? { domain } : {}),
      ...(instagram ? { instagram } : {}),
    });
  });

  return { items, skippedDuplicates, skippedHeader };
}

export function normalizeMappingStatus(
  status?: MappingItemStatus | string | null,
): NormalizedMappingStatus {
  const s = (status ?? "").toLowerCase();
  if (s === "mapped" || s === "completed" || s === "done") return "mapped";
  if (
    s === "processing" ||
    s === "mapping" ||
    s === "claimed" ||
    s === "in_progress"
  ) {
    return "processing";
  }
  if (
    s === "duplicate_protected" ||
    s === "protected" ||
    s === "duplicate" ||
    s === "wallet_protected"
  ) {
    return "duplicate_protected";
  }
  if (s === "opted_out" || s === "opt_out") return "opted_out";
  if (s === "failed" || s === "error") return "failed";
  return "queued";
}

export function computeBatchCounts(
  batch: MappingBatch,
  itemsOverride?: MappingBatchItem[],
): MappingBatchCounts {
  const items = itemsOverride ?? batch.items;
  if (items && items.length > 0) {
    const counts: MappingBatchCounts = {
      total: items.length,
      queued: 0,
      processing: 0,
      mapped: 0,
      duplicate_protected: 0,
      opted_out: 0,
      failed: 0,
    };
    for (const item of items) {
      counts[normalizeMappingStatus(item.status)] += 1;
    }
    return counts;
  }

  const c = batch.counts;
  const queued = c?.queued ?? batch.queued_count ?? 0;
  const processing = c?.processing ?? batch.processing_count ?? 0;
  const mapped = c?.mapped ?? batch.mapped_count ?? 0;
  const duplicate_protected =
    c?.duplicate_protected ?? batch.duplicate_protected_count ?? 0;
  const opted_out = c?.opted_out ?? batch.opted_out_count ?? 0;
  const failed = c?.failed ?? batch.failed_count ?? 0;
  const summed =
    queued + processing + mapped + duplicate_protected + opted_out + failed;
  const total = c?.total ?? batch.total_items ?? summed;

  return {
    total,
    queued,
    processing,
    mapped,
    duplicate_protected,
    opted_out,
    failed,
  };
}
