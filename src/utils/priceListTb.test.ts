import test from 'node:test';
import assert from 'node:assert/strict';
import type { CatalogProduct } from '../types/invoice';
import {
  formatPriceListWhatsAppText,
  resolvePlTbProductPrice,
  searchPriceListTbItems,
} from './priceListTb';
import { createDefaultBasicBesiRules } from './invoiceLogic';

const SAMPLE_PRODUCTS: CatalogProduct[] = [
  {
    id: 'p1',
    name: 'SPANDEK PASIR MERAH 0.3 - 6M',
    unit: 'LBR',
    defaultPrice: '294600',
    tierPrices: { '5': '291000', '10': '289200', '20': '286000', '40': '282000' },
  },
  {
    id: 'p2',
    name: 'BESI BETON POLOS 10MM X 12M SNI',
    unit: 'BTG',
    defaultPrice: '78000',
    tierPrices: { '5': '76000', '10': '74500', '20': '73000', '40': '71000' },
  },
  {
    id: 'p3',
    name: 'BESI BETON ULIR 13MM X 12M SNI',
    unit: 'BTG',
    defaultPrice: '132000',
    tierPrices: { '40': '125000' },
  },
  {
    id: 'p4',
    name: 'PAKU TRIPLEK 2CM',
    unit: 'KG',
    defaultPrice: '22000',
  },
  {
    id: 'p5',
    name: 'SPANDEK POLOS 0.3 PPN',
    unit: 'LBR',
    isPpn: true,
    defaultPrice: '250000',
    tierPrices: { '40': '239000' },
  },
];

test('resolvePlTbProductPrice uses 40jt tier price, falls back to defaultPrice, and applies active Basic Besi price', () => {
  assert.deepEqual(resolvePlTbProductPrice(SAMPLE_PRODUCTS[0]), {
    unitPrice: 282000,
    priceSource: '40jt',
  });

  // Fallback to defaultPrice when product has no 40jt tier
  assert.deepEqual(resolvePlTbProductPrice(SAMPLE_PRODUCTS[3]), {
    unitPrice: 22000,
    priceSource: 'normal',
  });

  // Active Basic overrides Besi Beton price (11000 * 6.81 = 74910)
  assert.deepEqual(
    resolvePlTbProductPrice(SAMPLE_PRODUCTS[1], '11000', createDefaultBasicBesiRules()),
    {
      unitPrice: 74910,
      priceSource: 'basic',
    },
  );
});

test('searchPriceListTbItems returns empty on blank search and returns only matched items with 40jt pricing', () => {
  assert.deepEqual(searchPriceListTbItems(SAMPLE_PRODUCTS, ''), []);
  assert.deepEqual(searchPriceListTbItems(SAMPLE_PRODUCTS, '   '), []);

  // Single keyword search returns only Spandek non-PPN item with 40jt price
  const spandekOnly = searchPriceListTbItems(SAMPLE_PRODUCTS, 'spandek');
  assert.equal(spandekOnly.length, 1);
  assert.equal(spandekOnly[0].name, 'SPANDEK PASIR MERAH 0.3 - 6M');
  assert.equal(spandekOnly[0].unitPrice, 282000);
  assert.equal(spandekOnly[0].priceSource, '40jt');

  // Comma-separated search returns both requested items without duplicates
  const multi = searchPriceListTbItems(SAMPLE_PRODUCTS, 'besi 10, paku, besi 10');
  assert.equal(multi.length, 2);
  assert.deepEqual(
    multi.map((m) => [m.name, m.unitPrice]),
    [
      ['BESI BETON POLOS 10MM X 12M SNI', 71000],
      ['PAKU TRIPLEK 2CM', 22000],
    ],
  );

  // PPN mode filters strictly to PPN catalog items
  const ppnMatches = searchPriceListTbItems(SAMPLE_PRODUCTS, 'spandek', { isPpnMode: true });
  assert.equal(ppnMatches.length, 1);
  assert.equal(ppnMatches[0].name, 'SPANDEK POLOS 0.3 PPN');
  assert.equal(ppnMatches[0].unitPrice, 239000);
});

test('formatPriceListWhatsAppText formats clean customer-ready price list text', () => {
  const items = searchPriceListTbItems(SAMPLE_PRODUCTS, 'spandek, paku');
  const text = formatPriceListWhatsAppText(items, {
    title: 'PRICE LIST TB',
    dateText: 'Jember, 20 Desember 2026',
    recipientName: 'TB. JAYA',
  });
  assert.equal(
    text,
    [
      '*PRICE LIST TB*',
      'Jember, 20 Desember 2026',
      'Kepada Yth. TB. JAYA',
      '',
      '1. SPANDEK PASIR MERAH 0.3 - 6M (LBR) — Rp 282.000',
      '2. PAKU TRIPLEK 2CM (KG) — Rp 22.000',
    ].join('\n'),
  );
});
