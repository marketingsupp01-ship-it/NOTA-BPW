import * as XLSX from 'xlsx';
import type { BasicBesiRule, BasicFormula, CatalogProduct, TierPriceMap } from '../types/invoice';
import {
  DEFAULT_BASIC_BESI_RULES,
  calculateBasicBesiPrice,
  createSampleCatalog,
  extractBesiBetonSignature,
  normalizeDatabaseUnit,
  normalizeProductName,
  parseNumericInput,
} from './invoiceLogic';

export interface CatalogImportResult {
  products: CatalogProduct[];
  basicRules: BasicBesiRule[];
  sheetBasicPrice?: string;
  hasCustomBasicSheet: boolean;
  skippedRows: number;
  invalidUnitCount: number;
  detectedSheets: string[];
}

const NAME_HEADER_PATTERNS = [
  'nama barang',
  'nama produk',
  'nama item',
  'nama',
  'barang',
  'produk',
  'item',
  'deskripsi',
  'uraian',
];
const UNIT_HEADER_PATTERNS = ['satuan', 'unit', 'uom', 'sat.', 'stn', 'sat'];
const PRICE_HEADER_PATTERNS = [
  'harga katalog',
  'harga normal',
  'harga jual',
  'harga satuan',
  'harga',
  'h. katalog',
  'h.katalog',
  'price',
  'hrg',
  'katalog',
  'normal',
  'nominal',
  'rp',
];

const NON_SELLING_HEADER_PATTERNS = [
  'diskon',
  'disc',
  'potongan',
  'selisih',
  'margin',
  'hpp',
  'modal',
  'harga beli',
  'harga pokok',
  'pokok',
  'qty',
  'stok',
  'berat',
  'weight',
  'bobot',
  'rumus tambahan',
  'rumus',
  'tambahan',
  'basic',
  'hasil',
  'ongkir',
  'persen',
  '%',
  'ppn',
];

const RUMUS_TAMBAHAN_HEADER_PATTERNS = ['rumus tambahan', 'tambahan', 'rumus'];
const BERAT_HEADER_PATTERNS = ['berat', 'weight', 'bobot'];
const BASIC_VALUE_HEADER_PATTERNS = ['harga basic', 'basic'];
const HASIL_HEADER_PATTERNS = ['hasil'];

