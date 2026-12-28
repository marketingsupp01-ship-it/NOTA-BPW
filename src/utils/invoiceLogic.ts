import type {
  AllowedUnit,
  AttentionLine,
  BasicBesiRule,
  BasicFormula,
  CatalogProduct,
  InvoiceData,
  InvoiceItem,
  PriceTierCode,
} from '../types/invoice';

const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const ALLOWED_UNITS: readonly AllowedUnit[] = ['KG', 'BTG', 'LBR', 'BOX', 'PCS'] as const;
export const COMMON_DATABASE_UNITS: readonly string[] = [
  'KG',
  'KILO',
  'BTG',
  'LBR',
  'BOX',
  'DUS',
  'PCS',
  'ROLL',
  'ZAK',
  'SAK',
  'PAK',
  'IKAT',
  'SET',
  'LITER',
  'METER',
] as const;
export const PRICE_TIER_CODES: readonly PriceTierCode[] = ['AUTO', '', '5', '10', '20', '40', 'TB'] as const;

export const DEFAULT_CREATOR_COLOR = '#1d24ff';
export const CREATOR_COLOR_PRESETS = [
  { label: 'Biru', hex: '#1d24ff' },
  { label: 'Merah', hex: '#dc2626' },
  { label: 'Hijau', hex: '#16a34a' },
  { label: 'Kuning', hex: '#eab308' },
  { label: 'Oranye', hex: '#ea580c' },
  { label: 'Ungu', hex: '#7c3aed' },
  { label: 'Pink', hex: '#db2777' },
  { label: 'Teal', hex: '#0d9488' },
] as const;

export function normalizeProductName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Normalizes unit strings into one of the 5 strictly allowed units:
 * KG, BTG, LBR, BOX, PCS. Returns '' if unrecognized.
 */
export function normalizeAllowedUnit(raw: unknown): AllowedUnit | '' {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toUpperCase().replace(/\.+$/g, '');
  if (!cleaned) return '';

  if (cleaned === 'KG' || cleaned === 'KILO' || cleaned === 'KILOGRAM') return 'KG';
  if (cleaned === 'BTG' || cleaned === 'BATANG') return 'BTG';
  if (cleaned === 'LBR' || cleaned === 'LEMBAR') return 'LBR';
  if (cleaned === 'BOX' || cleaned === 'KOTAK' || cleaned === 'DUS') return 'BOX';
  if (cleaned === 'PCS' || cleaned === 'PC' || cleaned === 'PIECE' || cleaned === 'PIECES') return 'PCS';

  return '';
}

/**
 * Normalizes unit strings from database spreadsheets / inputs while preserving exact unit names
 * such as KILO, DUS, KG, BTG, LBR, BOX, PCS, ZAK, ROLL, etc.
 * Rejects empty or purely numeric/currency cells so prices are never misread as units.
 */
export function normalizeDatabaseUnit(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/\s+/g, ' ').replace(/\.+$/g, '').toUpperCase();
  if (!cleaned) return '';
  if (!/[A-Z]/.test(cleaned)) return '';
  if (/^RP[\d.,\s]+$/.test(cleaned)) return '';
  return cleaned.slice(0, 40);
}

/**
 * Normalizes user input for Kode Harga into 'AUTO', '', '5', '10', '20', '40', or 'TB'.
 */
export function normalizePriceCode(raw: string): PriceTierCode {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned || cleaned === 'NORMAL' || cleaned === 'KATALOG') return '';
  if (cleaned === 'AUTO' || cleaned === 'OTOMATIS') return 'AUTO';
  if (cleaned === 'TB') return 'TB';
  if (cleaned === '5' || cleaned === '5JT' || cleaned === '5JUTA') return '5';
  if (cleaned === '10' || cleaned === '10JT' || cleaned === '10JUTA') return '10';
  if (cleaned === '20' || cleaned === '20JT' || cleaned === '20JUTA') return '20';
  if (cleaned === '40' || cleaned === '40JT' || cleaned === '40JUTA') return '40';
  return '';
}

/**
 * Determines the automatic discount tier based on the normal (catalog) subtotal:
 * >= 40.000.000 -> '40'
 * >= 20.000.000 -> '20'
 * >= 10.000.000 -> '10'
 * >=  5.000.000 -> '5'
 * <   5.000.000 -> '' (normal)
 */
export function resolveAutoTierFromTotal(normalTotal: number): '' | '5' | '10' | '20' | '40' {
  if (!Number.isFinite(normalTotal) || normalTotal < 5_000_000) return '';
  if (normalTotal >= 40_000_000) return '40';
  if (normalTotal >= 20_000_000) return '20';
  if (normalTotal >= 10_000_000) return '10';
  return '5';
}

export function formatIndonesianDate(date: Date): string {
  const day = date.getDate();
  const month = INDONESIAN_MONTHS[date.getMonth()] ?? 'Januari';
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatTodayPlaceDate(place = 'Jember', now: Date = new Date()): string {
  const trimmedPlace = place.trim();
  const todayText = formatIndonesianDate(now);
  return trimmedPlace ? `${trimmedPlace}, ${todayText}` : todayText;
}

export function syncDateTextToToday(existingDateText: string, now: Date = new Date()): string {
  const commaIdx = existingDateText.indexOf(',');
  const placePrefix = commaIdx > 0 ? existingDateText.slice(0, commaIdx).trim() : 'Jember';
  return formatTodayPlaceDate(placePrefix, now);
}

export function createEmptyItem(idSuffix?: string): InvoiceItem {
  const suffix = idSuffix ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id: `item-${suffix}`,
    name: '',
    unit: '',
    qty: '',
    price: '',
  };
}

