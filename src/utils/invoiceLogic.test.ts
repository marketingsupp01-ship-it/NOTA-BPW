import test from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogProduct, InvoiceItem } from '../types/invoice';
import {
  ALLOWED_UNITS,
  CREATOR_COLOR_PRESETS,
  DEFAULT_BASIC_BESI_RULES,
  DEFAULT_CREATOR_COLOR,
  type HistoryRecordEntry,
  REQUIRED_RECIPIENT_NAME_NOTIFICATION,
  buildInvoiceSummaryLabel,
  buildRecipientDisplayText,
  calculateBasicBesiPrice,
  calculateInvoiceSubtotal,
  calculateInvoiceTotal,
  calculateLineTotal,
  commitItemToList,
  createDefaultInvoice,
  createEmptyItem,
  createSampleCatalog,
  createSampleInvoice,
  finalizeInvoiceToHistory,
  findBasicBesiRule,
  formatBasicPriceNumber,
  formatDistrictAddress,
  formatIndonesianDate,
  formatLocationDate,
  formatQtyDisplay,
  formatRupiahNumber,
  formatTodayPlaceDate,
  getCatalogProductsForMode,
  getSearchTokens,
  hasInvoiceContent,
  isRecipientNameValid,
  normalizeAllowedUnit,
  normalizeDatabaseUnit,
  normalizePriceCode,
  parseNumericInput,
  removeItemFromList,
  resolveAutoTierFromTotal,
  resolveCatalogWithBasicPrice,
  resolveDeliveredSummary,
  resolveDpCalculation,
  resolveEffectiveBasicUnitPrice,
  resolveInvoiceSummary,
  resolveItemPricing,
  resolveItemUnit,
  searchCatalogProducts,
  setAllItemsDeliveredInList,
  syncDateTextToToday,
  toggleItemDeliveredInList,
  upsertHistoryRecord,
} from './invoiceLogic';
import { parseCatalogRows, parseWorkbookSheets } from './catalogExcel';

test('createDefaultInvoice initializes date automatically to today and matches reference defaults', () => {
  const fixedNow = new Date(2026, 10, 17);
  const invFixed = createDefaultInvoice(fixedNow);
  assert.equal(invFixed.documentTitle, 'PROFORMA INVOICE');
  assert.equal(invFixed.dateText, 'Jember, 17 November 2026');
  assert.equal(invFixed.district, '');
  assert.equal(invFixed.creatorColor, DEFAULT_CREATOR_COLOR);
  assert.ok(CREATOR_COLOR_PRESETS.length >= 6);
  assert.equal(invFixed.recipientHeading, 'Kepada Yth.');
  assert.equal(invFixed.priceCode, 'AUTO');
  assert.equal(invFixed.subtotalLabel, 'HARGA NORMAL');
  assert.equal(invFixed.items.length, 1);
  assert.equal(invFixed.items[0].name, '');
  assert.equal(invFixed.totalLabel, 'TOTAL');
  assert.equal(invFixed.attentionTitle, 'PERHATIAN :');
  assert.equal(invFixed.attentionLines.length, 3);
  assert.equal(invFixed.attentionLines[1].boldPart, 'mohon tanda tangan Surat Jalan dan kembalikan ke supir');
  assert.equal(invFixed.signatureGreeting, 'Hormat Kami,');
  assert.equal(calculateInvoiceTotal(invFixed.items), 0);
  assert.equal(formatRupiahNumber(calculateInvoiceTotal(invFixed.items)), '-');

  const invToday = createDefaultInvoice();
  assert.equal(invToday.dateText, formatTodayPlaceDate('Jember', new Date()));
  assert.equal(syncDateTextToToday('Surabaya, 1 Januari 2024', fixedNow), 'Surabaya, 17 November 2026');
  assert.equal(syncDateTextToToday('', fixedNow), 'Jember, 17 November 2026');
});

test('ALLOWED_UNITS contains strictly KG, BTG, LBR, BOX, PCS', () => {
  assert.deepEqual([...ALLOWED_UNITS], ['KG', 'BTG', 'LBR', 'BOX', 'PCS']);
  assert.equal(normalizeAllowedUnit('kg'), 'KG');
  assert.equal(normalizeAllowedUnit('Batang'), 'BTG');
  assert.equal(normalizeAllowedUnit('lbr.'), 'LBR');
  assert.equal(normalizeAllowedUnit('box'), 'BOX');
  assert.equal(normalizeAllowedUnit('Pcs'), 'PCS');
  assert.equal(normalizeAllowedUnit('Sak'), '');
});

test('normalizePriceCode normalizes AUTO, 5, 10, 20, 40, TB and aliases', () => {
  assert.equal(normalizePriceCode(''), '');
  assert.equal(normalizePriceCode('auto'), 'AUTO');
  assert.equal(normalizePriceCode('otomatis'), 'AUTO');
  assert.equal(normalizePriceCode('5'), '5');
  assert.equal(normalizePriceCode('5jt'), '5');
  assert.equal(normalizePriceCode('10'), '10');
  assert.equal(normalizePriceCode('20'), '20');
  assert.equal(normalizePriceCode('40jt'), '40');
  assert.equal(normalizePriceCode('tb'), 'TB');
  assert.equal(normalizePriceCode('TB'), 'TB');
});

test('resolveAutoTierFromTotal triggers 5jt, 10jt, 20jt, and 40jt at exact thresholds', () => {
  assert.equal(resolveAutoTierFromTotal(0), '');
  assert.equal(resolveAutoTierFromTotal(4_999_999), '');
  assert.equal(resolveAutoTierFromTotal(5_000_000), '5');
  assert.equal(resolveAutoTierFromTotal(9_999_999), '5');
  assert.equal(resolveAutoTierFromTotal(10_000_000), '10');
  assert.equal(resolveAutoTierFromTotal(19_999_999), '10');
  assert.equal(resolveAutoTierFromTotal(20_000_000), '20');
  assert.equal(resolveAutoTierFromTotal(39_999_999), '20');
  assert.equal(resolveAutoTierFromTotal(40_000_000), '40');
  assert.equal(resolveAutoTierFromTotal(120_000_000), '40');
});