function parseDecimalCell(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  const s = cellToString(val);
  if (!s) return undefined;
  const cleaned = s.replace(/\s+/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const parsed = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const parsed = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  const parsed = Number(cleaned.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBasicPriceCell(val: unknown): string | undefined {
  const s = cellToString(val);
  if (!s) return undefined;
  const num = parseNumericInput(s);
  if (num <= 0) return undefined;
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(4)));
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function isNonSellingHeader(header: string): boolean {
  const h = header.toLowerCase().trim();
  if (!h) return false;
  return NON_SELLING_HEADER_PATTERNS.some((p) => h.includes(p));
}

function findHeaderColumn(
  headers: string[],
  patterns: string[],
  excludedIndices: Set<number> = new Set(),
  skipNonSelling = false,
): number {
  for (const pattern of patterns) {
    for (let i = 0; i < headers.length; i++) {
      if (excludedIndices.has(i)) continue;
      const h = headers[i].toLowerCase().trim();
      if (!h) continue;
      if (skipNonSelling && isNonSellingHeader(h)) continue;
      if (h === pattern || h.includes(pattern)) {
        return i;
      }
    }
  }
  return -1;
}

function findExactTierColumn(headers: string[], tier: '5' | '10' | '20' | '40'): number {
  const explicitJtRegex = new RegExp(
    `(?:^|[^0-9])${tier}\\s*(?:jt|juta)(?:$|[^a-z0-9])`,
    'i',
  );
  const cleanExactRegex = new RegExp(`^(?:harga|hrg|tier|diskon|disc)?\\s*${tier}$`, 'i');
  const cleanTbRegex = /(?:^|[^a-z0-9])tb(?:$|[^a-z0-9])/i;
  const disqualifierRegex = /selisih|potongan|margin|hpp|modal|qty|stok|persen|%/i;

  let bestIdx = -1;
  let bestScore = -1;

  for (let i = 0; i < headers.length; i++) {
    const h = headers[i].toLowerCase().trim();
    if (!h || disqualifierRegex.test(h)) continue;

    let matched = false;
    let score = 0;

    if (explicitJtRegex.test(h)) {
      matched = true;
      score = 20;
    } else if (cleanExactRegex.test(h)) {
      matched = true;
      score = 15;
    } else if (tier === '40' && cleanTbRegex.test(h) && !/\b(?:nama|toko|no)\b/i.test(h)) {
      matched = true;
      score = 14;
    }

    if (!matched) continue;

    if (/\b(?:harga|hrg)\b/i.test(h)) score += 10;
    if (!/\b(?:diskon|disc)\b/i.test(h)) score += 5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

type SheetRole = 'satuan' | 'katalog' | '5' | '10' | '20' | '40' | 'basic' | 'generic';

export interface SheetClassification {
  role: SheetRole;
  isPpnSheet: boolean;
}

export function classifySheetInfo(sheetName: string): SheetClassification {
  const rawLower = sheetName.toLowerCase().trim();
  const normalized = rawLower.replace(/[^a-z0-9]/g, '');
  if (!normalized) return { role: 'generic', isPpnSheet: false };
  const isPpnSheet = /\bppn\b/i.test(rawLower) || normalized.includes('ppn');
  const baseRaw = rawLower.replace(/\bppn\b/gi, ' ').replace(/ppn/gi, ' ').trim();
  const base = normalized.replace(/ppn/g, '');

  if (
    base === 'custom' ||
    base.includes('custom') ||
    base === 'basic' ||
    base === 'hargabasic'
  ) {
    return { role: 'basic', isPpnSheet };
  }
  if (base.includes('satuan') || base === 'unit') {
    return { role: 'satuan', isPpnSheet };
  }
  if (
    (isPpnSheet && (base === '' || base === 'harga')) ||
    base.includes('katalog') ||
    base.includes('catalog') ||
    base === 'normal' ||
    base === 'database' ||
    base === 'master' ||
    base === 'pricelist' ||
    base === 'daftarharga'
  ) {
    return { role: 'katalog', isPpnSheet };
  }
  if (/(?:^|[^0-9])40(?:\s*(?:jt|juta))?(?:$|[^0-9])/.test(baseRaw) || /(?:^|[^a-z])tb(?:$|[^a-z])/.test(baseRaw)) {
    return { role: '40', isPpnSheet };
  }
  if (/(?:^|[^0-9])20(?:\s*(?:jt|juta))?(?:$|[^0-9])/.test(baseRaw)) {
    return { role: '20', isPpnSheet };
  }
  if (/(?:^|[^0-9])10(?:\s*(?:jt|juta))?(?:$|[^0-9])/.test(baseRaw)) {
    return { role: '10', isPpnSheet };
  }
  if (/(?:^|[^0-9])5(?:\s*(?:jt|juta))?(?:$|[^0-9])/.test(baseRaw)) {
    return { role: '5', isPpnSheet };
  }
  return { role: 'generic', isPpnSheet };
}

export function classifySheetRole(sheetName: string): SheetRole {
  return classifySheetInfo(sheetName).role;
}

interface ParsedSheetInput {
  sheetName: string;
  rows: unknown[][];
}

function parsePriceCell(val: unknown): string | undefined {
  const s = cellToString(val);
  if (!s) return undefined;
  const num = parseNumericInput(s);
  return num > 0 ? String(Math.round(num)) : undefined;
}

function isPureRowNumber(val: unknown): boolean {
  const s = cellToString(val);
  return /^\d{1,5}$/.test(s);
}

/**
 * Pure multi-sheet parser that merges product names, units (from 'satuan' or any sheet),
 * normal catalog prices, tier prices (5jt, 10jt, 20jt, 40jt), and PPN variants/sheets.
 * Handles flexible column layouts (e.g., [Nama, Harga], [No, Nama, Harga], [Nama, Satuan, Harga]).
 */
export function parseWorkbookSheets(sheets: ParsedSheetInput[]): CatalogImportResult {
  if (!Array.isArray(sheets) || sheets.length === 0) {
    return {
      products: [],
      basicRules: [],
      hasCustomBasicSheet: false,
      skippedRows: 0,
      invalidUnitCount: 0,
      detectedSheets: [],
    };
  }

  const productMap = new Map<
    string,
    {
      name: string;
      unit?: string;
      hasSatuanSheetUnit: boolean;
      nameHasPpn: boolean;
      hasNonPpnSource: boolean;
      hasNonPpnKatalogPrice: boolean;
      defaultPrice?: string;
      tierPrices: TierPriceMap;
      dedicatedTiers: Partial<Record<'5' | '10' | '20' | '40', boolean>>;
      ppnDefaultPrice?: string;
      ppnTierPrices: TierPriceMap;
      dedicatedPpnTiers: Partial<Record<'5' | '10' | '20' | '40', boolean>>;
      basicFormula?: BasicFormula;
    }
  >();

  const customRulesMap = new Map<string, BasicBesiRule>();
  let hasCustomBasicSheet = false;
  let sheetBasicPrice: string | undefined;

  let skippedRows = 0;
  let invalidUnitCount = 0;
  const detectedSheets: string[] = [];
  let hasNonPpnKatalogWithPrices = false;

  for (const sheet of sheets) {
    const rows = sheet.rows;
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const { role, isPpnSheet } = classifySheetInfo(sheet.sheetName);
    detectedSheets.push(sheet.sheetName);
    if (role === 'basic') {
      hasCustomBasicSheet = true;
    }

    let headerRowIndex = -1;
    let nameCol = 0;
    let unitCol = -1;
    let priceCol = -1;
    let col5 = -1;
    let col10 = -1;
    let col20 = -1;
    let col40 = -1;
    let extraCol = -1;
    let weightCol = -1;
    let basicCol = -1;
    let bestHeaderScore = 0;
    let headerRowTexts: string[] = [];

    const scanLimit = Math.min(rows.length, 8);
    for (let r = 0; r < scanLimit; r++) {
      const row = Array.isArray(rows[r]) ? rows[r].map(cellToString) : [];
      const nonEmptyCols = row.filter((c) => c !== '').length;
      if (nonEmptyCols === 0) continue;

      const f5 = findExactTierColumn(row, '5');
      const f10 = findExactTierColumn(row, '10');
      const f20 = findExactTierColumn(row, '20');
      const f40 = findExactTierColumn(row, '40');
      const foundName = findHeaderColumn(row, NAME_HEADER_PATTERNS);
      const foundExtra = findHeaderColumn(
        row,
        RUMUS_TAMBAHAN_HEADER_PATTERNS,
        new Set([foundName].filter((x) => x >= 0)),
      );
      const foundWeight = findHeaderColumn(
        row,
        BERAT_HEADER_PATTERNS,
        new Set([foundName, foundExtra].filter((x) => x >= 0)),
      );
      const foundBasic = findHeaderColumn(
        row,
        BASIC_VALUE_HEADER_PATTERNS,
        new Set([foundName, foundExtra, foundWeight].filter((x) => x >= 0)),
      );
      const foundHasil = findHeaderColumn(
        row,
        HASIL_HEADER_PATTERNS,
        new Set([foundName, foundExtra, foundWeight, foundBasic].filter((x) => x >= 0)),
      );
      const unitExclude = new Set<number>(
        [foundName, f5, f10, f20, f40, foundExtra, foundWeight, foundBasic, foundHasil].filter(
          (x) => x >= 0,
        ),
      );
      const foundUnit = findHeaderColumn(row, UNIT_HEADER_PATTERNS, unitExclude);
      const priceExclude = new Set<number>(
        [
          foundName,
          foundUnit,
          f5,
          f10,
          f20,
          f40,
          foundExtra,
          foundWeight,
          foundBasic,
          foundHasil,
        ].filter((x) => x >= 0),
      );
      let foundPrice = findHeaderColumn(row, PRICE_HEADER_PATTERNS, priceExclude, true);
      if (foundPrice === -1) {
        foundPrice = findHeaderColumn(row, PRICE_HEADER_PATTERNS, priceExclude, false);
      }

      const distinctMatchedCols = new Set(
        [
          foundName,
          foundUnit,
          foundPrice,
          f5,
          f10,
          f20,
          f40,
          foundExtra,
          foundWeight,
          foundBasic,
          foundHasil,
        ].filter((x) => x >= 0),
      ).size;

      if (distinctMatchedCols > 0) {
        // Prefer multi-column header rows and penalize 1-cell title banners above real tables
        const score =
          (nonEmptyCols >= 2 ? 10 : 0) +
          distinctMatchedCols * 3 +
          (foundName >= 0 ? 2 : 0) +
          (foundPrice >= 0 || f5 >= 0 || f10 >= 0 || f20 >= 0 || f40 >= 0 ? 2 : 0) +
          (foundExtra >= 0 && foundWeight >= 0 ? 4 : 0);

        if (score > bestHeaderScore) {
          bestHeaderScore = score;
          headerRowIndex = r;
          if (foundName !== -1) {
            nameCol = foundName;
          } else {
            const firstDataAfterHeader = rows
              .slice(r + 1)
              .find((dr) => Array.isArray(dr) && dr.some((c) => cellToString(c) !== ''));
            if (
              firstDataAfterHeader &&
              isPureRowNumber(firstDataAfterHeader[0]) &&
              cellToString(firstDataAfterHeader[1]) &&
              ![foundUnit, foundPrice, f5, f10, f20, f40, foundExtra, foundWeight, foundBasic, foundHasil].includes(1)
            ) {
              nameCol = 1;
            } else {
              nameCol = 0;
            }
          }
          unitCol = foundUnit;
          priceCol = foundPrice;
          col5 = f5;
          col10 = f10;
          col20 = f20;
          col40 = f40;
          extraCol = foundExtra;
          weightCol = foundWeight;
          basicCol = foundBasic;
          headerRowTexts = row;
        }
      }
    }

    // Positional fallback if no explicit header row exists
    if (headerRowIndex === -1) {
      const firstNonEmpty = rows.find((r) => Array.isArray(r) && r.some((c) => cellToString(c) !== ''));
      if (role === 'basic') {
        if (firstNonEmpty && isPureRowNumber(firstNonEmpty[0]) && cellToString(firstNonEmpty[1])) {
          nameCol = 1;
          extraCol = 2;
          weightCol = 3;
          basicCol = 4;
        } else {
          nameCol = 0;
          extraCol = 1;
          weightCol = 2;
          basicCol = 3;
        }
      } else if (firstNonEmpty && isPureRowNumber(firstNonEmpty[0]) && cellToString(firstNonEmpty[1])) {
        // Sheet starts with [No, Nama Barang, ...]
        nameCol = 1;
        unitCol = 2;
        priceCol = 3;
      } else {
        nameCol = 0;
        unitCol = 1;
        priceCol = 2;
      }
    }

    const startRow = headerRowIndex >= 0 ? headerRowIndex + 1 : 0;

    for (let r = startRow; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;

      if (role === 'basic' && basicCol >= 0 && !sheetBasicPrice) {
        const parsedSheetBasic = parseBasicPriceCell(row[basicCol]);
        if (parsedSheetBasic) {
          sheetBasicPrice = parsedSheetBasic;
        }
      }

      const rawName = cellToString(row[nameCol]).replace(/\s+/g, ' ');
      if (!rawName) {
        const hasOtherData = row.some((c) => cellToString(c) !== '');
        if (hasOtherData && role !== 'basic') skippedRows++;
        continue;
      }

      const key = normalizeProductName(rawName);

      if (role === 'basic') {
        const parsedWeight = weightCol >= 0 ? parseDecimalCell(row[weightCol]) : undefined;
        if (parsedWeight !== undefined && parsedWeight > 0) {
          const parsedExtra = extraCol >= 0 ? (parseDecimalCell(row[extraCol]) ?? 0) : 0;
          customRulesMap.set(key, {
            id: `sheet-besi-${customRulesMap.size + 1}`,
            name: rawName,
            rumusTambahan: parsedExtra,
            berat: parsedWeight,
          });
        }
        continue;
      }
      const nameHasPpn = /\bppn\b/i.test(rawName);
      let entry = productMap.get(key);
      if (!entry) {
        entry = {
          name: rawName,
          hasSatuanSheetUnit: false,
          nameHasPpn,
          hasNonPpnSource: false,
          hasNonPpnKatalogPrice: false,
          tierPrices: {},
          dedicatedTiers: {},
          ppnTierPrices: {},
          dedicatedPpnTiers: {},
        };
        productMap.set(key, entry);
      }

      const targetAsPpnBucket = isPpnSheet && !nameHasPpn;
      if (!isPpnSheet && role !== 'satuan') {
        entry.hasNonPpnSource = true;
      }

      const isDedicatedTierSheet = role === '5' || role === '10' || role === '20' || role === '40';

      const assignTier = (
        tier: '5' | '10' | '20' | '40',
        val: string,
        fromDedicatedSheet = false,
      ) => {
        if (targetAsPpnBucket) {
          if (fromDedicatedSheet || !entry.dedicatedPpnTiers[tier]) {
            entry.ppnTierPrices[tier] = val;
            if (fromDedicatedSheet) entry.dedicatedPpnTiers[tier] = true;
          }
        } else if (fromDedicatedSheet || !entry.dedicatedTiers[tier]) {
          entry.tierPrices[tier] = val;
          if (fromDedicatedSheet) entry.dedicatedTiers[tier] = true;
        }
      };

      const assignDefault = (val: string, overwrite: boolean) => {
        if (targetAsPpnBucket) {
          if (overwrite || !entry.ppnDefaultPrice) {
            entry.ppnDefaultPrice = val;
          }
        } else {
          if (overwrite || !entry.defaultPrice) {
            entry.defaultPrice = val;
          }
          if (role === 'katalog') {
            entry.hasNonPpnKatalogPrice = true;
            hasNonPpnKatalogWithPrices = true;
          }
        }
      };

      // Extract unit if unitCol is known or positional
      if (unitCol >= 0 && row[unitCol] !== undefined) {
        const rawUnit = cellToString(row[unitCol]);
        const normalized = normalizeDatabaseUnit(rawUnit);
        if (normalized) {
          if (role === 'satuan' || !entry.hasSatuanSheetUnit) {
            entry.unit = normalized;
            if (role === 'satuan') {
              entry.hasSatuanSheetUnit = true;
            }
          }
        } else if (
          headerRowIndex === -1 &&
          (role === '5' || role === '10' || role === '20' || role === '40' || role === 'katalog' || role === 'generic') &&
          rawUnit &&
          !parsePriceCell(row[priceCol])
        ) {
          // 2-column sheet [Nama Barang, Harga] without header
          const priceFromUnitCol = parsePriceCell(rawUnit);
          if (priceFromUnitCol) {
            if (role === '5' || role === '10' || role === '20' || role === '40') {
              assignTier(role, priceFromUnitCol, true);
            } else {
              assignDefault(priceFromUnitCol, role === 'katalog');
            }
          }
        } else if (rawUnit && headerRowIndex >= 0 && unitCol >= 0) {
          invalidUnitCount++;
        }
      }

      // Extract Basic Besi formula (Rumus Tambahan + Berat) if columns are present
      if (weightCol >= 0) {
        const parsedWeight = parseDecimalCell(row[weightCol]);
        if (parsedWeight !== undefined && parsedWeight > 0) {
          const parsedExtra = extraCol >= 0 ? parseDecimalCell(row[extraCol]) ?? 0 : 0;
          entry.basicFormula = { extra: parsedExtra, weight: parsedWeight };
        }
      }

      // Extract single-sheet or explicit multi-tier columns if present
      if (col5 >= 0) {
        const p5 = parsePriceCell(row[col5]);
        if (p5) assignTier('5', p5, role === '5');
      }
      if (col10 >= 0) {
        const p10 = parsePriceCell(row[col10]);
        if (p10) assignTier('10', p10, role === '10');
      }
      if (col20 >= 0) {
        const p20 = parsePriceCell(row[col20]);
        if (p20) assignTier('20', p20, role === '20');
      }
      if (col40 >= 0) {
        const p40 = parsePriceCell(row[col40]);
        if (p40) assignTier('40', p40, role === '40');
      }

      const roleExplicitTierCol =
        role === '5'
          ? col5
          : role === '10'
            ? col10
            : role === '20'
              ? col20
              : role === '40'
                ? col40
                : -1;

      // Skip primary price extraction if a dedicated tier sheet already found its exact tier column
      if (!(isDedicatedTierSheet && roleExplicitTierCol >= 0)) {
        // Determine primary price column for this row (only inspect columns after nameCol so row numbers aren't misread as prices)
        let effectivePriceCol = priceCol;
        if (effectivePriceCol < 0 && role !== 'satuan') {
          effectivePriceCol = row.findIndex((cell, idx) => {
            if (
              idx <= nameCol ||
              idx === unitCol ||
              idx === col5 ||
              idx === col10 ||
              idx === col20 ||
              idx === col40 ||
              idx === extraCol ||
              idx === weightCol
            ) {
              return false;
            }
            const headerLabel = headerRowTexts[idx] ?? '';
            if (headerLabel && isNonSellingHeader(headerLabel)) {
              return false;
            }
            return Boolean(parsePriceCell(cell));
          });
        }

        if (effectivePriceCol >= 0 && row[effectivePriceCol] !== undefined) {
          const p = parsePriceCell(row[effectivePriceCol]);
          if (p) {
            if (role === '5' || role === '10' || role === '20' || role === '40') {
              assignTier(role, p, true);
            } else {
              assignDefault(p, role === 'katalog');
            }
          }
        }
      }
    }
  }

  const entries = Array.from(productMap.values());
  if (hasCustomBasicSheet && customRulesMap.size > 0) {
    const customRulesList = Array.from(customRulesMap.values());
    for (const entry of entries) {
      const exactRule = customRulesMap.get(normalizeProductName(entry.name));
      const targetSig = !exactRule ? extractBesiBetonSignature(entry.name) : null;
      const sigRule =
        !exactRule && targetSig
          ? customRulesList.find((r) => extractBesiBetonSignature(r.name) === targetSig)
          : undefined;
      const matchedCustomRule = exactRule ?? sigRule;
      if (matchedCustomRule) {
        entry.basicFormula = {
          extra: matchedCustomRule.rumusTambahan,
          weight: matchedCustomRule.berat,
        };
      } else {
        delete entry.basicFormula;
      }
    }
  }
  const workbookHasAnyPricedEntry = entries.some(
    (entry) =>
      Boolean(entry.defaultPrice) ||
      Boolean(
        entry.tierPrices['5'] ||
          entry.tierPrices['10'] ||
          entry.tierPrices['20'] ||
          entry.tierPrices['40'],
      ) ||
      Boolean(entry.ppnDefaultPrice) ||
      Boolean(
        entry.ppnTierPrices['5'] ||
          entry.ppnTierPrices['10'] ||
          entry.ppnTierPrices['20'] ||
          entry.ppnTierPrices['40'],
      ),
  );

  const products: CatalogProduct[] = [];
  let idx = 0;
  for (const entry of entries) {
    const hasTier =
      entry.tierPrices['5'] || entry.tierPrices['10'] || entry.tierPrices['20'] || entry.tierPrices['40'];
    const hasPpnTier =
      entry.ppnTierPrices['5'] ||
      entry.ppnTierPrices['10'] ||
      entry.ppnTierPrices['20'] ||
      entry.ppnTierPrices['40'];
    const hasAnyPrice = Boolean(
      entry.defaultPrice || hasTier || entry.ppnDefaultPrice || hasPpnTier,
    );

    // Exclude rows that only appeared in 'satuan' or have no selling price in the workbook
    if (workbookHasAnyPricedEntry && !hasAnyPrice) {
      continue;
    }

    const onlyPpnSource =
      !entry.hasNonPpnSource &&
      !entry.defaultPrice &&
      !hasTier &&
      (Boolean(entry.ppnDefaultPrice) || Boolean(hasPpnTier));

    if (onlyPpnSource) {
      products.push({
        id: `cat-${Date.now()}-${idx++}-${Math.random().toString(36).slice(2, 6)}`,
        name: entry.name,
        unit: entry.unit ?? 'PCS',
        defaultPrice: entry.ppnDefaultPrice,
        tierPrices: hasPpnTier ? entry.ppnTierPrices : undefined,
        isPpn: true,
        ...(entry.basicFormula ? { basicFormula: entry.basicFormula } : {}),
      });
    } else {
      // If the workbook has a non-PPN 'katalog'/'database' sheet with priced items,
      // omit leftover non-PPN rows from secondary tabs (e.g. satuan/tier tabs) missing from katalog.
      if (hasNonPpnKatalogWithPrices && !entry.hasNonPpnKatalogPrice && !entry.nameHasPpn) {
        if (entry.ppnDefaultPrice || hasPpnTier) {
          products.push({
            id: `cat-${Date.now()}-${idx++}-${Math.random().toString(36).slice(2, 6)}`,
            name: entry.name,
            unit: entry.unit ?? 'PCS',
            defaultPrice: entry.ppnDefaultPrice,
            tierPrices: hasPpnTier ? entry.ppnTierPrices : undefined,
            isPpn: true,
            ...(entry.basicFormula ? { basicFormula: entry.basicFormula } : {}),
          });
        }
        continue;
      }

      products.push({
        id: `cat-${Date.now()}-${idx++}-${Math.random().toString(36).slice(2, 6)}`,
        name: entry.name,
        unit: entry.unit ?? 'PCS',
        defaultPrice: entry.defaultPrice,
        tierPrices: hasTier ? entry.tierPrices : undefined,
        ...(entry.nameHasPpn ? { isPpn: true } : {}),
        ...(entry.ppnDefaultPrice ? { ppnDefaultPrice: entry.ppnDefaultPrice } : {}),
        ...(hasPpnTier ? { ppnTierPrices: entry.ppnTierPrices } : {}),
        ...(entry.basicFormula ? { basicFormula: entry.basicFormula } : {}),
      });
    }
  }

  return {
    products,
    basicRules: Array.from(customRulesMap.values()),
    ...(sheetBasicPrice ? { sheetBasicPrice } : {}),
    hasCustomBasicSheet,
    skippedRows,
    invalidUnitCount,
    detectedSheets,
  };
}

export function parseCatalogRows(rows: unknown[][], sheetName = 'katalog'): CatalogImportResult {
  return parseWorkbookSheets([{ sheetName, rows }]);
}

export function parseExcelArrayBufferToCatalog(buffer: ArrayBuffer): CatalogImportResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellStyles: true });
  const sheets: ParsedSheetInput[] = workbook.SheetNames.map((sheetName, sheetIdx) => {
    const isHiddenSheet = Boolean(workbook.Workbook?.Sheets?.[sheetIdx]?.Hidden);
    if (isHiddenSheet) return null;
    const sheet = workbook.Sheets[sheetName];
    const rowMeta = sheet['!rows'] as Array<{ hidden?: boolean } | undefined> | undefined;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    const rows = rowMeta
      ? rawRows.map((row, rowIdx) => (rowMeta[rowIdx]?.hidden ? [] : row))
      : rawRows;
    return { sheetName, rows };
  }).filter((s): s is ParsedSheetInput => s !== null);
  return parseWorkbookSheets(sheets);
}

export async function parseExcelFileToCatalog(file: File): Promise<CatalogImportResult> {
  const buffer = await file.arrayBuffer();
  return parseExcelArrayBufferToCatalog(buffer);
}

export function downloadCatalogTemplateXlsx(): void {
  const sample = createSampleCatalog();
  const workbook = XLSX.utils.book_new();

  const satuanRows = [
    ['NAMA BARANG', 'SATUAN'],
    ...sample.map((item) => [item.name, item.unit]),
  ];
  const wsSatuan = XLSX.utils.aoa_to_sheet(satuanRows);
  wsSatuan['!cols'] = [{ wch: 36 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(workbook, wsSatuan, 'satuan');

  const katalogRows = [
    ['NAMA BARANG', 'HARGA'],
    ...sample.map((item) => [item.name, Number(item.defaultPrice || 0)]),
  ];
  const wsKatalog = XLSX.utils.aoa_to_sheet(katalogRows);
  wsKatalog['!cols'] = [{ wch: 36 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(workbook, wsKatalog, 'katalog');

  (['5', '10', '20', '40'] as const).forEach((tier) => {
    const tierRows = [
      ['NAMA BARANG', 'HARGA'],
      ...sample.map((item) => [item.name, Number(item.tierPrices?.[tier] || item.defaultPrice || 0)]),
    ];
    const wsTier = XLSX.utils.aoa_to_sheet(tierRows);
    wsTier['!cols'] = [{ wch: 36 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(workbook, wsTier, `${tier}jt`);
  });

  const customRows = [
    ['NAMA BARANG', 'Rumus Tambahan', 'Berat', 'Basic', 'Hasil'],
    ...DEFAULT_BASIC_BESI_RULES.map((rule) => [
      rule.name,
      rule.rumusTambahan || '',
      rule.berat,
      '',
      calculateBasicBesiPrice(0, rule.rumusTambahan, rule.berat),
    ]),
  ];
  const wsCustom = XLSX.utils.aoa_to_sheet(customRows);
  wsCustom['!cols'] = [{ wch: 38 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(workbook, wsCustom, 'CUSTOM');

  XLSX.writeFile(workbook, 'template-database-barang-multi-sheet.xlsx');
}