export function isInvoiceItemEmpty(
  item: Pick<InvoiceItem, 'name' | 'unit' | 'qty' | 'price' | 'manualPrice'>,
): boolean {
  return (
    !item.name.trim() &&
    !item.unit &&
    !item.qty.trim() &&
    !item.price.trim() &&
    !(item.manualPrice ?? '').trim()
  );
}

export function commitItemToList(
  items: InvoiceItem[],
  draft: Omit<InvoiceItem, 'id'>,
  editingItemId: string | null = null,
): InvoiceItem[] {
  const { manualPrice, ...restDraft } = draft;
  const cleanManual = manualPrice?.trim() ?? '';
  const cleanDraft: Omit<InvoiceItem, 'id'> = {
    ...restDraft,
    ...(cleanManual ? { manualPrice: cleanManual } : {}),
  };

  if (editingItemId) {
    return items.map((item) => {
      if (item.id !== editingItemId) return item;
      const { manualPrice: _prevManual, ...restItem } = item;
      return { ...restItem, ...cleanDraft };
    });
  }
  const newItem: InvoiceItem = {
    ...createEmptyItem(),
    ...cleanDraft,
  };
  if (items.length === 1 && isInvoiceItemEmpty(items[0])) {
    return [newItem];
  }
  return [...items, newItem];
}

export function removeItemFromList(items: InvoiceItem[], id: string): InvoiceItem[] {
  const remaining = items.filter((item) => item.id !== id);
  return remaining.length > 0 ? remaining : [createEmptyItem('1')];
}

export function toggleItemDeliveredInList(items: InvoiceItem[], id: string): InvoiceItem[] {
  return items.map((item) => {
    if (item.id !== id) return item;
    if (item.delivered) {
      const { delivered: _removed, ...rest } = item;
      return rest;
    }
    return { ...item, delivered: true };
  });
}

export function setAllItemsDeliveredInList(
  items: InvoiceItem[],
  delivered: boolean,
): InvoiceItem[] {
  return items.map((item) => {
    if (isInvoiceItemEmpty(item)) return item;
    if (delivered) {
      return { ...item, delivered: true };
    }
    if (!item.delivered) return item;
    const { delivered: _removed, ...rest } = item;
    return rest;
  });
}

export function createDefaultAttentionLines(): AttentionLine[] {
  return [
    {
      id: 'att-1',
      prefix: 'Mohon cek kesesuaian surat jalan dan barang datang',
      boldPart: '',
      suffix: '',
    },
    {
      id: 'att-2',
      prefix: 'Jika sudah sesuai, ',
      boldPart: 'mohon tanda tangan Surat Jalan dan kembalikan ke supir',
      suffix: '',
    },
    {
      id: 'att-3',
      prefix: 'Barang yang sudah diterima tidak dapat ditukar atau dikembalikan',
      boldPart: '',
      suffix: '',
    },
  ];
}