test('AUTO mode dynamically updates discount tier when normal subtotal crosses thresholds', () => {
  const catalog = createSampleCatalog();
  // Besi Beton: Katalog=78.000, 5jt=76.000, 10jt=74.500, 20jt=73.000, 40jt=71.000
  const makeRow = (qty: string) => ({
    id: 'auto-1',
    name: catalog[0].name,
    unit: catalog[0].unit,
    qty,
    price: '78000',
    tierPrices: catalog[0].tierPrices,
  });

  // 10 * 78.000 = 780.000 (< 5jt) -> Normal
  const sLow = resolveInvoiceSummary({ items: [makeRow('10')], priceCode: 'AUTO' }, catalog);
  assert.equal(sLow.effectiveCode, '');
  assert.equal(sLow.normalTotal, 780000);
  assert.equal(sLow.grandTotal, 780000);

  // 70 * 78.000 = 5.460.000 (>= 5jt, < 10jt) -> auto 5jt (70 * 76.000 = 5.320.000)
  const s5 = resolveInvoiceSummary({ items: [makeRow('70')], priceCode: 'AUTO' }, catalog);
  assert.equal(s5.effectiveCode, '5');
  assert.equal(s5.normalTotal, 5460000);
  assert.equal(s5.grandTotal, 5320000);

  // 130 * 78.000 = 10.140.000 (>= 10jt, < 20jt) -> auto 10jt (130 * 74.500 = 9.685.000)
  const s10 = resolveInvoiceSummary({ items: [makeRow('130')], priceCode: 'AUTO' }, catalog);
  assert.equal(s10.effectiveCode, '10');
  assert.equal(s10.normalTotal, 10140000);
  assert.equal(s10.grandTotal, 9685000);

  // 260 * 78.000 = 20.280.000 (>= 20jt, < 40jt) -> auto 20jt (260 * 73.000 = 18.980.000)
  const s20 = resolveInvoiceSummary({ items: [makeRow('260')], priceCode: 'AUTO' }, catalog);
  assert.equal(s20.effectiveCode, '20');
  assert.equal(s20.normalTotal, 20280000);
  assert.equal(s20.grandTotal, 18980000);

  // 520 * 78.000 = 40.560.000 (>= 40jt) -> auto 40jt (520 * 71.000 = 36.920.000)
  const s40 = resolveInvoiceSummary({ items: [makeRow('520')], priceCode: 'AUTO' }, catalog);
  assert.equal(s40.effectiveCode, '40');
  assert.equal(s40.normalTotal, 40560000);
  assert.equal(s40.grandTotal, 36920000);
});

test('resolveItemPricing & resolveInvoiceSummary display discounted prices on sheet for 5/10/20/40 and hide normal row on TB', () => {
  const catalog = createSampleCatalog();
  const item = {
    id: 'test-1',
    name: catalog[0].name,
    unit: catalog[0].unit,
    qty: '10',
    price: '78000',
    tierPrices: catalog[0].tierPrices,
  };

  // No discount -> HARGA NORMAL hidden
  const sNormal = resolveInvoiceSummary({ items: [item], priceCode: '' }, catalog);
  assert.equal(sNormal.showNormalRow, false);
  assert.equal(sNormal.normalTotal, 780000);
  assert.equal(sNormal.grandTotal, 780000);

  const sAutoNoDiscount = resolveInvoiceSummary({ items: [item], priceCode: 'AUTO' }, catalog);
  assert.equal(sAutoNoDiscount.effectiveCode, '');
  assert.equal(sAutoNoDiscount.showNormalRow, false);

  const manualNoTierItem = {
    id: 'manual-1',
    name: 'Barang Custom',
    unit: 'PCS' as const,
    qty: '100',
    price: '65000',
  };
  const sManualNoTier = resolveInvoiceSummary({ items: [manualNoTierItem], priceCode: '5' }, catalog);
  assert.equal(sManualNoTier.normalTotal, 6500000);
  assert.equal(sManualNoTier.grandTotal, 6500000);
  assert.equal(sManualNoTier.showNormalRow, false);

  const p5 = resolveItemPricing(item, '5', catalog);
  assert.equal(p5.sheetDisplayUnitPrice, 76000);
  assert.equal(p5.sheetDisplayLineTotal, 760000);
  assert.equal(p5.normalLineTotal, 780000);
  assert.equal(p5.tierLineTotal, 760000);
  const s5 = resolveInvoiceSummary({ items: [item], priceCode: '5' }, catalog);
  assert.equal(s5.showNormalRow, true);
  assert.equal(s5.normalTotal, 780000);
  assert.equal(s5.grandTotal, 760000);

  const p20 = resolveItemPricing(item, '20', catalog);
  assert.equal(p20.sheetDisplayUnitPrice, 73000);
  assert.equal(p20.sheetDisplayLineTotal, 730000);

  const pTB = resolveItemPricing(item, 'TB', catalog);
  assert.equal(pTB.sheetDisplayUnitPrice, 71000);
  assert.equal(pTB.sheetDisplayLineTotal, 710000);
  const sTB = resolveInvoiceSummary({ items: [item], priceCode: 'TB' }, catalog);
  assert.equal(sTB.showNormalRow, false);
  assert.equal(sTB.grandTotal, 710000);
});

test('parseWorkbookSheets merges satuan, katalog, 5jt, 10jt, 20jt, 40jt sheets accurately', () => {
  const result = parseWorkbookSheets([
    {
      sheetName: 'satuan',
      rows: [
        ['NAMA BARANG', 'SATUAN'],
        ['Besi Beton 10mm', 'btg'],
        ['Triplek 9mm', 'LBR'],
      ],
    },
    {
      sheetName: 'katalog',
      rows: [
        ['NO', 'NAMA BARANG', 'HARGA KATALOG'],
        [1, 'Besi Beton 10mm', 78000],
        [2, 'Triplek 9mm', 145000],
      ],
    },
    {
      sheetName: '5jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 76000],
        ['Triplek 9mm', 142000],
      ],
    },
    {
      sheetName: '10jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 74500],
        ['Triplek 9mm', 139000],
      ],
    },
    {
      sheetName: '20jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 73000],
        ['Triplek 9mm', 136000],
      ],
    },
    {
      sheetName: '40jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 71000],
        ['Triplek 9mm', 132000],
      ],
    },
  ]);

  assert.equal(result.products.length, 2);
  assert.equal(result.products[0].name, 'Besi Beton 10mm');
  assert.equal(result.products[0].unit, 'BTG');
  assert.equal(result.products[0].defaultPrice, '78000');
  assert.deepEqual(result.products[0].tierPrices, {
    '5': '76000',
    '10': '74500',
    '20': '73000',
    '40': '71000',
  });
});

test('parseCatalogRows parses single-sheet rows and preserves database units', () => {
  const rows = [
    ['NAMA BARANG', 'SATUAN', 'HARGA'],
    ['Besi Beton 10mm', 'btg', '72.000'],
    ['Paku 1kg', 'Kilo', 18000],
    ['', '', ''],
    ['Paku 30kg', 'dus', 495000],
    ['Produk Custom', 'LITER', '15000'],
  ];
  const result = parseCatalogRows(rows);
  assert.equal(result.products.length, 4);
  assert.equal(result.products[0].unit, 'BTG');
  assert.equal(result.products[0].defaultPrice, '72000');
  assert.equal(result.products[1].unit, 'KILO');
  assert.equal(result.products[2].unit, 'DUS');
  assert.equal(result.products[3].unit, 'LITER');
  assert.equal(result.invalidUnitCount, 0);
});

test('parseNumericInput and formatRupiahNumber handle Indonesian number formats', () => {
  assert.equal(parseNumericInput('1.500.000'), 1500000);
  assert.equal(parseNumericInput('Rp 250.000'), 250000);
  assert.equal(formatRupiahNumber(0), '-');
  assert.equal(formatRupiahNumber(1800000), '1.800.000');
});

test('line total and sample invoice auto-5jt totals compute accurately', () => {
  const sample = createSampleInvoice();
  // Normal (Katalog): 50*78000 + 20*145000 + 25*26000 + 10*52000 + 12*38000 = 8,426,000 (>= 5jt, < 10jt)
  // Auto selects 5jt: 50*76000 + 20*142000 + 25*25000 + 10*50000 + 12*36500
  // = 3,800,000 + 2,840,000 + 625,000 + 500,000 + 438,000 = 8,203,000
  assert.equal(calculateLineTotal(sample.items[0]), 3900000);
  assert.equal(calculateInvoiceSubtotal(sample.items), 8426000);
  const summary = resolveInvoiceSummary(sample);
  assert.equal(summary.effectiveCode, '5');
  assert.equal(summary.showNormalRow, true);
  assert.equal(summary.normalTotal, 8426000);
  assert.equal(summary.grandTotal, 8203000);
});

