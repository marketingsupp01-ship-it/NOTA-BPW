import {
  parseExcelArrayBufferToCatalog,
  parseWorkbookSheets,
  type CatalogImportResult,
} from './catalogExcel';

export interface GoogleSheetLinkConfig {
  spreadsheetInput: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  autoSync: boolean;
  lastSyncedAt: string | null;
}

export interface GoogleSheetSyncResult {
  spreadsheetId: string;
  spreadsheetTitle: string;
  importResult: CatalogImportResult;
}

export class GoogleSheetsAuthExpiredError extends Error {
  constructor(message = 'Sesi izin Google Sheets berakhir. Silakan Sign in with Google ulang.') {
    super(message);
    this.name = 'GoogleSheetsAuthExpiredError';
  }
}

export class PublicSheetPrivateError extends Error {
  constructor(
    message = 'Spreadsheet masih bersifat privat. Klik Aktifkan Auto-Sync atau ubah akses Google Sheets ke "Siapa saja yang memiliki link dapat melihat".',
  ) {
    super(message);
    this.name = 'PublicSheetPrivateError';
  }
}

export function formatGoogleAuthErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  const combined = `${code} ${message}`.toLowerCase();

  if (combined.includes('auth/popup-blocked')) {
    return 'Popup login Google diblokir browser. Klik ikon pop-up terblokir di pojok kanan kotak alamat browser, pilih "Selalu izinkan pop-up", lalu klik Sign in with Google lagi.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    return 'Domain website ini belum didaftarkan di Firebase Console (Authentication → Settings → Authorized domains). Tambahkan domain Anda di sana agar login Google bisa digunakan.';
  }
  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Jendela login Google ditutup sebelum proses masuk selesai. Silakan klik Sign in with Google lagi.';
  }
  if (combined.includes('auth/cancelled-popup-request')) {
    return 'Permintaan login sebelumnya masih berjalan. Tutup popup login lain lalu coba lagi.';
  }

  return err instanceof Error ? `Gagal masuk Google: ${err.message}` : 'Gagal masuk dengan akun Google.';
}

export function formatGoogleSheetsApiErrorMessage(status: number, apiMessage?: string): string {
  const normalized = (apiMessage ?? '').toLowerCase();
  if (normalized.includes('office file') || normalized.includes('not supported for this document')) {
    return 'File tersebut masih berformat Excel (.xlsx) di Google Drive. Buka file di Google Sheets, klik menu File → Simpan sebagai Google Spreadsheet, lalu gunakan link file hasil simpanannya.';
  }
  if (status === 403) {
    return 'Akun Google ini tidak memiliki izin akses ke spreadsheet tersebut. Pastikan file dibagikan ke akun Google Anda.';
  }
  if (status === 404) {
    return 'Spreadsheet tidak ditemukan. Periksa kembali link Google Sheets.';
  }
  return apiMessage || 'Gagal membaca Google Spreadsheet.';
}

/**
 * Extracts a Google Spreadsheet ID from either a full Google Sheets URL
 * or a raw spreadsheet ID string.
 */
