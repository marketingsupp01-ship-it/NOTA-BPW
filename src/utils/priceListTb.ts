import type { BasicBesiRule, CatalogProduct } from '../types/invoice';
import {
  DEFAULT_BASIC_BESI_RULES,
  formatIndonesianDate,
  formatRupiahNumber,
  getCatalogProductsForMode,
  normalizeDatabaseUnit,
  parseNumericInput,
  resolveEffectiveBasicUnitPrice,
  searchCatalogProducts,
} from './invoiceLogic';

export type PriceListPriceSource = '40jt' | 'basic' | 'normal' | 'none';

export interface PriceListTbItem {
  id: string;
  name: string;
  unit: string;
  unitPrice: number;
  priceSource: PriceListPriceSource;
}

export function resolvePlTbProductPrice(
  product: CatalogProduct,
  basicPrice?: string | number,
  basicRules: readonly BasicBesiRule[] = DEFAULT_BASIC_BESI_RULES,
): { unitPrice: number; priceSource: PriceListPriceSource } {
  const basicUnit = resolveEffectiveBasicUnitPrice(
    product.name,
    basicPrice,
    product,
    basicRules,
  );
  if (basicUnit !== null && basicUnit > 0) {
    return { unitPrice: basicUnit, priceSource: 'basic' };
  }

  const tier40 = parseNumericInput(product.tierPrices?.['40'] ?? '');
  if (tier40 > 0) {
    return { unitPrice: tier40, priceSource: '40jt' };
  }

  const defaultPrice = parseNumericInput(product.defaultPrice ?? '');
  if (defaultPrice > 0) {
    return { unitPrice: defaultPrice, priceSource: 'normal' };
  }

  return { unitPrice: 0, priceSource: 'none' };
}

export function searchPriceListTbItems(
  catalog: CatalogProduct[],
  rawQuery: string,
  options: {
    isPpnMode?: boolean;
    basicPrice?: string | number;
    basicRules?: readonly BasicBesiRule[];
    limit?: number;
  } = {},
): PriceListTbItem[] {
  const trimmedQuery = rawQuery.trim();
  if (!trimmedQuery) return [];

  const modeCatalog = getCatalogProductsForMode(catalog, Boolean(options.isPpnMode));
  if (modeCatalog.length === 0) return [];

  const clauses = trimmedQuery
    .split(/[,;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const seenIds = new Set<string>();
  const matchedProducts: CatalogProduct[] = [];

  for (const clause of clauses) {
    const matches = searchCatalogProducts(modeCatalog, clause, {
      includeUnit: true,
      limit: options.limit ?? 100,
    });
    for (const product of matches) {
      if (seenIds.has(product.id)) continue;
      seenIds.add(product.id);
      matchedProducts.push(product);
    }
  }

  const limited =
    typeof options.limit === 'number'
      ? matchedProducts.slice(0, options.limit)
      : matchedProducts;

  return limited.map((product) => {
    const { unitPrice, priceSource } = resolvePlTbProductPrice(
      product,
      options.basicPrice,
      options.basicRules ?? DEFAULT_BASIC_BESI_RULES,
    );
    return {
      id: product.id,
      name: product.name,
      unit: normalizeDatabaseUnit(product.unit) || product.unit.trim().toUpperCase(),
      unitPrice,
      priceSource,
    };
  });
}

export function formatPriceListWhatsAppText(
  items: readonly PriceListTbItem[],
  options: {
    title?: string;
    dateText?: string;
    recipientName?: string;
  } = {},
): string {
  const title = (options.title ?? 'PRICE LIST TB').trim() || 'PRICE LIST TB';
  const dateText = (options.dateText ?? `Jember, ${formatIndonesianDate(new Date())}`).trim();
  const recipient = (options.recipientName ?? '').trim().toUpperCase();

  const headerLines = [`*${title}*`, dateText];
  if (recipient) {
    headerLines.push(`Kepada Yth. ${recipient}`);
  }

  const itemLines = items.map((item, idx) => {
    const unitPart = item.unit ? ` (${item.unit})` : '';
    const pricePart = item.unitPrice > 0 ? `Rp ${formatRupiahNumber(item.unitPrice)}` : 'Rp -';
    return `${idx + 1}. ${item.name}${unitPart} — ${pricePart}`;
  });

  return [...headerLines, '', ...itemLines].join('\n');
}