test('formatDistrictAddress, buildRecipientDisplayText, formatQtyDisplay, formatIndonesianDate, and buildInvoiceSummaryLabel', () => {
  assert.equal(formatQtyDisplay(''), '');
  assert.equal(formatQtyDisplay('10'), '10');
  assert.equal(formatLocationDate('Jember', '17 November 2026'), 'Jember, 17 November 2026');
  assert.equal(formatIndonesianDate(new Date(2026, 10, 17)), '17 November 2026');
  assert.equal(formatDistrictAddress(''), '');
  assert.equal(formatDistrictAddress('Sumbersari'), 'KEC. SUMBERSARI');
  assert.equal(formatDistrictAddress('Kec. Patrang'), 'KEC. PATRANG');
  assert.equal(formatDistrictAddress('Kecamatan Kaliwates'), 'KECAMATAN KALIWATES');
  assert.equal(buildRecipientDisplayText('', 'Patrang'), 'KEC. PATRANG');
  assert.equal(
    buildRecipientDisplayText('tb. sumber makmur', 'sumbersari'),
    'TB. SUMBER MAKMUR\nKEC. SUMBERSARI',
  );
  assert.equal(buildInvoiceSummaryLabel(createSampleInvoice()), 'TB. SUMBER MAKMUR');
});

test('commitItemToList and removeItemFromList handle 1-row entry bar commits and edits cleanly', () => {
  const initial = [createEmptyItem('1')];
  const step1 = commitItemToList(
    initial,
    { name: 'Paku 5cm', unit: 'KG', qty: '5', price: '22000' },
    null,
  );
  assert.equal(step1.length, 1);
  assert.equal(step1[0].name, 'Paku 5cm');

  const step2 = commitItemToList(
    step1,
    { name: 'Besi Beton', unit: 'BTG', qty: '10', price: '78000' },
    null,
  );
  assert.equal(step2.length, 2);
  assert.equal(step2[1].name, 'Besi Beton');

  // Edit first item in place
  const step3 = commitItemToList(
    step2,
    { name: 'Paku 5cm', unit: 'KG', qty: '8', price: '22000' },
    step1[0].id,
  );
  assert.equal(step3.length, 2);
  assert.equal(step3[0].qty, '8');

  // Removing all items leaves a clean empty placeholder row
  const step4 = removeItemFromList(removeItemFromList(step3, step3[0].id), step3[1].id);
  assert.equal(step4.length, 1);
  assert.equal(step4[0].name, '');
});

test('upsertHistoryRecord updates existing saved nota in place without creating duplicates', () => {
  const inv1 = createDefaultInvoice(new Date(2026, 10, 17));
  inv1.recipientDetails = 'Toko A';

  const initialRecords: HistoryRecordEntry[] = [];
  const first = upsertHistoryRecord(initialRecords, null, {
    savedAt: '2026-11-17T01:00:00Z',
    label: 'Toko A',
    total: 500000,
    data: inv1,
  });
  assert.equal(first.records.length, 1);

  const inv2 = { ...inv1, district: 'Patrang' };
  const updated = upsertHistoryRecord(first.records, first.savedId, {
    savedAt: '2026-11-17T02:00:00Z',
    label: 'Toko A',
    total: 750000,
    data: inv2,
  });
  assert.equal(updated.records.length, 1);
  assert.equal(updated.savedId, first.savedId);
  assert.equal(updated.records[0].total, 750000);
  assert.equal(updated.records[0].data.district, 'Patrang');
});

test('searchCatalogProducts finds partial multi-token queries like "besi 10" and "10 ulir"', () => {
  const customCatalog = [
    { id: 'c1', name: 'Besi Beton Polos 12mm x 12m', unit: 'BTG' as const, defaultPrice: '112000' },
    { id: 'c2', name: 'Besi Siku 100x100mm', unit: 'BTG' as const, defaultPrice: '450000' },
    { id: 'c3', name: 'Besi Beton Polos 10mm x 12m', unit: 'BTG' as const, defaultPrice: '78000' },
    { id: 'c4', name: 'Besi Beton 10 Ulir', unit: 'BTG' as const, defaultPrice: '84000' },
    { id: 'c5', name: 'Paku Beton 10cm', unit: 'KG' as const, defaultPrice: '24000' },
  ];

  const matchBesi10 = searchCatalogProducts(customCatalog, 'besi 10');
  const namesBesi10 = matchBesi10.map((p) => p.name);
  assert.ok(namesBesi10.includes('Besi Beton Polos 10mm x 12m'));
  assert.ok(namesBesi10.includes('Besi Beton 10 Ulir'));
  assert.equal(namesBesi10.includes('Besi Beton Polos 12mm x 12m'), false);
  assert.equal(namesBesi10.includes('Paku Beton 10cm'), false);
  // Exact/10mm matches should rank ahead of 100x100mm
  assert.ok(namesBesi10.indexOf('Besi Beton 10 Ulir') < namesBesi10.indexOf('Besi Siku 100x100mm'));
  assert.ok(
    namesBesi10.indexOf('Besi Beton Polos 10mm x 12m') < namesBesi10.indexOf('Besi Siku 100x100mm'),
  );

  // Out-of-order / suffix keywords: "10 ulir" or "ulir 10"
  const match10Ulir = searchCatalogProducts(customCatalog, '10 ulir');
  assert.deepEqual(
    match10Ulir.map((p) => p.name),
    ['Besi Beton 10 Ulir'],
  );
  const matchUlir10 = searchCatalogProducts(customCatalog, 'ulir 10');
  assert.deepEqual(
    matchUlir10.map((p) => p.name),
    ['Besi Beton 10 Ulir'],
  );

  // Joined alphanumeric fallback: "besi10"
  const matchJoined = searchCatalogProducts(customCatalog, 'besi10');
  assert.ok(matchJoined.some((p) => p.name === 'Besi Beton Polos 10mm x 12m'));
  assert.ok(matchJoined.some((p) => p.name === 'Besi Beton 10 Ulir'));

  // Default sample catalog also returns both Polos 10 & Ulir 10 when searching "besi 10"
  const sampleMatches = searchCatalogProducts(createSampleCatalog(), 'besi 10');
  assert.deepEqual(
    sampleMatches.map((p) => p.name),
    ['Besi Beton Polos 10mm x 12m', 'Besi Beton Ulir 10mm x 12m'],
  );
});