export function extractSpreadsheetId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  // Raw spreadsheet ID (alphanumeric, hyphens, underscores, typically 20+ chars)
  if (/^[a-zA-Z0-9-_]{15,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Builds the Google Sheets API v4 values:batchGet endpoint URL with A1 ranges
 * properly quoted and URI-encoded for arbitrary tab names.
 */
export function buildBatchGetUrl(spreadsheetId: string, sheetNames: string[]): string {
  const params = new URLSearchParams();
  params.set('valueRenderOption', 'UNFORMATTED_VALUE');
  for (const name of sheetNames) {
    const escapedName = name.replace(/'/g, "''");
    params.append('ranges', `'${escapedName}'!A:Z`);
  }
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}/values:batchGet?${params.toString()}`;
}

export interface SheetValueRangeInput {
  range?: string;
  values?: unknown[][];
}

/**
 * Maps a Google Sheets values:batchGet payload into parsed catalog products
 * by reusing the multi-sheet workbook parser (satuan, katalog, 5jt, 10jt, 20jt, 40jt),
 * optionally skipping hidden/filtered row indices per sheet.
 */
export function mapBatchGetResponseToCatalog(
  spreadsheetId: string,
  spreadsheetTitle: string,
  sheetNames: string[],
  valueRanges: SheetValueRangeInput[],
  hiddenRowsBySheet: Array<Set<number> | undefined> = [],
): GoogleSheetSyncResult {
  const sheets = sheetNames.map((sheetName, idx) => {
    const rawRows = Array.isArray(valueRanges[idx]?.values) ? valueRanges[idx].values! : [];
    const hiddenSet = hiddenRowsBySheet[idx];
    const rows =
      hiddenSet && hiddenSet.size > 0
        ? rawRows.map((row, rowIdx) => (hiddenSet.has(rowIdx) ? [] : row))
        : rawRows;
    return {
      sheetName,
      rows,
    };
  });
  return {
    spreadsheetId,
    spreadsheetTitle,
    importResult: parseWorkbookSheets(sheets),
  };
}

interface SpreadsheetMetadataResponse {
  properties?: { title?: string };
  sheets?: Array<{
    properties?: { title?: string; hidden?: boolean };
    data?: Array<{
      startRow?: number;
      rowMetadata?: Array<{ hiddenByUser?: boolean; hiddenByFilter?: boolean }>;
    }>;
  }>;
  error?: { message?: string; code?: number };
}

interface BatchGetValuesResponse {
  valueRanges?: SheetValueRangeInput[];
  error?: { message?: string; code?: number };
}

export async function fetchCatalogFromGoogleSheet(
  spreadsheetInput: string,
  accessToken: string,
): Promise<GoogleSheetSyncResult> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetInput);
  if (!spreadsheetId) {
    throw new Error(
      'Link atau ID Google Spreadsheet tidak valid. Tempel link lengkap dari Google Sheets.',
    );
  }

  const baseMetaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}`;
  const metaWithVisibilityUrl = `${baseMetaUrl}?includeGridData=true&fields=properties.title,sheets(properties(title,hidden),data(startRow,rowMetadata(hiddenByUser,hiddenByFilter)))`;

  let metaRes = await fetch(metaWithVisibilityUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (metaRes.status === 401) {
    throw new GoogleSheetsAuthExpiredError();
  }

  // Fallback to lightweight metadata (with hidden-tab check) if grid metadata fails on non-auth errors
  if (!metaRes.ok && metaRes.status !== 403 && metaRes.status !== 404) {
    metaRes = await fetch(
      `${baseMetaUrl}?fields=properties.title,sheets(properties(title,hidden))`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (metaRes.status === 401) {
      throw new GoogleSheetsAuthExpiredError();
    }
  }

  const metaJson = (await metaRes.json()) as SpreadsheetMetadataResponse;
  if (!metaRes.ok) {
    throw new Error(formatGoogleSheetsApiErrorMessage(metaRes.status, metaJson.error?.message));
  }

  const spreadsheetTitle = metaJson.properties?.title?.trim() || 'Google Spreadsheet';
  const visibleSheets = (metaJson.sheets ?? []).filter(
    (s) => Boolean(s.properties?.title?.trim()) && !s.properties?.hidden,
  );
  const sheetNames = visibleSheets.map((s) => s.properties!.title!.trim());

  if (sheetNames.length === 0) {
    throw new Error('Spreadsheet tidak memiliki tab sheet aktif yang dapat dibaca.');
  }

  const hiddenRowsBySheet = visibleSheets.map((s) => {
    const hiddenSet = new Set<number>();
    for (const grid of s.data ?? []) {
      const startRow = grid.startRow ?? 0;
      (grid.rowMetadata ?? []).forEach((meta, offset) => {
        if (meta?.hiddenByUser || meta?.hiddenByFilter) {
          hiddenSet.add(startRow + offset);
        }
      });
    }
    return hiddenSet;
  });

  const batchUrl = buildBatchGetUrl(spreadsheetId, sheetNames);
  const valuesRes = await fetch(batchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (valuesRes.status === 401) {
    throw new GoogleSheetsAuthExpiredError();
  }

  const valuesJson = (await valuesRes.json()) as BatchGetValuesResponse;
  if (!valuesRes.ok) {
    throw new Error(formatGoogleSheetsApiErrorMessage(valuesRes.status, valuesJson.error?.message));
  }

  return mapBatchGetResponseToCatalog(
    spreadsheetId,
    spreadsheetTitle,
    sheetNames,
    valuesJson.valueRanges ?? [],
    hiddenRowsBySheet,
  );
}

export async function fetchCatalogFromPublicGoogleSheet(
  spreadsheetInput: string,
): Promise<GoogleSheetSyncResult> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetInput);
  if (!spreadsheetId) {
    throw new Error(
      'Link atau ID Google Spreadsheet tidak valid. Tempel link lengkap dari Google Sheets.',
    );
  }

  const res = await fetch(`/api/sheets/public-export?id=${encodeURIComponent(spreadsheetId)}`, {
    cache: 'no-store',
  });

  if (!res.ok) {
    let payload: { error?: string; message?: string } | null = null;
    try {
      payload = (await res.json()) as { error?: string; message?: string };
    } catch {
      payload = null;
    }

    if (res.status === 403 || payload?.error === 'PRIVATE_SHEET') {
      throw new PublicSheetPrivateError(payload?.message);
    }
    throw new Error(payload?.message || 'Gagal membaca Google Spreadsheet publik.');
  }

  const encodedTitle = res.headers.get('X-Spreadsheet-Title');
  let spreadsheetTitle = 'Google Spreadsheet';
  if (encodedTitle) {
    try {
      spreadsheetTitle = decodeURIComponent(encodedTitle).trim() || spreadsheetTitle;
    } catch {
      spreadsheetTitle = encodedTitle.trim() || spreadsheetTitle;
    }
  }

  const buffer = await res.arrayBuffer();
  return {
    spreadsheetId,
    spreadsheetTitle,
    importResult: parseExcelArrayBufferToCatalog(buffer),
  };
}