export function createDefaultInvoice(
  now: Date = new Date(),
  creatorColor: string = DEFAULT_CREATOR_COLOR,
  basicPrice = '',
): InvoiceData {
  return {
    id: `default-proforma-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
    documentTitle: 'PROFORMA INVOICE',
    invoiceNumber: '',
    dateText: formatTodayPlaceDate('Jember', now),
    district: '',
    creatorColor: creatorColor.trim() || DEFAULT_CREATOR_COLOR,
    recipientHeading: 'Kepada Yth.',
    recipientDetails: '',
    priceCode: 'AUTO',
    isPpnMode: false,
    ppnPriceCode: 'AUTO',
    ...(basicPrice.trim() ? { basicPrice: basicPrice.trim() } : {}),
    items: [createEmptyItem('1')],
    subtotalLabel: 'HARGA NORMAL',
    totalLabel: 'TOTAL',
    attentionTitle: 'PERHATIAN :',
    attentionLines: createDefaultAttentionLines(),
    signatureGreeting: 'Hormat Kami,',
    signatureName: '',
    displayOptions: {
      showRowDividers: false,
      showInvoiceNumber: false,
    },
  };
}

export function createSampleCatalog(): CatalogProduct[] {
  return [
    {
      id: 'sample-cat-1',
      name: 'Besi Beton Polos 10mm x 12m',
      unit: 'BTG',
      defaultPrice: '78000',
      tierPrices: { '5': '76000', '10': '74500', '20': '73000', '40': '71000' },
    },
    {
      id: 'sample-cat-2',
      name: 'Triplek Meranti 9mm (122 x 244)',
      unit: 'LBR',
      defaultPrice: '145000',
      tierPrices: { '5': '142000', '10': '139000', '20': '136000', '40': '132000' },
    },
    {
      id: 'sample-cat-3',
      name: 'Kawat Bendrat Roll',
      unit: 'KG',
      defaultPrice: '26000',
      tierPrices: { '5': '25000', '10': '24500', '20': '23500', '40': '22500' },
    },
    {
      id: 'sample-cat-4',
      name: 'Sekrup Gypsum 6x1 Inch',
      unit: 'BOX',
      defaultPrice: '52000',
      tierPrices: { '5': '50000', '10': '48500', '20': '47000', '40': '45000' },
    },
    {
      id: 'sample-cat-5',
      name: 'Engsel Pintu Stainless 4 Inch',
      unit: 'PCS',
      defaultPrice: '38000',
      tierPrices: { '5': '36500', '10': '35500', '20': '34000', '40': '32500' },
    },
    {
      id: 'sample-cat-6',
      name: 'Besi Beton Ulir 10mm x 12m',
      unit: 'BTG',
      defaultPrice: '84000',
      tierPrices: { '5': '82000', '10': '80500', '20': '79000', '40': '77000' },
    },
    {
      id: 'sample-cat-7',
      name: 'Besi Beton Polos 12mm x 12m',
      unit: 'BTG',
      defaultPrice: '112000',
      tierPrices: { '5': '109000', '10': '107000', '20': '105000', '40': '102000' },
    },
  ];
}

export function createSampleInvoice(now: Date = new Date()): InvoiceData {
  const sampleCatalog = createSampleCatalog();
  return {
    id: 'sample-proforma',
    documentTitle: 'PROFORMA INVOICE',
    invoiceNumber: 'PI/2026/11/0042',
    dateText: formatTodayPlaceDate('Jember', now),
    district: 'SUMBERSARI',
    creatorColor: DEFAULT_CREATOR_COLOR,
    recipientHeading: 'Kepada Yth.',
    recipientDetails: 'TB. SUMBER MAKMUR',
    priceCode: 'AUTO',
    items: [
      {
        id: 'sample-1',
        name: sampleCatalog[0].name,
        unit: sampleCatalog[0].unit,
        qty: '50',
        price: sampleCatalog[0].defaultPrice ?? '',
        tierPrices: sampleCatalog[0].tierPrices,
      },
      {
        id: 'sample-2',
        name: sampleCatalog[1].name,
        unit: sampleCatalog[1].unit,
        qty: '20',
        price: sampleCatalog[1].defaultPrice ?? '',
        tierPrices: sampleCatalog[1].tierPrices,
      },
      {
        id: 'sample-3',
        name: sampleCatalog[2].name,
        unit: sampleCatalog[2].unit,
        qty: '25',
        price: sampleCatalog[2].defaultPrice ?? '',
        tierPrices: sampleCatalog[2].tierPrices,
      },
      {
        id: 'sample-4',
        name: sampleCatalog[3].name,
        unit: sampleCatalog[3].unit,
        qty: '10',
        price: sampleCatalog[3].defaultPrice ?? '',
        tierPrices: sampleCatalog[3].tierPrices,
      },
      {
        id: 'sample-5',
        name: sampleCatalog[4].name,
        unit: sampleCatalog[4].unit,
        qty: '12',
        price: sampleCatalog[4].defaultPrice ?? '',
        tierPrices: sampleCatalog[4].tierPrices,
      },
    ],
    subtotalLabel: 'HARGA NORMAL',
    totalLabel: 'TOTAL',
    attentionTitle: 'PERHATIAN :',
    attentionLines: createDefaultAttentionLines(),
    signatureGreeting: 'Hormat Kami,',
    signatureName: '( Bagian Administrasi )',
    displayOptions: {
      showRowDividers: false,
      showInvoiceNumber: false,
    },
  };
}

export function parseNumericInput(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  const trimmed = raw.trim();
  if (!trimmed) return 0;

  const cleaned = trimmed
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .replace(/[.,]-+$/g, '');

  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const normalized = cleaned.replace(/,/g, '');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  if (/^\d+,\d+$/.test(cleaned)) {
    const parsed = Number(cleaned.replace(',', '.'));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  const digitsOnly = cleaned.replace(/[^0-9.]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function formatRupiahNumber(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return '-';
  }
  const rounded = Math.round(amount);
  return rounded.toLocaleString('id-ID');
}

export function formatBasicPriceNumber(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return '-';
  }
  return amount.toLocaleString('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function formatQtyDisplay(rawQty: string): string {
  const trimmed = rawQty.trim();
  if (!trimmed) return '';
  const num = parseNumericInput(trimmed);
  if (num === 0) return '';
  return Number.isInteger(num)
    ? num.toLocaleString('id-ID')
    : num.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export interface ResolvedItemPricing {
  normalUnitPrice: number;
  tierUnitPrice: number;
  sheetDisplayUnitPrice: number;
  sheetDisplayLineTotal: number;
  normalLineTotal: number;
  tierLineTotal: number;
  hasAnyPrice: boolean;
}

export function findCatalogMatch(
  itemName: string,
  catalog: CatalogProduct[],
): CatalogProduct | undefined {
  const norm = normalizeProductName(itemName);
  if (!norm) return undefined;
  return catalog.find((p) => normalizeProductName(p.name) === norm);
}

export function resolveItemUnit(
  item: Pick<InvoiceItem, 'name' | 'unit'>,
  catalog: CatalogProduct[] = [],
): string {
  const explicit = normalizeDatabaseUnit(item.unit);
  if (explicit) return explicit;
  const match = findCatalogMatch(item.name, catalog);
  return match?.unit ? normalizeDatabaseUnit(match.unit) : '';
}

function normalizeForTokenSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getSearchTokens(query: string): string[] {
  const normalized = normalizeForTokenSearch(query);
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}

function splitAlphaNumericQueryTokens(tokens: string[]): string[] {
  const result: string[] = [];
  for (const token of tokens) {
    const parts = token.match(/[a-z]+|\d+/g);
    if (parts && parts.length > 0) {
      result.push(...parts);
    } else {
      result.push(token);
    }
  }
  return result;
}

function scoreCatalogProduct(
  product: CatalogProduct,
  tokens: string[],
  rawNormQuery: string,
  includeUnit: boolean,
): number {
  const normName = normalizeForTokenSearch(product.name);
  const normUnit = normalizeForTokenSearch(product.unit);
  const haystack = includeUnit ? `${normName} ${normUnit}` : normName;

  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return -1;
    }
  }

  let score = 0;
  if (normName === rawNormQuery) score += 1000;
  else if (normName.startsWith(rawNormQuery)) score += 500;
  else if (normName.includes(rawNormQuery)) score += 250;

  let allTokensInName = true;
  let lastMatchedIdx = -1;
  let inOrder = true;

  for (const token of tokens) {
    const idx = normName.indexOf(token);
    if (idx === -1) {
      allTokensInName = false;
      continue;
    }
    if (idx < lastMatchedIdx) {
      inOrder = false;
    }
    lastMatchedIdx = idx;

    const escaped = escapeRegExp(token);
    if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(normName)) {
      score += 60;
    } else if (/^\d+$/.test(token) && new RegExp(`(?:^|\\s)${escaped}(?=\\D|$)`).test(normName)) {
      // Prioritize "10" or "10mm" over "100" when searching numeric sizes like "besi 10"
      score += 48;
    } else if (new RegExp(`(?:^|\\s)${escaped}`).test(normName)) {
      score += 35;
    } else {
      score += 15;
    }
  }

  if (allTokensInName) score += 120;
  if (inOrder && tokens.length > 1) score += 30;
  return score;
}

export function searchCatalogProducts(
  catalog: CatalogProduct[],
  query: string,
  options: { includeUnit?: boolean; limit?: number } = {},
): CatalogProduct[] {
  const { includeUnit = true, limit } = options;
  const rawNormQuery = normalizeForTokenSearch(query);
  if (!rawNormQuery) {
    return typeof limit === 'number' ? catalog.slice(0, limit) : catalog;
  }

  const runSearch = (tokens: string[]) => {
    const scored: Array<{ product: CatalogProduct; score: number; index: number }> = [];
    catalog.forEach((product, index) => {
      const score = scoreCatalogProduct(product, tokens, rawNormQuery, includeUnit);
      if (score >= 0) {
        scored.push({ product, score, index });
      }
    });
    scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.index - b.index));
    const items = scored.map((entry) => entry.product);
    return typeof limit === 'number' ? items.slice(0, limit) : items;
  };

  const primaryTokens = getSearchTokens(query);
  const primaryMatches = runSearch(primaryTokens);
  if (primaryMatches.length > 0) {
    return primaryMatches;
  }

  // Fallback for joined inputs like "besi10" -> ["besi", "10"]
  const splitTokens = splitAlphaNumericQueryTokens(primaryTokens);
  if (splitTokens.length > primaryTokens.length) {
    return runSearch(splitTokens);
  }

  return [];
}

export function isProductNamePpn(name: string): boolean {
  return /\bppn\b/i.test(name);
}

export function isCatalogProductPpnEligible(product: CatalogProduct): boolean {
  return Boolean(
    product.isPpn ||
      isProductNamePpn(product.name) ||
      product.ppnDefaultPrice ||
      product.ppnTierPrices,
  );
}

export function isCatalogProductNonPpnEligible(product: CatalogProduct): boolean {
  return !product.isPpn && !isProductNamePpn(product.name);
}

export function getCatalogProductsForMode(
  catalog: CatalogProduct[],
  isPpnMode: boolean,
): CatalogProduct[] {
  if (!isPpnMode) {
    return catalog.filter(isCatalogProductNonPpnEligible);
  }
  return catalog
    .filter(isCatalogProductPpnEligible)
    .map((product) => {
      if (product.ppnDefaultPrice || product.ppnTierPrices) {
        return {
          ...product,
          defaultPrice: product.ppnDefaultPrice ?? product.defaultPrice,
          tierPrices: product.ppnTierPrices ?? product.tierPrices,
        };
      }
      return product;
    });
}

export const DEFAULT_BASIC_BESI_RULES: readonly BasicBesiRule[] = [
  { id: 'besi-polos-6', name: 'BESI BETON POLOS 6MM X 12M SNI', rumusTambahan: 600, berat: 2.4 },
  { id: 'besi-polos-8', name: 'BESI BETON POLOS 8MM X 12M SNI', rumusTambahan: 100, berat: 4.27 },
  { id: 'besi-polos-10', name: 'BESI BETON POLOS 10MM X 12M SNI', rumusTambahan: 0, berat: 6.81 },
  { id: 'besi-polos-12', name: 'BESI BETON POLOS 12MM X 12M SNI', rumusTambahan: 0, berat: 9.95 },
  { id: 'besi-polos-14', name: 'BESI BETON POLOS 14MM X 12M SNI', rumusTambahan: 0, berat: 13.68 },
  { id: 'besi-polos-16', name: 'BESI BETON POLOS 16MM X 12M SNI', rumusTambahan: 0, berat: 18 },
  { id: 'besi-ulir-10', name: 'BESI BETON ULIR 10MM X 12M SNI', rumusTambahan: 0, berat: 6.81 },
  { id: 'besi-ulir-13', name: 'BESI BETON ULIR 13MM X 12M SNI', rumusTambahan: 0, berat: 11.75 },
  { id: 'besi-ulir-16', name: 'BESI BETON ULIR 16MM X 12M SNI', rumusTambahan: 0, berat: 18 },
  { id: 'besi-ulir-19', name: 'BESI BETON ULIR 19MM X 12M SNI', rumusTambahan: 0, berat: 25.6 },
  { id: 'besi-ulir-10-ts420', name: 'BESI BETON ULIR 10MM X 12M SNI TS420', rumusTambahan: 0, berat: 7.4 },
  { id: 'besi-ulir-13-ts420', name: 'BESI BETON ULIR 13MM X 12M SNI TS420', rumusTambahan: 0, berat: 12.5 },
  { id: 'besi-ulir-16-ts420', name: 'BESI BETON ULIR 16MM X 12M SNI TS420', rumusTambahan: 50, berat: 18.9 },
  { id: 'besi-ulir-19-ts420', name: 'BESI BETON ULIR 19MM X 12M SNI TS420', rumusTambahan: 50, berat: 26.7 },
] as const;

export function createDefaultBasicBesiRules(): BasicBesiRule[] {
  return DEFAULT_BASIC_BESI_RULES.map((rule) => ({ ...rule }));
}

export function extractBesiBetonSignature(rawName: string): string | null {
  const upper = rawName.toUpperCase().replace(/\s+/g, ' ').trim();
  if (!upper.includes('BESI')) return null;
  if (/\b(?:HOLLOW|SIKU|STRIP|PLAT|NAKO|WIREMESH|CNP|UNP|WF|H-?BEAM|PIPA|BENDRAT)\b/.test(upper)) {
    return null;
  }
  const typeMatch = upper.match(/\b(POLOS|ULIR)\b/);
  if (!typeMatch) return null;
  const variant = typeMatch[1];

  const sizeMatch =
    upper.match(/\b(\d{1,2})\s*MM\b/) ??
    upper.match(/\b(?:POLOS|ULIR)\s+(\d{1,2})\b/);
  if (!sizeMatch) return null;
  const diameter = sizeMatch[1];
  const isTs420 = /\bTS\s*-?\s*420\b/.test(upper);

  return `${variant}-${diameter}-${isTs420 ? 'TS420' : 'STD'}`;
}

export function findBasicBesiRule(
  itemName: string,
  catalogMatch?: CatalogProduct,
  basicRules?: readonly BasicBesiRule[],
): BasicFormula | undefined {
  const normName = normalizeProductName(itemName);
  const rulesToUse = basicRules ?? DEFAULT_BASIC_BESI_RULES;

  if (basicRules === undefined && catalogMatch?.basicFormula && catalogMatch.basicFormula.weight > 0) {
    return catalogMatch.basicFormula;
  }

  if (normName) {
    const exactRule = rulesToUse.find(
      (r) => normalizeProductName(r.name) === normName && r.berat > 0,
    );
    if (exactRule) {
      return { extra: exactRule.rumusTambahan, weight: exactRule.berat };
    }

    const targetSig = extractBesiBetonSignature(itemName);
    if (targetSig) {
      const sigRule = rulesToUse.find(
        (r) => r.berat > 0 && extractBesiBetonSignature(r.name) === targetSig,
      );
      if (sigRule) {
        return { extra: sigRule.rumusTambahan, weight: sigRule.berat };
      }
    }
  }

  if (catalogMatch?.basicFormula && catalogMatch.basicFormula.weight > 0) {
    return catalogMatch.basicFormula;
  }

  return undefined;
}

export function calculateBasicBesiPrice(
  basicPrice: number,
  rumusTambahan: number,
  berat: number,
): number {
  if (!Number.isFinite(berat) || berat <= 0) return 0;
  const safeBasic = Number.isFinite(basicPrice) && basicPrice > 0 ? basicPrice : 0;
  const safeExtra = Number.isFinite(rumusTambahan) ? rumusTambahan : 0;
  if (safeBasic === 0 && safeExtra === 0) return 0;
  const raw = Number(((safeBasic + safeExtra) * berat).toFixed(6));
  return Math.max(0, Math.round(raw));
}

export function resolveEffectiveBasicUnitPrice(
  itemName: string,
  basicPriceRaw: string | number | undefined,
  catalogMatch?: CatalogProduct,
  basicRules: readonly BasicBesiRule[] = DEFAULT_BASIC_BESI_RULES,
): number | null {
  const basicPrice = parseNumericInput(basicPriceRaw ?? '');
  if (basicPrice <= 0) return null;
  const rule = findBasicBesiRule(itemName, catalogMatch, basicRules);
  if (!rule) return null;
  const computed = calculateBasicBesiPrice(basicPrice, rule.extra, rule.weight);
  return computed > 0 ? computed : null;
}

export function resolveCatalogWithBasicPrice(
  catalog: CatalogProduct[],
  basicPriceRaw: string | number | undefined,
  basicRules: readonly BasicBesiRule[] = DEFAULT_BASIC_BESI_RULES,
): CatalogProduct[] {
  const basicPrice = parseNumericInput(basicPriceRaw ?? '');
  if (basicPrice <= 0) return catalog;

  return catalog.map((product) => {
    const rule = findBasicBesiRule(product.name, product, basicRules);
    if (!rule) return product;
    const computed = calculateBasicBesiPrice(basicPrice, rule.extra, rule.weight);
    if (computed <= 0) return product;
    const computedStr = String(computed);
    return {
      ...product,
      defaultPrice: computedStr,
      tierPrices: undefined,
      ...(product.isPpn || product.ppnDefaultPrice || product.ppnTierPrices
        ? {
            ppnDefaultPrice: computedStr,
            ppnTierPrices: undefined,
          }
        : {}),
    };
  });
}

export interface BasicPricingContext {
  basicPrice?: string | number;
  basicRules?: readonly BasicBesiRule[];
}

export function getActiveInvoicePriceCode(
  data: Pick<InvoiceData, 'priceCode' | 'isPpnMode' | 'ppnPriceCode'>,
): PriceTierCode {
  if (data.isPpnMode) {
    return data.ppnPriceCode === undefined ? 'AUTO' : data.ppnPriceCode;
  }
  return data.priceCode ?? '';
}

/**
 * Resolves the effective concrete tier ('', '5', '10', '20', '40', 'TB') for an invoice.
 * If active price code is 'AUTO', checks the normal subtotal against thresholds 5jt / 10jt / 20jt / 40jt.
 */
export function resolveEffectivePriceCode(
  data: Pick<InvoiceData, 'items' | 'priceCode' | 'isPpnMode' | 'ppnPriceCode' | 'basicPrice'>,
  catalog: CatalogProduct[] = [],
  basicContext?: BasicPricingContext,
): '' | '5' | '10' | '20' | '40' | 'TB' {
  const rawCode = getActiveInvoicePriceCode(data);
  if (rawCode !== 'AUTO') {
    return rawCode;
  }

  const effectiveBasicRaw = basicContext?.basicPrice ?? data.basicPrice;
  const rules = basicContext?.basicRules ?? DEFAULT_BASIC_BESI_RULES;
  const modeCatalog = getCatalogProductsForMode(catalog, Boolean(data.isPpnMode));
  let normalTotal = 0;
  for (const item of data.items) {
    const match = findCatalogMatch(item.name, modeCatalog);
    const basicUnit = !item.isManualPrice
      ? resolveEffectiveBasicUnitPrice(item.name, effectiveBasicRaw, match, rules)
      : null;
    const catalogUnit =
      basicUnit !== null
        ? basicUnit
        : item.price.trim()
          ? parseNumericInput(item.price)
          : parseNumericInput(match?.defaultPrice ?? '');
    const unitPrice =
      catalogUnit > 0
        ? catalogUnit
        : (item.manualPrice ?? '').trim()
          ? parseNumericInput(item.manualPrice!)
          : 0;
    const qty = parseNumericInput(item.qty);
    if (qty > 0 && unitPrice > 0) {
      normalTotal += Math.round(qty * unitPrice);
    }
  }

  return resolveAutoTierFromTotal(normalTotal);
}

export function resolveItemPricing(
  item: InvoiceItem,
  effectiveCode: '' | '5' | '10' | '20' | '40' | 'TB',
  catalog: CatalogProduct[] = [],
  basicContext?: BasicPricingContext,
): ResolvedItemPricing {
  const catalogMatch = findCatalogMatch(item.name, catalog);
  const isManualCatalog = Boolean(item.isManualPrice);
  const trimmedManual = (item.manualPrice ?? '').trim();
  const hasExplicitManualPrice = trimmedManual !== '';
  const parsedExplicitManualPrice = hasExplicitManualPrice ? parseNumericInput(trimmedManual) : 0;

  const basicUnit =
    !isManualCatalog && basicContext?.basicPrice !== undefined
      ? resolveEffectiveBasicUnitPrice(
          item.name,
          basicContext.basicPrice,
          catalogMatch,
          basicContext.basicRules ?? DEFAULT_BASIC_BESI_RULES,
        )
      : null;

  const catalogBaseUnitPrice =
    basicUnit !== null
      ? basicUnit
      : isManualCatalog
        ? parseNumericInput(item.price)
        : item.price.trim()
          ? parseNumericInput(item.price)
          : parseNumericInput(catalogMatch?.defaultPrice ?? '');

  const normalUnitPrice =
    catalogBaseUnitPrice > 0
      ? catalogBaseUnitPrice
      : hasExplicitManualPrice
        ? parsedExplicitManualPrice
        : 0;

  const mergedTierPrices =
    isManualCatalog || basicUnit !== null
      ? {}
      : {
          ...(item.tierPrices ?? {}),
          ...(catalogMatch?.tierPrices ?? {}),
        };

  const tierKey: '5' | '10' | '20' | '40' | null =
    effectiveCode === 'TB' ? '40' : effectiveCode || null;

  const rawTierPrice =
    !isManualCatalog && basicUnit === null && tierKey ? mergedTierPrices[tierKey] : undefined;
  const parsedTierPrice = rawTierPrice ? parseNumericInput(rawTierPrice) : 0;

  const effectiveTierUnitPrice = hasExplicitManualPrice
    ? parsedExplicitManualPrice
    : basicUnit !== null
      ? basicUnit
      : parsedTierPrice > 0
        ? parsedTierPrice
        : normalUnitPrice;

  const qty = parseNumericInput(item.qty);
  const normalLineTotal =
    qty > 0 && normalUnitPrice > 0 ? Math.round(qty * normalUnitPrice) : 0;
  const tierLineTotal =
    qty > 0 && effectiveTierUnitPrice > 0 ? Math.round(qty * effectiveTierUnitPrice) : 0;

  const sheetDisplayUnitPrice = effectiveTierUnitPrice;
  const sheetDisplayLineTotal = tierLineTotal;

  const hasAnyPrice = hasExplicitManualPrice
    ? true
    : basicUnit !== null
      ? true
      : isManualCatalog
        ? item.price.trim() !== ''
        : item.price.trim() !== '' ||
          parsedTierPrice > 0 ||
          (normalUnitPrice > 0 && Boolean(catalogMatch));

  return {
    normalUnitPrice,
    tierUnitPrice: effectiveTierUnitPrice,
    sheetDisplayUnitPrice,
    sheetDisplayLineTotal,
    normalLineTotal,
    tierLineTotal,
    hasAnyPrice,
  };
}

export interface ResolvedInvoiceSummary {
  effectiveCode: '' | '5' | '10' | '20' | '40' | 'TB';
  showNormalRow: boolean;
  normalTotal: number;
  discountTotal: number;
  grandTotal: number;
}

export function resolveInvoiceSummary(
  data: Pick<InvoiceData, 'items' | 'priceCode' | 'isPpnMode' | 'ppnPriceCode' | 'basicPrice'>,
  catalog: CatalogProduct[] = [],
  basicContext?: BasicPricingContext,
): ResolvedInvoiceSummary {
  const effectiveBasicContext: BasicPricingContext = {
    basicPrice: basicContext?.basicPrice ?? data.basicPrice,
    basicRules: basicContext?.basicRules ?? DEFAULT_BASIC_BESI_RULES,
  };
  const modeCatalog = getCatalogProductsForMode(catalog, Boolean(data.isPpnMode));
  const effectiveCode = resolveEffectivePriceCode(data, catalog, effectiveBasicContext);
  let normalTotal = 0;
  let grandTotal = 0;

  for (const item of data.items) {
    const resolved = resolveItemPricing(item, effectiveCode, modeCatalog, effectiveBasicContext);
    normalTotal += resolved.normalLineTotal;
    grandTotal += resolved.tierLineTotal;
  }

  const hasDiscount =
    effectiveCode !== 'TB' &&
    normalTotal > 0 &&
    grandTotal < normalTotal;
  const discountTotal = hasDiscount ? normalTotal - grandTotal : 0;

  return {
    effectiveCode,
    showNormalRow: hasDiscount,
    normalTotal,
    discountTotal,
    grandTotal,
  };
}

export interface ResolvedDpCalculation {
  dpAmount: number;
  remaining: number;
  overpayment: number;
  isPaidOff: boolean;
}

export function resolveDpCalculation(
  grandTotal: number,
  rawDp: string | number,
): ResolvedDpCalculation {
  const safeTotal = Number.isFinite(grandTotal) && grandTotal > 0 ? Math.round(grandTotal) : 0;
  const dpAmount = Math.round(parseNumericInput(rawDp));
  const remaining = Math.max(0, safeTotal - dpAmount);
  const overpayment = dpAmount > safeTotal ? dpAmount - safeTotal : 0;
  const isPaidOff = safeTotal > 0 && remaining === 0 && dpAmount >= safeTotal;
  return {
    dpAmount,
    remaining,
    overpayment,
    isPaidOff,
  };
}

export interface ResolvedDeliveredSummary {
  totalCount: number;
  deliveredCount: number;
  undeliveredCount: number;
  deliveredTotal: number;
  undeliveredTotal: number;
  allDelivered: boolean;
}

export function resolveDeliveredSummary(
  data: Pick<InvoiceData, 'items' | 'priceCode' | 'isPpnMode' | 'ppnPriceCode' | 'basicPrice'>,
  catalog: CatalogProduct[] = [],
  basicContext?: BasicPricingContext,
): ResolvedDeliveredSummary {
  const effectiveBasicContext: BasicPricingContext = {
    basicPrice: basicContext?.basicPrice ?? data.basicPrice,
    basicRules: basicContext?.basicRules ?? DEFAULT_BASIC_BESI_RULES,
  };
  const modeCatalog = getCatalogProductsForMode(catalog, Boolean(data.isPpnMode));
  const effectiveCode = resolveEffectivePriceCode(data, catalog, effectiveBasicContext);
  const populated = data.items.filter((item) => !isInvoiceItemEmpty(item));

  let deliveredCount = 0;
  let deliveredTotal = 0;
  let undeliveredTotal = 0;

  for (const item of populated) {
    const resolved = resolveItemPricing(item, effectiveCode, modeCatalog, effectiveBasicContext);
    if (item.delivered) {
      deliveredCount += 1;
      deliveredTotal += resolved.sheetDisplayLineTotal;
    } else {
      undeliveredTotal += resolved.sheetDisplayLineTotal;
    }
  }

  const totalCount = populated.length;
  const undeliveredCount = totalCount - deliveredCount;

  return {
    totalCount,
    deliveredCount,
    undeliveredCount,
    deliveredTotal,
    undeliveredTotal,
    allDelivered: totalCount > 0 && deliveredCount === totalCount,
  };
}

export function calculateLineTotal(item: Pick<InvoiceItem, 'qty' | 'price'>): number {
  const qty = parseNumericInput(item.qty);
  const price = parseNumericInput(item.price);
  if (qty <= 0 || price <= 0) return 0;
  return Math.round(qty * price);
}

export function calculateInvoiceSubtotal(items: InvoiceItem[]): number {
  return items.reduce((sum, item) => sum + calculateLineTotal(item), 0);
}

export function calculateInvoiceTotal(items: InvoiceItem[]): number {
  return calculateInvoiceSubtotal(items);
}

export function formatLocationDate(city: string, dateText: string): string {
  const c = city.trim();
  const d = dateText.trim();
  if (c && d) return `${c}, ${d}`;
  return c || d || '';
}

export function formatDistrictAddress(district: string): string {
  const trimmed = district.trim().toUpperCase();
  if (!trimmed) return '';
  if (/^KEC(\.|AMATAN)?\b/.test(trimmed)) {
    return trimmed;
  }
  return `KEC. ${trimmed}`;
}

export function buildRecipientDisplayText(recipientDetails: string, district: string): string {
  const details = recipientDetails.trim().toUpperCase();
  const districtLine = formatDistrictAddress(district);
  return [details, districtLine].filter(Boolean).join('\n');
}

export function buildInvoiceSummaryLabel(data: InvoiceData): string {
  const firstRecipientLine = data.recipientDetails
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  const districtLine = formatDistrictAddress(data.district ?? '');
  const firstItemName = data.items.map((item) => item.name.trim()).find(Boolean);
  if (firstRecipientLine) return firstRecipientLine;
  if (districtLine) return districtLine;
  if (firstItemName) return firstItemName;
  return data.dateText.trim() || 'Proforma Invoice';
}

export interface HistoryRecordEntry {
  id: string;
  savedAt: string;
  label: string;
  total: number;
  data: InvoiceData;
}

export function upsertHistoryRecord<T extends HistoryRecordEntry = HistoryRecordEntry>(
  records: T[],
  existingId: string | null,
  payload: Omit<T, 'id'>,
): { records: T[]; savedId: string } {
  if (existingId && records.some((rec) => rec.id === existingId)) {
    return {
      savedId: existingId,
      records: records.map((rec) => (rec.id === existingId ? ({ ...payload, id: existingId } as T) : rec)),
    };
  }
  const newId = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nextRecord = { ...payload, id: newId } as T;
  return {
    savedId: newId,
    records: [nextRecord, ...records],
  };
}

export const REQUIRED_RECIPIENT_NAME_NOTIFICATION =
  'Kolom nama wajib diisi! Tanyakan nama dengan menggunakan /tanya di WA.';

export function isRecipientNameValid(data: Pick<InvoiceData, 'recipientDetails'>): boolean {
  return data.recipientDetails.trim().length > 0;
}

export function hasInvoiceContent(data: InvoiceData): boolean {
  const hasItems = data.items.some((item) => !isInvoiceItemEmpty(item));
  const hasRecipient = Boolean(data.recipientDetails.trim());
  const hasDistrict = Boolean((data.district ?? '').trim());
  const hasNumber = Boolean(data.displayOptions.showInvoiceNumber && data.invoiceNumber.trim());
  return hasItems || hasRecipient || hasDistrict || hasNumber;
}

export function finalizeInvoiceToHistory(
  records: HistoryRecordEntry[],
  existingId: string | null,
  invoice: InvoiceData,
  grandTotal: number,
  now: Date = new Date(),
): {
  records: HistoryRecordEntry[];
  savedId: string | null;
  nextInvoice: InvoiceData;
  nextEditingHistoryId: string | null;
} {
  let nextRecords = records;
  let savedId: string | null = existingId;

  if (hasInvoiceContent(invoice)) {
    const res = upsertHistoryRecord(records, existingId, {
      savedAt: now.toISOString(),
      label: buildInvoiceSummaryLabel(invoice),
      total: grandTotal,
      data: invoice,
    });
    nextRecords = res.records;
    savedId = res.savedId;
  }

  return {
    records: nextRecords,
    savedId,
    nextInvoice: createDefaultInvoice(now, invoice.creatorColor || DEFAULT_CREATOR_COLOR),
    nextEditingHistoryId: null,
  };
}