test('finalizeInvoiceToHistory saves nota to history, updates edited history in place, and resets active nota', () => {
  const now = new Date(2026, 10, 17);
  const blank = createDefaultInvoice(now);
  assert.equal(hasInvoiceContent(blank), false);

  // Blank invoice resets cleanly without cluttering history
  const blankFinalize = finalizeInvoiceToHistory([], null, blank, 0, now);
  assert.equal(blankFinalize.records.length, 0);
  assert.equal(blankFinalize.nextEditingHistoryId, null);

  // Filled invoice with custom creatorColor saves to history and resets while keeping creatorColor
  const filled = createDefaultInvoice(now, '#dc2626');
  assert.equal(filled.creatorColor, '#dc2626');
  filled.recipientDetails = 'TB. Sukses Makmur';
  filled.district = 'Patrang';
  filled.items = commitItemToList(filled.items, {
    name: 'Besi Beton Polos 10mm x 12m',
    unit: 'BTG',
    qty: '5',
    price: '78000',
  });
  assert.equal(hasInvoiceContent(filled), true);

  const step1 = finalizeInvoiceToHistory([], null, filled, 390000, now);
  assert.equal(step1.records.length, 1);
  assert.equal(step1.records[0].label, 'TB. Sukses Makmur');
  assert.equal(step1.records[0].total, 390000);
  assert.equal(step1.nextEditingHistoryId, null);
  assert.equal(hasInvoiceContent(step1.nextInvoice), false);
  assert.equal(step1.nextInvoice.creatorColor, '#dc2626');
  assert.notEqual(step1.nextInvoice.id, filled.id);

  // Editing an existing history nota and finishing updates it in place (no duplicate) and preserves color
  const edited = { ...filled, district: 'Sumbersari', creatorColor: '#16a34a' };
  const step2 = finalizeInvoiceToHistory(step1.records, step1.savedId, edited, 450000, now);
  assert.equal(step2.records.length, 1);
  assert.equal(step2.records[0].id, step1.savedId);
  assert.equal(step2.records[0].data.district, 'Sumbersari');
  assert.equal(step2.records[0].total, 450000);
  assert.equal(step2.nextEditingHistoryId, null);
  assert.equal(hasInvoiceContent(step2.nextInvoice), false);
  assert.equal(step2.nextInvoice.creatorColor, '#16a34a');
});

test('parseWorkbookSheets never misreads leading No column as Rp 1 price', () => {
  const result = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NO', 'NAMA BARANG', 'NOMINAL'],
        [1, 'KANAL C 75 X 75 KENCANA', 95000],
        [2, 'KANAL C 80 X 75 KENCANA', 102000],
      ],
    },
  ]);
  assert.equal(result.products.length, 2);
  assert.equal(result.products[0].defaultPrice, '95000');
  assert.equal(result.products[1].defaultPrice, '102000');

  const noNominalHeader = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NO', 'NAMA BARANG', 'LIST'],
        [1, 'KANAL C 75 X 75 KENCANA', 95000],
      ],
    },
  ]);
  assert.equal(noNominalHeader.products[0].defaultPrice, '95000');
});

test('isRecipientNameValid enforces non-empty recipient name and notification mentions /tanya di WA', () => {
  assert.equal(isRecipientNameValid({ recipientDetails: '' }), false);
  assert.equal(isRecipientNameValid({ recipientDetails: '   \n  ' }), false);
  assert.equal(isRecipientNameValid({ recipientDetails: 'TB. MAJU JAYA' }), true);
  assert.match(REQUIRED_RECIPIENT_NAME_NOTIFICATION, /\/tanya di wa/i);
});

test('resolveItemPricing respects manual price override even when catalog item has tier prices', () => {
  const catalog = createSampleCatalog();
  const manualItem = {
    id: 'manual-override-1',
    name: catalog[0].name,
    unit: catalog[0].unit,
    qty: '100',
    price: '82500',
    isManualPrice: true,
  };

  const p5 = resolveItemPricing(manualItem, '5', catalog);
  assert.equal(p5.normalUnitPrice, 82500);
  assert.equal(p5.sheetDisplayUnitPrice, 82500);
  assert.equal(p5.sheetDisplayLineTotal, 8250000);

  const pTB = resolveItemPricing(manualItem, 'TB', catalog);
  assert.equal(pTB.sheetDisplayUnitPrice, 82500);

  const s5 = resolveInvoiceSummary({ items: [manualItem], priceCode: '5' }, catalog);
  assert.equal(s5.grandTotal, 8250000);
  assert.equal(s5.showNormalRow, false);
});

test('PPN mode filters catalog to PPN-only items when active and hides PPN items when inactive', () => {
  const mixedCatalog = [
    {
      id: 'reg-1',
      name: 'Besi Beton 10mm',
      unit: 'BTG' as const,
      defaultPrice: '78000',
      tierPrices: { '5': '76000', '10': '74500' },
    },
    {
      id: 'ppn-1',
      name: 'Besi Beton 10mm PPN',
      unit: 'BTG' as const,
      defaultPrice: '86580',
      tierPrices: { '5': '84360', '10': '82695', '40': '78810' },
      isPpn: true,
    },
    {
      id: 'dual-1',
      name: 'Kawat Bendrat',
      unit: 'KG' as const,
      defaultPrice: '26000',
      tierPrices: { '5': '25000' },
      ppnDefaultPrice: '28860',
      ppnTierPrices: { '5': '27750', '40': '25530' },
    },
  ];

  const nonPpnList = getCatalogProductsForMode(mixedCatalog, false);
  assert.deepEqual(
    nonPpnList.map((p) => p.name),
    ['Besi Beton 10mm', 'Kawat Bendrat'],
  );
  assert.equal(nonPpnList[1].defaultPrice, '26000');

  const ppnList = getCatalogProductsForMode(mixedCatalog, true);
  assert.deepEqual(
    ppnList.map((p) => p.name),
    ['Besi Beton 10mm PPN', 'Kawat Bendrat'],
  );
  assert.equal(ppnList[0].defaultPrice, '86580');
  assert.equal(ppnList[1].defaultPrice, '28860');
  assert.deepEqual(ppnList[1].tierPrices, { '5': '27750', '40': '25530' });

  const ppnSummary5 = resolveInvoiceSummary(
    {
      isPpnMode: true,
      priceCode: '',
      ppnPriceCode: '5',
      items: [
        {
          id: 'row-1',
          name: 'Besi Beton 10mm PPN',
          unit: 'BTG',
          qty: '10',
          price: '86580',
        },
      ],
    },
    mixedCatalog,
  );
  assert.equal(ppnSummary5.effectiveCode, '5');
  assert.equal(ppnSummary5.normalTotal, 865800);
  assert.equal(ppnSummary5.grandTotal, 843600);
  assert.equal(ppnSummary5.showNormalRow, true);

  const ppnSummaryAuto = resolveInvoiceSummary(
    {
      isPpnMode: true,
      priceCode: '',
      ppnPriceCode: 'AUTO',
      items: [
        {
          id: 'row-2',
          name: 'Besi Beton 10mm PPN',
          unit: 'BTG',
          qty: '100',
          price: '',
        },
      ],
    },
    mixedCatalog,
  );
  assert.equal(ppnSummaryAuto.effectiveCode, '5');
  assert.equal(ppnSummaryAuto.normalTotal, 8658000);
  assert.equal(ppnSummaryAuto.grandTotal, 8436000);

  const ppnSummaryTB = resolveInvoiceSummary(
    {
      isPpnMode: true,
      priceCode: '5',
      ppnPriceCode: 'TB',
      items: [
        {
          id: 'row-3',
          name: 'Kawat Bendrat',
          unit: 'KG',
          qty: '10',
          price: '',
        },
      ],
    },
    mixedCatalog,
  );
  assert.equal(ppnSummaryTB.effectiveCode, 'TB');
  assert.equal(ppnSummaryTB.showNormalRow, false);
  assert.equal(ppnSummaryTB.grandTotal, 255300);
});

