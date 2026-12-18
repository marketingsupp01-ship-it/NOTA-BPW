import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveUserDisplayLabel,
  mergeSharedAndLocalHistory,
  reconcileRemoteAndLocalHistory,
  sanitizeInvoiceDataForFirestore,
  toSafeInvoiceDocId,
} from './sharedHistoryHelpers';
import { mergeInitialLocalHistories } from './localPersistence';
import { createSampleInvoice } from './invoiceLogic';

test('toSafeInvoiceDocId sanitizes unsafe characters and enforces length limit', () => {
  assert.equal(toSafeInvoiceDocId('nota-123/abc def'), 'nota-123-abc-def');
  assert.equal(toSafeInvoiceDocId('x'.repeat(200)).length, 128);
});

test('deriveUserDisplayLabel prefers displayName and falls back to non-PII email prefix', () => {
  assert.equal(deriveUserDisplayLabel('Vani Andriana', 'vaniandriana.ch@gmail.com'), 'Vani Andriana');
  assert.equal(deriveUserDisplayLabel('', 'marketingsupp01@gmail.com'), 'marketingsupp01');
  assert.equal(deriveUserDisplayLabel(null, null), 'Pengguna');
});

test('sanitizeInvoiceDataForFirestore strips undefined values and preserves required structure, basicPrice, manualPrice, and delivered flags', () => {
  const sample = createSampleInvoice();
  sample.items[0].tierPrices = { '5': '76000', '10': undefined };
  sample.items[0].delivered = true;
  sample.items[0].manualPrice = '  74000  ';
  sample.items[1].delivered = false;
  sample.items[1].manualPrice = '   ';
  sample.basicPrice = '  11.000  ';
  const sanitized = sanitizeInvoiceDataForFirestore(sample);
  assert.equal(sanitized.city, undefined);
  assert.equal('city' in sanitized, false);
  assert.equal(sanitized.basicPrice, '11.000');
  assert.deepEqual(sanitized.items[0].tierPrices, { '5': '76000' });
  assert.equal(sanitized.items[0].delivered, true);
  assert.equal(sanitized.items[0].manualPrice, '74000');
  assert.equal('delivered' in sanitized.items[1], false);
  assert.equal('manualPrice' in sanitized.items[1], false);
  assert.equal(typeof sanitized.displayOptions.showInvoiceNumber, 'boolean');

  const withoutBasic = sanitizeInvoiceDataForFirestore({ ...sample, basicPrice: '   ' });
  assert.equal('basicPrice' in withoutBasic, false);
});

test('mergeSharedAndLocalHistory prioritizes remote records and sorts newest first', () => {
  const baseData = createSampleInvoice();
  const merged = mergeSharedAndLocalHistory(
    [
      {
        id: 'nota-1',
        savedAt: '2026-11-28T03:00:00.000Z',
        label: 'TB. REMOTE',
        total: 200000,
        updatedByLabel: 'vaniandriana.ch',
        data: baseData,
      },
    ],
    [
      {
        id: 'nota-1',
        savedAt: '2026-11-28T01:00:00.000Z',
        label: 'TB. LOCAL OLD',
        total: 100000,
        data: baseData,
      },
      {
        id: 'nota-2',
        savedAt: '2026-11-28T04:00:00.000Z',
        label: 'TB. LOCAL NEW',
        total: 300000,
        data: baseData,
      },
    ],
  );

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'nota-2');
  assert.equal(merged[1].label, 'TB. REMOTE');
  assert.equal(merged[1].updatedByLabel, 'vaniandriana.ch');
});

test('mergeSharedAndLocalHistory does not truncate histories larger than 100 items', () => {
  const baseData = createSampleInvoice();
  const many = Array.from({ length: 135 }, (_, idx) => ({
    id: `inv-${idx + 1}`,
    savedAt: new Date(2026, 10, 1, 0, idx).toISOString(),
    label: `Toko ${idx + 1}`,
    total: 100000 + idx,
    data: baseData,
  }));
  const merged = mergeSharedAndLocalHistory(many, []);
  assert.equal(merged.length, 135);
});

test('reconcileRemoteAndLocalHistory never drops unsynced, cache-only, or in-flight local records across snapshots', () => {
  const baseData = createSampleInvoice();
  const makeRec = (id: string, savedAt: string, label: string) => ({
    id,
    savedAt,
    label,
    total: 500000,
    data: baseData,
  });

  const remote1 = [makeRec('inv-remote-1', '2026-12-10T01:00:00Z', 'Remote 1')];
  const localRecords = [
    makeRec('inv-remote-1', '2026-12-10T01:00:00Z', 'Remote 1'),
    makeRec('inv-local-a', '2026-12-10T02:00:00Z', 'Local A'),
    makeRec('inv-local-b', '2026-12-10T03:00:00Z', 'Local B'),
    makeRec('inv-deleted-remotely', '2026-12-10T00:30:00Z', 'Was Synced Then Deleted'),
  ];

  // Snapshot from cache must preserve ALL local items (even previously synced ones)
  const cacheSnap = reconcileRemoteAndLocalHistory({
    remoteRecords: remote1,
    localRecords,
    syncedRemoteIds: new Set(['inv-remote-1', 'inv-deleted-remotely']),
    pendingSyncIds: new Set(),
    deletedIds: new Set(),
    fromCache: true,
  });
  assert.equal(cacheSnap.mergedRecords.length, 4);

  // Server snapshot: inv-deleted-remotely WAS confirmed synced earlier so it's removed,
  // while inv-local-a (pending) and inv-local-b (unsynced) are BOTH preserved!
  const serverSnap = reconcileRemoteAndLocalHistory({
    remoteRecords: [
      makeRec('inv-remote-1', '2026-12-10T01:00:00Z', 'Remote 1'),
    ],
    localRecords,
    syncedRemoteIds: new Set(['inv-remote-1', 'inv-deleted-remotely']),
    pendingSyncIds: new Set(['inv-local-a']),
    deletedIds: new Set(),
    fromCache: false,
  });
  assert.deepEqual(
    serverSnap.mergedRecords.map((r) => r.id),
    ['inv-local-b', 'inv-local-a', 'inv-remote-1'],
  );
  assert.deepEqual(
    serverSnap.recordsToUpload.map((r) => r.id),
    ['inv-local-b'],
  );
  assert.equal(serverSnap.nextSyncedRemoteIds.has('inv-deleted-remotely'), false);
});

test('mergeInitialLocalHistories recovers IndexedDB records missing from localStorage', () => {
  const baseData = createSampleInvoice();
  const recovered = mergeInitialLocalHistories(
    [{ id: 'inv-2', savedAt: '2026-12-10T02:00:00Z', label: 'New', total: 200000, data: baseData }],
    [
      { id: 'inv-1', savedAt: '2026-12-10T01:00:00Z', label: 'Older IDB', total: 100000, data: baseData },
      { id: 'inv-2', savedAt: '2026-12-10T01:30:00Z', label: 'Stale IDB', total: 150000, data: baseData },
    ],
  );
  assert.equal(recovered.length, 2);
  assert.equal(recovered[0].label, 'New');
  assert.equal(recovered[1].label, 'Older IDB');
});

