import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchGetUrl,
  extractSpreadsheetId,
  formatGoogleAuthErrorMessage,
  formatGoogleSheetsApiErrorMessage,
  mapBatchGetResponseToCatalog,
} from './googleSheets';

test('extractSpreadsheetId parses full Google Sheets URLs and raw IDs', () => {
  assert.equal(
    extractSpreadsheetId(
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
    ),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
  );
  assert.equal(
    extractSpreadsheetId('  1AbC_dEfG-hIjKlMnOpQrStUvWxYz123456  '),
    '1AbC_dEfG-hIjKlMnOpQrStUvWxYz123456',
  );
  assert.equal(extractSpreadsheetId(''), null);
  assert.equal(extractSpreadsheetId('https://example.com/not-a-sheet'), null);
});

test('buildBatchGetUrl encodes ranges with UNFORMATTED_VALUE for multi-sheet tabs', () => {
  const url = buildBatchGetUrl('sheet-id-1234567890', ['satuan', 'katalog', "5'jt"]);
  const parsed = new URL(url);
  assert.equal(
    `${parsed.origin}${parsed.pathname}`,
    'https://sheets.googleapis.com/v4/spreadsheets/sheet-id-1234567890/values:batchGet',
  );
  assert.equal(parsed.searchParams.get('valueRenderOption'), 'UNFORMATTED_VALUE');
  assert.deepEqual(parsed.searchParams.getAll('ranges'), [
    "'satuan'!A:Z",
    "'katalog'!A:Z",
    "'5''jt'!A:Z",
  ]);
});

test('mapBatchGetResponseToCatalog merges 6-sheet Google Sheets data into CatalogProduct[]', () => {
  const result = mapBatchGetResponseToCatalog(
    'sheet-id-1234567890',
    'Database Harga Toko Bangunan',
    ['satuan', 'katalog', '5jt', '10jt', '20jt', '40jt'],
    [
      {
        values: [
          ['NAMA BARANG', 'SATUAN'],
          ['Besi Beton Polos 10mm', 'BTG'],
          ['Besi Beton Ulir 10mm', 'BTG'],
        ],
      },
      {
        values: [
          ['NAMA BARANG', 'HARGA'],
          ['Besi Beton Polos 10mm', 79000],
          ['Besi Beton Ulir 10mm', 85000],
        ],
      },
      {
        values: [
          ['NAMA BARANG', 'HARGA'],
          ['Besi Beton Polos 10mm', 77000],
          ['Besi Beton Ulir 10mm', 83000],
        ],
      },
      {
        values: [
          ['NAMA BARANG', 'HARGA'],
          ['Besi Beton Polos 10mm', 75500],
        ],
      },
      {
        values: [
          ['NAMA BARANG', 'HARGA'],
          ['Besi Beton Polos 10mm', 74000],
        ],
      },
      {
        values: [
          ['NAMA BARANG', 'HARGA'],
          ['Besi Beton Polos 10mm', 72000],
        ],
      },
    ],
  );

  assert.equal(result.spreadsheetTitle, 'Database Harga Toko Bangunan');
  assert.equal(result.importResult.products.length, 2);
  assert.deepEqual(result.importResult.detectedSheets, [
    'satuan',
    'katalog',
    '5jt',
    '10jt',
    '20jt',
    '40jt',
  ]);
  assert.equal(result.importResult.products[0].unit, 'BTG');
  assert.equal(result.importResult.products[0].defaultPrice, '79000');
  assert.deepEqual(result.importResult.products[0].tierPrices, {
    '5': '77000',
    '10': '75500',
    '20': '74000',
    '40': '72000',
  });
  assert.equal(result.importResult.products[1].name, 'Besi Beton Ulir 10mm');
  assert.equal(result.importResult.products[1].defaultPrice, '85000');
});

test('formatGoogleAuthErrorMessage translates Firebase Auth errors into Indonesian guidance', () => {
  assert.match(
    formatGoogleAuthErrorMessage({ code: 'auth/popup-blocked', message: 'Firebase: Error (auth/popup-blocked).' }),
    /Popup login Google diblokir browser/i,
  );
  assert.match(
    formatGoogleAuthErrorMessage(new Error('Firebase: Error (auth/unauthorized-domain).')),
    /Authorized domains/i,
  );
  assert.match(
    formatGoogleAuthErrorMessage({ code: 'auth/popup-closed-by-user' }),
    /ditutup/i,
  );
});

test('formatGoogleSheetsApiErrorMessage explains how to convert Drive .xlsx Office files to native Google Sheets', () => {
  assert.match(
    formatGoogleSheetsApiErrorMessage(
      400,
      'This operation is not supported for this document. The document must not be an Office file. Please use the Drive API to access this file.',
    ),
    /Simpan sebagai Google Spreadsheet/i,
  );
  assert.match(formatGoogleSheetsApiErrorMessage(403), /izin akses/i);
  assert.match(formatGoogleSheetsApiErrorMessage(404), /tidak ditemukan/i);
});

test('mapBatchGetResponseToCatalog skips hidden/filtered rows in Google Sheets', () => {
  const result = mapBatchGetResponseToCatalog(
    'sheet-id-1234567890',
    'Database Harga Toko Bangunan',
    ['database'],
    [
      {
        values: [
          ['NAMA BARANG', 'SATUAN', 'HARGA'],
          ['BESI BETON ULIR 13 MM X 12M SNI TS280', 'BTG', 108000],
          ['BESI BETON ULIR 13 MM X 12M SNI TS420', 'BTG', 112000],
          ['BESI BETON ULIR 13 MM X 12M SNI', 'BTG', 109000],
        ],
      },
    ],
    [new Set([1])],
  );

  assert.deepEqual(
    result.importResult.products.map((p) => p.name),
    ['BESI BETON ULIR 13 MM X 12M SNI TS420', 'BESI BETON ULIR 13 MM X 12M SNI'],
  );
});

test('mapBatchGetResponseToCatalog reads sheet CUSTOM specifically for Harga Basic Besi rules and optional Basic price', () => {
  const result = mapBatchGetResponseToCatalog(
    'sheet-id-1234567890',
    'Database Harga Toko Bangunan',
    ['katalog', 'CUSTOM'],
    [
      {
        values: [
          ['NAMA BARANG', 'SATUAN', 'HARGA'],
          ['BESI BETON POLOS 6MM X 12M SNI', 'BTG', 31000],
        ],
      },
      {
        values: [
          ['', 'Rumus Tambahan', 'Berat', 'Basic', 'Hasil'],
          ['BESI BETON POLOS 6MM X 12M SNI', 600, 2.4, 11200, 28320],
          ['BESI BETON POLOS 8MM X 12M SNI', 100, 4.27, 11200, 48251],
        ],
      },
    ],
  );

  assert.equal(result.importResult.products.length, 1);
  assert.equal(result.importResult.hasCustomBasicSheet, true);
  assert.equal(result.importResult.sheetBasicPrice, '11200');
  assert.equal(result.importResult.basicRules.length, 2);
  assert.deepEqual(result.importResult.basicRules[1], {
    id: 'sheet-besi-2',
    name: 'BESI BETON POLOS 8MM X 12M SNI',
    rumusTambahan: 100,
    berat: 4.27,
  });
});