test('parseWorkbookSheets keeps PPN tabs and PPN-named items separated from non-PPN catalog prices', () => {
  const result = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 78000],
        ['Besi Beton 10mm PPN', 86580],
      ],
    },
    {
      sheetName: '5jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 76000],
      ],
    },
    {
      sheetName: 'katalog ppn',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 86580],
        ['Kanal C PPN Tab', 111000],
      ],
    },
    {
      sheetName: 'ppn 5jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Besi Beton 10mm', 84360],
        ['Kanal C PPN Tab', 108000],
      ],
    },
  ]);

  const besiNonPpnList = getCatalogProductsForMode(result.products, false);
  assert.deepEqual(
    besiNonPpnList.map((p) => p.name),
    ['Besi Beton 10mm'],
  );
  assert.equal(besiNonPpnList[0].defaultPrice, '78000');
  assert.equal(besiNonPpnList[0].tierPrices?.['5'], '76000');

  const ppnList = getCatalogProductsForMode(result.products, true);
  assert.deepEqual(
    ppnList.map((p) => p.name),
    ['Besi Beton 10mm', 'Besi Beton 10mm PPN', 'Kanal C PPN Tab'],
  );
  assert.equal(ppnList[0].defaultPrice, '86580');
  assert.equal(ppnList[0].tierPrices?.['5'], '84360');
  assert.equal(ppnList[1].defaultPrice, '86580');
  assert.equal(ppnList[2].defaultPrice, '111000');
  assert.equal(ppnList[2].tierPrices?.['5'], '108000');
});

test('satuan follows database automatically (e.g. Paku 1kg -> KILO, Paku 30kg -> DUS)', () => {
  assert.equal(normalizeDatabaseUnit('kilo'), 'KILO');
  assert.equal(normalizeDatabaseUnit('Dus'), 'DUS');
  assert.equal(normalizeDatabaseUnit('18000'), '');

  const parsed = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Paku 1kg', 18000],
        ['Paku 30kg', 495000],
      ],
    },
    {
      sheetName: 'satuan',
      rows: [
        ['NAMA BARANG', 'SATUAN'],
        ['Paku 1kg', 'KILO'],
        ['Paku 30kg', 'DUS'],
      ],
    },
  ]);

  assert.equal(parsed.products.length, 2);
  assert.equal(parsed.products[0].unit, 'KILO');
  assert.equal(parsed.products[1].unit, 'DUS');

  assert.equal(
    resolveItemUnit({ name: 'Paku 1kg', unit: '' }, parsed.products),
    'KILO',
  );
  assert.equal(
    resolveItemUnit({ name: 'Paku 30kg', unit: '' }, parsed.products),
    'DUS',
  );
});

test('parseWorkbookSheets keeps exact 40jt and TB prices and never overwrites them with PPN, diskon, or 40% columns', () => {
  const parsed = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NO', 'NAMA BARANG', 'HARGA KATALOG'],
        [1, 'Besi Beton 10mm', 'Rp 114.000,-'],
        [2, 'Seng Gelombang', '114,000'],
      ],
    },
    {
      sheetName: '40jt / TB',
      rows: [
        ['DAFTAR HARGA KHUSUS 40 JT & TB'],
        ['NO', 'NAMA BARANG', 'DISKON 40JT', 'PPN', 'HARGA 40JT / TB'],
        [1, 'Besi Beton 10mm', 11400, 11400, 95000],
        [2, 'Seng Gelombang', '11.400', '11.400', '98.500,-'],
      ],
    },
    {
      sheetName: 'rekap diskon',
      rows: [
        ['NAMA BARANG', '40%', 'NO 40', 'PPN'],
        ['Besi Beton 10mm', 11400, 40, 11400],
      ],
    },
  ]);

  assert.equal(parsed.products.length, 2);
  assert.equal(parsed.products[0].defaultPrice, '114000');
  assert.equal(parsed.products[0].tierPrices?.['40'], '95000');
  assert.equal(parsed.products[1].defaultPrice, '114000');
  assert.equal(parsed.products[1].tierPrices?.['40'], '98500');

  const tbSheet = parseWorkbookSheets([
    {
      sheetName: 'Harga TB',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['Paku 30kg', 440000],
      ],
    },
  ]);
  assert.equal(tbSheet.products[0].tierPrices?.['40'], '440000');
});

test('parseNumericInput parses Indonesian and English thousands plus trailing comma-dash suffixes accurately', () => {
  assert.equal(parseNumericInput('Rp 114.000,-'), 114000);
  assert.equal(parseNumericInput('114,000'), 114000);
  assert.equal(parseNumericInput('11,400'), 11400);
  assert.equal(parseNumericInput('11.400'), 11400);
  assert.equal(parseNumericInput('10,5'), 10.5);
});

test('resolveItemPricing and resolveInvoiceSummary use live catalog 40jt/TB prices even if item snapshot held stale 11400', () => {
  const catalog = [
    {
      id: 'b1',
      name: 'Besi Beton 10mm',
      unit: 'BTG',
      defaultPrice: '114000',
      tierPrices: { '5': '110000', '10': '106000', '20': '101000', '40': '95000' },
    },
  ];
  const staleItem = {
    id: 'row-stale',
    name: 'Besi Beton 10mm',
    unit: 'BTG',
    qty: '10',
    price: '114000',
    tierPrices: { '40': '11400' },
  };

  const p40 = resolveItemPricing(staleItem, '40', catalog);
  assert.equal(p40.sheetDisplayUnitPrice, 95000);
  assert.equal(p40.sheetDisplayLineTotal, 950000);

  const pTB = resolveItemPricing(staleItem, 'TB', catalog);
  assert.equal(pTB.sheetDisplayUnitPrice, 95000);
  assert.equal(pTB.sheetDisplayLineTotal, 950000);

  const s40 = resolveInvoiceSummary({ items: [staleItem], priceCode: '40' }, catalog);
  assert.equal(s40.showNormalRow, true);
  assert.equal(s40.normalTotal, 1140000);
  assert.equal(s40.grandTotal, 950000);

  const sTB = resolveInvoiceSummary({ items: [staleItem], priceCode: 'TB' }, catalog);
  assert.equal(sTB.showNormalRow, false);
  assert.equal(sTB.grandTotal, 950000);
});

test('parseWorkbookSheets strictly matches active database/katalog items and excludes satuan-only, tier-only leftovers, and unpriced rows (e.g. TS280)', () => {
  const parsed = parseWorkbookSheets([
    {
      sheetName: 'satuan',
      rows: [
        ['NAMA BARANG', 'SATUAN'],
        ['BESI BETON ULIR 13 MM X 12M SNI TS280', 'BTG'],
        ['BESI BETON ULIR 13 MM X 12M SNI TS420', 'BTG'],
        ['BESI BETON ULIR 13 MM X 12M SNI', 'BTG'],
      ],
    },
    {
      sheetName: 'database',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['BESI BETON ULIR 13 MM X 12M SNI TS420', 112000],
        ['BESI BETON ULIR 13 MM X 12M SNI', 109000],
        ['ITEM KOSONG TANPA HARGA', ''],
      ],
    },
    {
      sheetName: '5jt',
      rows: [
        ['NAMA BARANG', 'HARGA'],
        ['BESI BETON ULIR 13 MM X 12M SNI TS280', 105000],
        ['BESI BETON ULIR 13 MM X 12M SNI TS420', 110000],
      ],
    },
  ]);

  assert.deepEqual(
    parsed.products.map((p) => p.name),
    ['BESI BETON ULIR 13 MM X 12M SNI TS420', 'BESI BETON ULIR 13 MM X 12M SNI'],
  );
  assert.equal(parsed.products[0].tierPrices?.['5'], '110000');
});

test('resolveInvoiceSummary computes discountTotal as normalTotal minus grandTotal when discounted and 0 otherwise', () => {
  const catalog = createSampleCatalog();
  const discounted = resolveInvoiceSummary(
    {
      items: [{ id: 'd1', name: catalog[0].name, unit: 'BTG', qty: '100', price: '78000' }],
      priceCode: 'AUTO',
    },
    catalog,
  );
  assert.equal(discounted.showNormalRow, true);
  assert.equal(discounted.normalTotal, 7800000);
  assert.equal(discounted.grandTotal, 7600000);
  assert.equal(discounted.discountTotal, 200000);

  const normalOnly = resolveInvoiceSummary(
    {
      items: [{ id: 'd2', name: catalog[0].name, unit: 'BTG', qty: '10', price: '78000' }],
      priceCode: 'AUTO',
    },
    catalog,
  );
  assert.equal(normalOnly.showNormalRow, false);
  assert.equal(normalOnly.discountTotal, 0);

  const tbMode = resolveInvoiceSummary(
    {
      items: [{ id: 'd3', name: catalog[0].name, unit: 'BTG', qty: '100', price: '78000' }],
      priceCode: 'TB',
    },
    catalog,
  );
  assert.equal(tbMode.showNormalRow, false);
  assert.equal(tbMode.discountTotal, 0);
});

test('resolveDpCalculation computes remaining balance, full payment, overpayment, and formatted Indonesian inputs accurately', () => {
  const emptyDp = resolveDpCalculation(8203000, '');
  assert.equal(emptyDp.dpAmount, 0);
  assert.equal(emptyDp.remaining, 8203000);
  assert.equal(emptyDp.overpayment, 0);
  assert.equal(emptyDp.isPaidOff, false);

  const partialDp = resolveDpCalculation(8203000, '2000000');
  assert.equal(partialDp.dpAmount, 2000000);
  assert.equal(partialDp.remaining, 6203000);
  assert.equal(partialDp.overpayment, 0);
  assert.equal(partialDp.isPaidOff, false);

  const formattedDp = resolveDpCalculation(8203000, 'Rp 2.500.000');
  assert.equal(formattedDp.dpAmount, 2500000);
  assert.equal(formattedDp.remaining, 5703000);
  assert.equal(formattedDp.isPaidOff, false);

  const exactDp = resolveDpCalculation(8203000, '8.203.000');
  assert.equal(exactDp.dpAmount, 8203000);
  assert.equal(exactDp.remaining, 0);
  assert.equal(exactDp.overpayment, 0);
  assert.equal(exactDp.isPaidOff, true);

  const overDp = resolveDpCalculation(8203000, '9000000');
  assert.equal(overDp.dpAmount, 9000000);
  assert.equal(overDp.remaining, 0);
  assert.equal(overDp.overpayment, 797000);
  assert.equal(overDp.isPaidOff, true);

  const zeroTotal = resolveDpCalculation(0, '500000');
  assert.equal(zeroTotal.dpAmount, 500000);
  assert.equal(zeroTotal.remaining, 0);
  assert.equal(zeroTotal.isPaidOff, false);
});

test('toggleItemDeliveredInList, setAllItemsDeliveredInList, and resolveDeliveredSummary compute delivered & undelivered totals accurately', () => {
  const sample = createSampleInvoice();
  // Sample has 5 items under Auto 5jt tier:
  // item 0: 50*76000 = 3,800,000
  // item 1: 20*142000 = 2,840,000
  // item 2: 25*25000 = 625,000
  // item 3: 10*50000 = 500,000
  // item 4: 12*36500 = 438,000
  // Total = 8,203,000
  const initialSummary = resolveDeliveredSummary(sample);
  assert.equal(initialSummary.totalCount, 5);
  assert.equal(initialSummary.deliveredCount, 0);
  assert.equal(initialSummary.undeliveredCount, 5);
  assert.equal(initialSummary.deliveredTotal, 0);
  assert.equal(initialSummary.undeliveredTotal, 8203000);
  assert.equal(initialSummary.allDelivered, false);

  const afterTwoChecked = toggleItemDeliveredInList(
    toggleItemDeliveredInList(sample.items, sample.items[0].id),
    sample.items[2].id,
  );
  const partialSummary = resolveDeliveredSummary({ ...sample, items: afterTwoChecked });
  assert.equal(partialSummary.deliveredCount, 2);
  assert.equal(partialSummary.undeliveredCount, 3);
  assert.equal(partialSummary.deliveredTotal, 4425000);
  assert.equal(partialSummary.undeliveredTotal, 3778000);
  assert.equal(partialSummary.allDelivered, false);

  // Unchecking item 0 leaves only item 2
  const afterUncheckFirst = toggleItemDeliveredInList(afterTwoChecked, sample.items[0].id);
  const oneSummary = resolveDeliveredSummary({ ...sample, items: afterUncheckFirst });
  assert.equal(oneSummary.deliveredCount, 1);
  assert.equal(oneSummary.deliveredTotal, 625000);
  assert.equal(oneSummary.undeliveredTotal, 7578000);

  // Select all & clear all
  const allChecked = setAllItemsDeliveredInList(afterUncheckFirst, true);
  const fullSummary = resolveDeliveredSummary({ ...sample, items: allChecked });
  assert.equal(fullSummary.deliveredCount, 5);
  assert.equal(fullSummary.undeliveredCount, 0);
  assert.equal(fullSummary.deliveredTotal, 8203000);
  assert.equal(fullSummary.undeliveredTotal, 0);
  assert.equal(fullSummary.allDelivered, true);

  const allCleared = setAllItemsDeliveredInList(allChecked, false);
  const clearedSummary = resolveDeliveredSummary({ ...sample, items: allCleared });
  assert.equal(clearedSummary.deliveredCount, 0);
  assert.equal(clearedSummary.deliveredTotal, 0);
  assert.equal(clearedSummary.undeliveredTotal, 8203000);
  assert.equal(clearedSummary.allDelivered, false);
});

test('calculateBasicBesiPrice matches (Basic + Rumus Tambahan) * Berat rounded to nearest integer', () => {
  assert.equal(DEFAULT_BASIC_BESI_RULES.length, 14);
  // At Basic = 0, reference spreadsheet baseline outputs match
  assert.equal(calculateBasicBesiPrice(0, 600, 2.4), 1440);
  assert.equal(calculateBasicBesiPrice(0, 100, 4.27), 427);
  assert.equal(calculateBasicBesiPrice(0, 0, 6.81), 0);
  assert.equal(calculateBasicBesiPrice(0, 50, 18.9), 945);
  assert.equal(calculateBasicBesiPrice(0, 50, 26.7), 1335);

  // Positive Basic prices & rounding
  assert.equal(calculateBasicBesiPrice(11000, 600, 2.4), 27840);
  assert.equal(calculateBasicBesiPrice(11000, 100, 4.27), 47397);
  assert.equal(calculateBasicBesiPrice(11000, 0, 6.81), 74910);
  assert.equal(calculateBasicBesiPrice(10123, 0, 6.81), 68938); // 68937.63 -> 68938
  assert.equal(calculateBasicBesiPrice(11000, 50, 18.9), 208845);
});

test('findBasicBesiRule matches exact, sample, and TS420 Besi Beton variants while rejecting non-rebar items', () => {
  const polos6 = findBasicBesiRule('BESI BETON POLOS 6MM X 12M SNI');
  assert.deepEqual(polos6, { extra: 600, weight: 2.4 });

  const polos10Sample = findBasicBesiRule('Besi Beton Polos 10mm x 12m');
  assert.deepEqual(polos10Sample, { extra: 0, weight: 6.81 });

  const ulir16Std = findBasicBesiRule('BESI BETON ULIR 16MM X 12M SNI');
  assert.deepEqual(ulir16Std, { extra: 0, weight: 18 });

  const ulir16Ts420 = findBasicBesiRule('BESI BETON ULIR 16MM X 12M SNI TS420');
  assert.deepEqual(ulir16Ts420, { extra: 50, weight: 18.9 });

  assert.equal(findBasicBesiRule('Besi Hollow 4x4'), undefined);
  assert.equal(findBasicBesiRule('Kawat Bendrat Roll'), undefined);
  assert.equal(findBasicBesiRule('Triplek Meranti 9mm (122 x 244)'), undefined);
});

test('resolveItemPricing, resolveInvoiceSummary, and resolveCatalogWithBasicPrice dynamically adjust Besi prices and revert to database prices when Basic is cleared', () => {
  const catalog = createSampleCatalog();
  const sample = createSampleInvoice();

  // Active Basic = 11000 -> Besi Beton Polos 10mm (50 qty) becomes 11000 * 6.81 = 74910 -> 3,745,500
  // Other 4 non-Besi items remain on 5jt tier (2,840,000 + 625,000 + 500,000 + 438,000 = 4,403,000)
  // Grand total = 3,745,500 + 4,403,000 = 8,148,500
  const withBasic = { ...sample, basicPrice: '11000' };
  const besiPricing = resolveItemPricing(sample.items[0], '5', catalog, { basicPrice: '11000' });
  assert.equal(besiPricing.sheetDisplayUnitPrice, 74910);
  assert.equal(besiPricing.sheetDisplayLineTotal, 3745500);

  const nonBesiPricing = resolveItemPricing(sample.items[1], '5', catalog, { basicPrice: '11000' });
  assert.equal(nonBesiPricing.sheetDisplayUnitPrice, 142000);

  const summaryWithBasic = resolveInvoiceSummary(withBasic, catalog);
  assert.equal(summaryWithBasic.grandTotal, 8148500);

  // Manual price override on Besi item is preserved even when Basic is active
  const manualBesi = { ...sample.items[0], price: '80000', isManualPrice: true };
  assert.equal(
    resolveItemPricing(manualBesi, '5', catalog, { basicPrice: '11000' }).sheetDisplayUnitPrice,
    80000,
  );
  assert.equal(
    resolveEffectiveBasicUnitPrice(sample.items[0].name, '11.000', catalog[0]),
    74910,
  );

  // Catalog projection updates Besi items only and leaves non-Besi intact
  const projectedCatalog = resolveCatalogWithBasicPrice(catalog, '11000');
  assert.equal(projectedCatalog[0].defaultPrice, '74910');
  assert.equal(projectedCatalog[1].defaultPrice, '145000');
  assert.equal(projectedCatalog[1].tierPrices?.['5'], '142000');

  // Clearing Basic reverts Besi Beton Polos 10mm back to original DB prices (78000 normal / 76000 5jt)
  const revertedPricing = resolveItemPricing(sample.items[0], '5', catalog, { basicPrice: '' });
  assert.equal(revertedPricing.normalUnitPrice, 78000);
  assert.equal(revertedPricing.sheetDisplayUnitPrice, 76000);

  const summaryCleared = resolveInvoiceSummary({ ...sample, basicPrice: '' }, catalog);
  assert.equal(summaryCleared.grandTotal, 8203000);
});

test('parseWorkbookSheets extracts rumus tambahan & berat into basicFormula without mistaking hasil/weight as selling price', () => {
  const parsed = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NAMA BARANG', 'SATUAN', 'HARGA KATALOG', 'RUMUS TAMBAHAN', 'BERAT', 'BASIC', 'HASIL'],
        ['BESI BETON POLOS 6MM X 12M SNI', 'BTG', 31000, 600, 2.4, 0, 1440],
        ['BESI BETON POLOS 8MM X 12M SNI', 'BTG', 49000, 100, 4.27, 0, 427],
      ],
    },
  ]);

  assert.equal(parsed.products.length, 2);
  assert.equal(parsed.products[0].defaultPrice, '31000');
  assert.deepEqual(parsed.products[0].basicFormula, { extra: 600, weight: 2.4 });
  assert.equal(parsed.products[1].defaultPrice, '49000');
  assert.deepEqual(parsed.products[1].basicFormula, { extra: 100, weight: 4.27 });
});

test('parseWorkbookSheets parses dedicated sheet CUSTOM strictly for Harga Basic rules without polluting products or units', () => {
  const parsed = parseWorkbookSheets([
    {
      sheetName: 'CUSTOM',
      rows: [
        ['', 'Rumus Tambahan', 'Berat', 'Basic', 'Hasil'],
        ['BESI BETON POLOS 6MM X 12M SNI', 600, 2.4, '', 1440],
        ['BESI BETON POLOS 8MM X 12M SNI', 100, 4.27, '', 427],
        ['BESI BETON POLOS 10MM X 12M SNI', '', 6.81, '', 0],
        ['BESI BETON ULIR 19MM X 12M SNI TS420', 50, 26.7, '', 1335],
      ],
    },
    {
      sheetName: 'katalog',
      rows: [
        ['NAMA BARANG', 'SATUAN', 'HARGA'],
        ['BESI BETON POLOS 6MM X 12M SNI', 'BTG', 31000],
        ['BESI BETON POLOS 10MM X 12M SNI', 'BTG', 78000],
      ],
    },
  ]);

  assert.equal(parsed.hasCustomBasicSheet, true);
  assert.equal(parsed.sheetBasicPrice, undefined);
  assert.equal(parsed.invalidUnitCount, 0);
  assert.equal(parsed.products.length, 2);
  assert.deepEqual(parsed.products[0].basicFormula, { extra: 600, weight: 2.4 });
  assert.deepEqual(parsed.products[1].basicFormula, { extra: 0, weight: 6.81 });
  assert.equal(parsed.basicRules.length, 4);
  assert.deepEqual(parsed.basicRules[0], {
    id: 'sheet-besi-1',
    name: 'BESI BETON POLOS 6MM X 12M SNI',
    rumusTambahan: 600,
    berat: 2.4,
  });
  assert.deepEqual(parsed.basicRules[3], {
    id: 'sheet-besi-4',
    name: 'BESI BETON ULIR 19MM X 12M SNI TS420',
    rumusTambahan: 50,
    berat: 26.7,
  });

  // When Basic column in sheet CUSTOM is filled (e.g. 11500), sheetBasicPrice is extracted too
  const withBasicFilled = parseWorkbookSheets([
    {
      sheetName: 'CUSTOM',
      rows: [
        ['NAMA BARANG', 'Rumus Tambahan', 'Berat', 'Basic', 'Hasil'],
        ['BESI BETON POLOS 6MM X 12M SNI', 600, 2.4, 11500, 29040],
      ],
    },
  ]);
  assert.equal(withBasicFilled.hasCustomBasicSheet, true);
  assert.equal(withBasicFilled.products.length, 0);
  assert.equal(withBasicFilled.basicRules.length, 1);
  assert.equal(withBasicFilled.sheetBasicPrice, '11500');
});

test('manualPrice overrides selling price without changing Harga Katalog so discount equals Harga Katalog minus Harga Manual', () => {
  const spandekCatalog: CatalogProduct[] = [
    {
      id: 'spandek-1',
      name: 'SPANDEK PASIR MERAH 0.3 - 6M',
      unit: 'LBR',
      defaultPrice: '294600',
      tierPrices: { '5': '291000', '10': '289200', '20': '286000', '40': '282000' },
    },
  ];

  // Entering manualPrice = 280000 keeps catalog price 294600 as HARGA NORMAL
  // Discount = (294600 - 280000) * 37 = 540200, TOTAL = 280000 * 37 = 10360000
  const itemWithManual: InvoiceItem = {
    id: 'sp-item-1',
    name: 'SPANDEK PASIR MERAH 0.3 - 6M',
    unit: 'LBR',
    qty: '37',
    price: '294600',
    manualPrice: '280000',
    tierPrices: spandekCatalog[0].tierPrices,
  };

  const resolved = resolveItemPricing(itemWithManual, '10', spandekCatalog);
  assert.equal(resolved.normalUnitPrice, 294600);
  assert.equal(resolved.tierUnitPrice, 280000);
  assert.equal(resolved.sheetDisplayUnitPrice, 280000);
  assert.equal(resolved.normalLineTotal, 10900200);
  assert.equal(resolved.tierLineTotal, 10360000);

  const summary10jt = resolveInvoiceSummary(
    { items: [itemWithManual], priceCode: '10' },
    spandekCatalog,
  );
  assert.equal(summary10jt.showNormalRow, true);
  assert.equal(summary10jt.normalTotal, 10900200);
  assert.equal(summary10jt.discountTotal, 540200);
  assert.equal(summary10jt.grandTotal, 10360000);

  // Even on small orders (< 5jt) or Normal mode, manual discount row is shown clearly
  const smallManualItem: InvoiceItem = {
    ...itemWithManual,
    qty: '2',
  };
  const summaryNormal = resolveInvoiceSummary(
    { items: [smallManualItem], priceCode: 'AUTO' },
    spandekCatalog,
  );
  assert.equal(summaryNormal.effectiveCode, '');
  assert.equal(summaryNormal.showNormalRow, true);
  assert.equal(summaryNormal.normalTotal, 589200);
  assert.equal(summaryNormal.discountTotal, 29200);
  assert.equal(summaryNormal.grandTotal, 560000);

  // Clearing manualPrice via commitItemToList restores catalog & tier pricing cleanly
  const clearedList = commitItemToList(
    [itemWithManual],
    {
      name: itemWithManual.name,
      unit: itemWithManual.unit,
      qty: itemWithManual.qty,
      price: itemWithManual.price,
      manualPrice: '',
      tierPrices: itemWithManual.tierPrices,
    },
    itemWithManual.id,
  );
  assert.equal('manualPrice' in clearedList[0], false);
  const restoredSummary = resolveInvoiceSummary(
    { items: clearedList, priceCode: '10' },
    spandekCatalog,
  );
  assert.equal(restoredSummary.normalTotal, 10900200);
  assert.equal(restoredSummary.grandTotal, 37 * 289200);
  assert.equal(restoredSummary.discountTotal, 10900200 - 37 * 289200);

  // Works alongside active Harga Basic Besi (Basic normal price minus manualPrice)
  const catalog = createSampleCatalog();
  const besiManual: InvoiceItem = {
    id: 'besi-manual-1',
    name: catalog[0].name,
    unit: 'BTG',
    qty: '10',
    price: catalog[0].defaultPrice ?? '',
    manualPrice: '72000',
    tierPrices: catalog[0].tierPrices,
  };
  const summaryWithBasicAndManual = resolveInvoiceSummary(
    { items: [besiManual], priceCode: 'AUTO', basicPrice: '11000' },
    catalog,
  );
  assert.equal(summaryWithBasicAndManual.showNormalRow, true);
  assert.equal(summaryWithBasicAndManual.normalTotal, 749100);
  assert.equal(summaryWithBasicAndManual.grandTotal, 720000);
  assert.equal(summaryWithBasicAndManual.discountTotal, 29100);
});

test('CUSTOM sheet and active basicRules always override stale non-CUSTOM weights (e.g. 4.73 -> 6.81) and preserve decimal Basic prices (10.763,5 -> 73.299)', () => {
  const parsed = parseWorkbookSheets([
    {
      sheetName: 'katalog',
      rows: [
        ['NAMA BARANG', 'SATUAN', 'HARGA KATALOG', 'BERAT'],
        ['BESI BETON POLOS 6MM X 12M SNI', 'BTG', 31000, 2.4],
        ['BESI BETON POLOS 10MM X 12M SNI', 'BTG', 78000, 4.73],
        ['NON BESI ITEM', 'PCS', 50000, 1.5],
      ],
    },
    {
      sheetName: 'CUSTOM',
      rows: [
        ['', 'Rumus Tambahan', 'Berat', 'Basic', 'Hasil'],
        ['BESI BETON POLOS 6MM X 12M SNI', 600, 2.4, '10.763,5', 27272],
        ['BESI BETON POLOS 10MM X 12M SNI', '', 6.81, '10.763,5', 73299],
      ],
    },
  ]);

  assert.equal(parsed.sheetBasicPrice, '10763.5');
  assert.equal(formatBasicPriceNumber(10763.5), '10.763,5');
  assert.equal(formatBasicPriceNumber(11000), '11.000');
  assert.deepEqual(parsed.products[0].basicFormula, { extra: 600, weight: 2.4 });
  assert.deepEqual(parsed.products[1].basicFormula, { extra: 0, weight: 6.81 });
  assert.equal(parsed.products[2].basicFormula, undefined);

  // Even if cached catalog still carries stale basicFormula { extra: 0, weight: 4.73 },
  // explicit active basicRules (6.81) win and compute 10763.5 * 6.81 = 73299.435 -> 73299
  const staleCachedBesi10: CatalogProduct = {
    id: 'stale-10',
    name: 'BESI BETON POLOS 10MM X 12M SNI',
    unit: 'BTG',
    defaultPrice: '78000',
    basicFormula: { extra: 0, weight: 4.73 },
  };
  assert.equal(
    resolveEffectiveBasicUnitPrice(
      staleCachedBesi10.name,
      '10.763,5',
      staleCachedBesi10,
      DEFAULT_BASIC_BESI_RULES,
    ),
    73299,
  );
  assert.equal(
    resolveEffectiveBasicUnitPrice(
      'BESI BETON POLOS 6MM X 12M SNI',
      '10.763,5',
      undefined,
      DEFAULT_BASIC_BESI_RULES,
    ),
    27272,
  );
  assert.equal(
    resolveEffectiveBasicUnitPrice(
      'BESI BETON POLOS 8MM X 12M SNI',
      '10.763,5',
      undefined,
      DEFAULT_BASIC_BESI_RULES,
    ),
    46387,
  );
});





