import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, BookmarkPlus, Copy, Download, Eye, EyeOff, Printer, X } from 'lucide-react';
import { CatalogModal } from './components/CatalogModal';
import { EditorPanel } from './components/EditorPanel';
import { HistoryModal } from './components/HistoryModal';
import { InvoiceSheet, SHEET_HEIGHT_PX, SHEET_WIDTH_PX } from './components/InvoiceSheet';
import { PriceListTbModal } from './components/PriceListTbModal';
import type {
  AttentionLine,
  BasicBesiRule,
  CatalogProduct,
  InvoiceData,
  InvoiceItem,
  SavedInvoiceRecord,
} from './types/invoice';
import { copyInvoicePngToClipboard, downloadInvoiceAsPng } from './utils/exportPng';
import {
  clearInMemoryAccessToken,
  getInMemoryAccessToken,
  googleSignInForSheets,
  googleSignOut,
  initGoogleAuth,
} from './utils/googleAuth';
import {
  GoogleSheetsAuthExpiredError,
  PublicSheetPrivateError,
  extractSpreadsheetId,
  fetchCatalogFromGoogleSheet,
  fetchCatalogFromPublicGoogleSheet,
  formatGoogleAuthErrorMessage,
  type GoogleSheetLinkConfig,
} from './utils/googleSheets';
import {
  DEFAULT_CREATOR_COLOR,
  REQUIRED_RECIPIENT_NAME_NOTIFICATION,
  buildInvoiceSummaryLabel,
  commitItemToList,
  createDefaultBasicBesiRules,
  createDefaultInvoice,
  createSampleCatalog,
  createSampleInvoice,
  finalizeInvoiceToHistory,
  formatBasicPriceNumber,
  formatRupiahNumber,
  getCatalogProductsForMode,
  hasInvoiceContent,
  isRecipientNameValid,
  normalizeDatabaseUnit,
  normalizePriceCode,
  parseNumericInput,
  removeItemFromList,
  resolveInvoiceSummary,
  setAllItemsDeliveredInList,
  syncDateTextToToday,
  toggleItemDeliveredInList,
  upsertHistoryRecord,
} from './utils/invoiceLogic';
import {
  deleteSharedInvoice,
  subscribeToSharedInvoices,
  upsertSharedInvoice,
} from './utils/sharedHistory';
import {
  mergeInitialLocalHistories,
  readIdbValue,
  saveHistoryToLocalStorageSafely,
  writeIdbValue,
} from './utils/localPersistence';
import {
  reconcileRemoteAndLocalHistory,
  toSafeInvoiceDocId,
} from './utils/sharedHistoryHelpers';

const ACTIVE_STORAGE_KEY = 'proforma_invoice_active_v1';
const HISTORY_STORAGE_KEY = 'proforma_invoice_history_v1';
const CATALOG_STORAGE_KEY = 'proforma_product_catalog_v1';
const EDITING_HISTORY_ID_KEY = 'proforma_editing_history_id_v1';
const GSHEET_CONFIG_STORAGE_KEY = 'proforma_gsheet_config_v1';
const CREATOR_COLOR_STORAGE_KEY = 'proforma_creator_color_v1';
const DP_INPUT_STORAGE_KEY = 'proforma_dp_input_v1';
const SYNCED_HISTORY_IDS_KEY = 'proforma_synced_history_ids_v1';
const BASIC_PRICE_STORAGE_KEY = 'proforma_basic_price_v1';
const BASIC_BESI_RULES_STORAGE_KEY = 'proforma_basic_besi_rules_v1';
const BASIC_SOURCE_LABEL_KEY = 'proforma_basic_source_v1';

const DEFAULT_SHEET_CONFIG: GoogleSheetLinkConfig = {
  spreadsheetInput: '',
  spreadsheetId: '',
  spreadsheetTitle: '',
  autoSync: true,
  lastSyncedAt: null,
};

function catalogSignature(products: CatalogProduct[]): string {
  return JSON.stringify(
    products.map((p) => ({
      name: p.name,
      unit: p.unit,
      defaultPrice: p.defaultPrice ?? '',
      tierPrices: p.tierPrices ?? null,
      isPpn: Boolean(p.isPpn),
      ppnDefaultPrice: p.ppnDefaultPrice ?? '',
      ppnTierPrices: p.ppnTierPrices ?? null,
      basicFormula: p.basicFormula ?? null,
    })),
  );
}

function basicRulesSignature(rules: BasicBesiRule[]): string {
  return JSON.stringify(
    rules.map((r) => ({
      name: r.name,
      rumusTambahan: r.rumusTambahan,
      berat: r.berat,
    })),
  );
}

function normalizeLoadedInvoice(parsed: InvoiceData, syncDate = false): InvoiceData {
  const legacyCity = parsed.city?.trim() ?? '';
  const rawDate = parsed.dateText?.trim() ?? '';
  const mergedDate =
    parsed.district === undefined && legacyCity && rawDate && !rawDate.toLowerCase().includes(legacyCity.toLowerCase())
      ? `${legacyCity}, ${rawDate}`
      : parsed.dateText;

  const trimmedBasic = typeof parsed.basicPrice === 'string' ? parsed.basicPrice.trim() : '';

  return {
    ...parsed,
    dateText: syncDate ? syncDateTextToToday(mergedDate) : mergedDate,
    district: (parsed.district ?? '').toUpperCase(),
    recipientDetails: (parsed.recipientDetails ?? '').toUpperCase(),
    creatorColor: parsed.creatorColor || DEFAULT_CREATOR_COLOR,
    subtotalLabel: parsed.subtotalLabel?.trim() || 'HARGA NORMAL',
    priceCode: parsed.priceCode === undefined ? 'AUTO' : normalizePriceCode(parsed.priceCode),
    isPpnMode: Boolean(parsed.isPpnMode),
    ppnPriceCode:
      parsed.ppnPriceCode === undefined ? 'AUTO' : normalizePriceCode(parsed.ppnPriceCode),
    ...(trimmedBasic ? { basicPrice: trimmedBasic } : {}),
    items: parsed.items.map((item) => ({
      ...item,
      unit: normalizeDatabaseUnit(item.unit),
      ...(item.delivered ? { delivered: true } : {}),
    })),
  };
}

function loadPreferredCreatorColor(): string {
  try {
    const raw = localStorage.getItem(CREATOR_COLOR_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : DEFAULT_CREATOR_COLOR;
  } catch {
    return DEFAULT_CREATOR_COLOR;
  }
}

function savePreferredCreatorColor(color?: string): void {
  try {
    const trimmed = color?.trim();
    if (trimmed) {
      localStorage.setItem(CREATOR_COLOR_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function loadPreferredBasicPrice(): string {
  try {
    return localStorage.getItem(BASIC_PRICE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function savePreferredBasicPrice(basicPrice?: string): void {
  try {
    const trimmed = basicPrice?.trim() ?? '';
    if (trimmed) {
      localStorage.setItem(BASIC_PRICE_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(BASIC_PRICE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function loadBasicBesiRules(): BasicBesiRule[] {
  try {
    const raw = localStorage.getItem(BASIC_BESI_RULES_STORAGE_KEY);
    if (!raw) return createDefaultBasicBesiRules();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return createDefaultBasicBesiRules();
    }
    const valid = parsed
      .filter((r) => r && typeof r.name === 'string' && r.name.trim())
      .map((r, idx) => ({
        id: String(r.id || `besi-rule-${idx}`),
        name: String(r.name).trim(),
        rumusTambahan: Number.isFinite(Number(r.rumusTambahan)) ? Number(r.rumusTambahan) : 0,
        berat: Number.isFinite(Number(r.berat)) && Number(r.berat) > 0 ? Number(r.berat) : 1,
      }));
    return valid.length > 0 ? valid : createDefaultBasicBesiRules();
  } catch {
    return createDefaultBasicBesiRules();
  }
}

function loadBasicSourceLabel(): string | null {
  try {
    const raw = localStorage.getItem(BASIC_SOURCE_LABEL_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function loadInitialInvoice(): InvoiceData {
  const preferredColor = loadPreferredCreatorColor();
  const preferredBasic = loadPreferredBasicPrice();
  try {
    const raw = localStorage.getItem(ACTIVE_STORAGE_KEY);
    if (!raw) return createDefaultInvoice(new Date(), preferredColor, preferredBasic);
    const parsed = JSON.parse(raw) as InvoiceData;
    if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) {
      return createDefaultInvoice(new Date(), preferredColor, preferredBasic);
    }
    return normalizeLoadedInvoice(parsed, true);
  } catch {
    return createDefaultInvoice(new Date(), preferredColor, preferredBasic);
  }
}

function loadHistoryRecords(): SavedInvoiceRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hasCatalogProductPrice(item: CatalogProduct): boolean {
  return (
    Boolean(item.defaultPrice) ||
    Boolean(item.tierPrices && Object.values(item.tierPrices).some(Boolean)) ||
    Boolean(item.ppnDefaultPrice) ||
    Boolean(item.ppnTierPrices && Object.values(item.ppnTierPrices).some(Boolean))
  );
}

function loadCatalogProducts(): CatalogProduct[] {
  try {
    const raw = localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized: CatalogProduct[] = parsed
      .filter((item) => item && typeof item.name === 'string' && item.name.trim())
      .map((item) => ({
        id: String(item.id || `cat-${Math.random().toString(36).slice(2, 8)}`),
        name: String(item.name).trim(),
        unit: normalizeDatabaseUnit(item.unit) || 'PCS',
        defaultPrice: item.defaultPrice ? String(item.defaultPrice) : undefined,
        tierPrices: item.tierPrices && typeof item.tierPrices === 'object' ? item.tierPrices : undefined,
        ...(item.isPpn ? { isPpn: true } : {}),
        ...(item.ppnDefaultPrice ? { ppnDefaultPrice: String(item.ppnDefaultPrice) } : {}),
        ...(item.ppnTierPrices && typeof item.ppnTierPrices === 'object'
          ? { ppnTierPrices: item.ppnTierPrices }
          : {}),
        ...(item.basicFormula &&
        typeof item.basicFormula === 'object' &&
        Number(item.basicFormula.weight) > 0
          ? {
              basicFormula: {
                extra: Number(item.basicFormula.extra) || 0,
                weight: Number(item.basicFormula.weight),
              },
            }
          : {}),
      }));
    if (normalized.some(hasCatalogProductPrice)) {
      return normalized.filter(hasCatalogProductPrice);
    }
    return normalized;
  } catch {
    return [];
  }
}

function loadEditingHistoryId(): string | null {
  try {
    const raw = localStorage.getItem(EDITING_HISTORY_ID_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function loadDpInput(): string {
  try {
    return localStorage.getItem(DP_INPUT_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function loadSyncedRemoteIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SYNCED_HISTORY_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveSyncedRemoteIds(ids: Set<string>): void {
  try {
    localStorage.setItem(SYNCED_HISTORY_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

function loadGoogleSheetConfig(): GoogleSheetLinkConfig {
  try {
    const raw = localStorage.getItem(GSHEET_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_SHEET_CONFIG;
    const parsed = JSON.parse(raw) as Partial<GoogleSheetLinkConfig>;
    const spreadsheetInput = String(parsed.spreadsheetInput ?? '');
    const extractedId = extractSpreadsheetId(spreadsheetInput) ?? '';
    return {
      spreadsheetInput,
      spreadsheetId: String(parsed.spreadsheetId || extractedId),
      spreadsheetTitle: String(parsed.spreadsheetTitle ?? ''),
      autoSync: parsed.autoSync !== false,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return DEFAULT_SHEET_CONFIG;
  }
}

export default function App() {
  const [invoice, setInvoice] = useState<InvoiceData>(loadInitialInvoice);
  const [history, setHistory] = useState<SavedInvoiceRecord[]>(loadHistoryRecords);
  const [editingHistoryId, setEditingHistoryId] = useState<string | null>(loadEditingHistoryId);
  const [dpInput, setDpInput] = useState<string>(loadDpInput);
  const [catalog, setCatalog] = useState<CatalogProduct[]>(loadCatalogProducts);
  const [basicRules, setBasicRules] = useState<BasicBesiRule[]>(loadBasicBesiRules);
  const [basicSourceLabel, setBasicSourceLabel] = useState<string | null>(loadBasicSourceLabel);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [isPriceListTbOpen, setIsPriceListTbOpen] = useState(false);
  const [catalogInitialTab, setCatalogInitialTab] = useState<'catalog' | 'basic'>('catalog');
  const [isPreviewOnly, setIsPreviewOnly] = useState(false);
  const [mobileTab, setMobileTab] = useState<'editor' | 'preview'>('preview');
  const [zoomMode, setZoomMode] = useState<'fit' | '75' | '100'>('fit');
  const [fitScale, setFitScale] = useState(0.82);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [isCopyingPng, setIsCopyingPng] = useState(false);

  const [isGoogleSignedIn, setIsGoogleSignedIn] = useState(false);
  const [hasSheetsAccessToken, setHasSheetsAccessToken] = useState<boolean>(() =>
    Boolean(getInMemoryAccessToken()),
  );
  const [privateSheetNeedsAuth, setPrivateSheetNeedsAuth] = useState(false);
  const [googleUserEmail, setGoogleUserEmail] = useState<string | null>(null);
  const [isSigningInGoogle, setIsSigningInGoogle] = useState(false);
  const [sheetConfig, setSheetConfig] = useState<GoogleSheetLinkConfig>(loadGoogleSheetConfig);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [sheetStatus, setSheetStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [sharedHistoryError, setSharedHistoryError] = useState<string | null>(null);
  const [recipientNameError, setRecipientNameError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const isAutoDateRef = useRef(true);
  const lastAutoSyncAttemptRef = useRef(0);
  const isSyncingRef = useRef(false);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const basicRulesRef = useRef(basicRules);
  basicRulesRef.current = basicRules;
  const lastSheetBasicPriceRef = useRef<string>('');
  const historyRef = useRef(history);
  historyRef.current = history;
  const syncedRemoteIdsRef = useRef<Set<string>>(loadSyncedRemoteIds());
  const pendingSyncCountsRef = useRef<Map<string, number>>(new Map());
  const deletedHistoryIdsRef = useRef<Set<string>>(new Set());
  const hasHydratedIdbHistoryRef = useRef(false);
  const hasHydratedIdbCatalogRef = useRef(false);
  const pendingFirestoreSyncRef = useRef<number | null>(null);

  useEffect(() => {
    const syncIfAuto = () => {
      if (!isAutoDateRef.current) return;
      setInvoice((prev) => {
        const nextDate = syncDateTextToToday(prev.dateText);
        if (nextDate === prev.dateText) return prev;
        return { ...prev, dateText: nextDate };
      });
    };

    const interval = window.setInterval(syncIfAuto, 60_000);
    window.addEventListener('focus', syncIfAuto);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncIfAuto);
    };
  }, []);

  const handleInvoiceChange = (next: InvoiceData) => {
    if (next.dateText !== invoice.dateText) {
      isAutoDateRef.current = next.dateText === syncDateTextToToday(next.dateText);
    }
    if (next.creatorColor !== invoice.creatorColor) {
      savePreferredCreatorColor(next.creatorColor);
    }
    if (next.basicPrice !== invoice.basicPrice) {
      savePreferredBasicPrice(next.basicPrice);
    }
    if (isRecipientNameValid(next)) {
      setRecipientNameError(null);
    }
    setInvoice(next);
  };

  const requireRecipientName = (): boolean => {
    if (isRecipientNameValid(invoice)) {
      setRecipientNameError(null);
      return true;
    }
    setRecipientNameError(REQUIRED_RECIPIENT_NAME_NOTIFICATION);
    setIsPreviewOnly(false);
    setMobileTab('editor');
    window.requestAnimationFrame(() => {
      const el = document.getElementById('doc-recipient-details');
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return false;
  };

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_STORAGE_KEY, JSON.stringify(invoice));
    } catch {
      // Ignore storage quota errors
    }
  }, [invoice]);

  useEffect(() => {
    let active = true;
    void readIdbValue<SavedInvoiceRecord[]>('history').then((idbHistory) => {
      if (!active) return;
      hasHydratedIdbHistoryRef.current = true;
      if (Array.isArray(idbHistory) && idbHistory.length > 0) {
        const merged = mergeInitialLocalHistories(
          historyRef.current,
          idbHistory,
          deletedHistoryIdsRef.current,
        );
        historyRef.current = merged;
        setHistory(merged);
        void writeIdbValue('history', merged);
      } else if (historyRef.current.length > 0) {
        void writeIdbValue('history', historyRef.current);
      }
    });
    void readIdbValue<CatalogProduct[]>('catalog').then((idbCatalog) => {
      if (!active) return;
      hasHydratedIdbCatalogRef.current = true;
      if (
        catalogRef.current.length === 0 &&
        Array.isArray(idbCatalog) &&
        idbCatalog.length > 0
      ) {
        catalogRef.current = idbCatalog;
        setCatalog(idbCatalog);
      } else if (catalogRef.current.length > 0) {
        void writeIdbValue('catalog', catalogRef.current);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    saveHistoryToLocalStorageSafely(HISTORY_STORAGE_KEY, CATALOG_STORAGE_KEY, history);
    if (hasHydratedIdbHistoryRef.current) {
      void writeIdbValue('history', history);
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(catalog));
    } catch {
      // Ignore storage quota errors; IndexedDB retains full catalog
    }
    if (hasHydratedIdbCatalogRef.current) {
      void writeIdbValue('catalog', catalog);
    }
  }, [catalog]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const availableW = Math.max(260, rect.width - 48);
      const availableH = Math.max(200, rect.height - 76);
      const scaleW = availableW / SHEET_WIDTH_PX;
      const scaleH = availableH / SHEET_HEIGHT_PX;
      const next = Math.min(scaleW, scaleH, 1.05);
      setFitScale(Math.max(0.28, Number(next.toFixed(3))));
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isPreviewOnly, mobileTab]);

  useEffect(() => {
    if (!feedbackMessage) return;
    const timer = window.setTimeout(() => setFeedbackMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedbackMessage]);

  useEffect(() => {
    try {
      if (editingHistoryId) {
        localStorage.setItem(EDITING_HISTORY_ID_KEY, editingHistoryId);
      } else {
        localStorage.removeItem(EDITING_HISTORY_ID_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [editingHistoryId]);

  useEffect(() => {
    try {
      if (dpInput) {
        localStorage.setItem(DP_INPUT_STORAGE_KEY, dpInput);
      } else {
        localStorage.removeItem(DP_INPUT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [dpInput]);

  useEffect(() => {
    try {
      localStorage.setItem(BASIC_BESI_RULES_STORAGE_KEY, JSON.stringify(basicRules));
    } catch {
      // Ignore storage quota errors
    }
  }, [basicRules]);

  useEffect(() => {
    try {
      if (basicSourceLabel) {
        localStorage.setItem(BASIC_SOURCE_LABEL_KEY, basicSourceLabel);
      } else {
        localStorage.removeItem(BASIC_SOURCE_LABEL_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [basicSourceLabel]);

  const summary = resolveInvoiceSummary(invoice, catalog, {
    basicPrice: invoice.basicPrice,
    basicRules,
  });

  const syncRecordToFirestore = useCallback(
    (record: SavedInvoiceRecord, errorMessage = 'Gagal menyimpan nota ke riwayat bersama.') => {
      const safeId = toSafeInvoiceDocId(record.id);
      const nextCount = (pendingSyncCountsRef.current.get(safeId) ?? 0) + 1;
      pendingSyncCountsRef.current.set(safeId, nextCount);

      void upsertSharedInvoice(record)
        .then(() => {
          syncedRemoteIdsRef.current.add(safeId);
          saveSyncedRemoteIds(syncedRemoteIdsRef.current);
        })
        .catch(() => {
          setSharedHistoryError(errorMessage);
        })
        .finally(() => {
          const current = pendingSyncCountsRef.current.get(safeId) ?? 0;
          if (current <= 1) {
            pendingSyncCountsRef.current.delete(safeId);
          } else {
            pendingSyncCountsRef.current.set(safeId, current - 1);
          }
        });
    },
    [],
  );

  // Subscribe to shared team invoice history in Firestore once authenticated
  useEffect(() => {
    if (!isGoogleSignedIn) {
      setSharedHistoryError(null);
      return;
    }

    const unsubscribe = subscribeToSharedInvoices(
      (remoteRecords, { fromCache }) => {
        setSharedHistoryError(null);
        const result = reconcileRemoteAndLocalHistory({
          remoteRecords,
          localRecords: historyRef.current,
          syncedRemoteIds: syncedRemoteIdsRef.current,
          pendingSyncIds: new Set(pendingSyncCountsRef.current.keys()),
          deletedIds: deletedHistoryIdsRef.current,
          fromCache,
        });

        syncedRemoteIdsRef.current = result.nextSyncedRemoteIds;
        saveSyncedRemoteIds(result.nextSyncedRemoteIds);

        historyRef.current = result.mergedRecords;
        setHistory(result.mergedRecords);

        if (!fromCache) {
          for (const rec of result.recordsToUpload) {
            syncRecordToFirestore(
              rec,
              'Sebagian riwayat lokal gagal diunggah ke server. Perubahan tetap tersimpan secara lokal.',
            );
          }
        }
      },
      () => {
        setSharedHistoryError(
          'Gagal menyinkronkan riwayat nota bersama dari server. Perubahan tetap tersimpan secara lokal.',
        );
      },
    );

    return () => {
      unsubscribe();
    };
  }, [isGoogleSignedIn, syncRecordToFirestore]);

  // When editing an existing history nota, automatically keep that record updated in place
  useEffect(() => {
    if (!editingHistoryId) return;
    const existing = historyRef.current.find((r) => r.id === editingHistoryId);
    if (!existing) return;

    const nextLabel = buildInvoiceSummaryLabel(invoice);
    const nextTotal = summary.grandTotal;
    if (
      existing.label === nextLabel &&
      existing.total === nextTotal &&
      JSON.stringify(existing.data) === JSON.stringify(invoice)
    ) {
      return;
    }

    const updatedRecord: SavedInvoiceRecord = {
      ...existing,
      savedAt: new Date().toISOString(),
      label: nextLabel,
      total: nextTotal,
      creatorColor: invoice.creatorColor || DEFAULT_CREATOR_COLOR,
      data: invoice,
    };

    const nextHistory = historyRef.current.map((rec) =>
      rec.id === editingHistoryId ? updatedRecord : rec,
    );
    historyRef.current = nextHistory;
    setHistory(nextHistory);

    if (isGoogleSignedIn) {
      if (pendingFirestoreSyncRef.current !== null) {
        window.clearTimeout(pendingFirestoreSyncRef.current);
      }
      pendingFirestoreSyncRef.current = window.setTimeout(() => {
        pendingFirestoreSyncRef.current = null;
        syncRecordToFirestore(updatedRecord, 'Gagal menyimpan perubahan nota ke riwayat bersama.');
      }, 700);
    }
  }, [invoice, editingHistoryId, summary.grandTotal, isGoogleSignedIn, syncRecordToFirestore]);

  const activeScale = zoomMode === 'fit' ? fitScale : zoomMode === '75' ? 0.75 : 1;

  const handleCommitItem = (draft: Omit<InvoiceItem, 'id'>, editingItemId: string | null) => {
    setInvoice((prev) => ({
      ...prev,
      items: commitItemToList(prev.items, draft, editingItemId),
    }));
  };

  const handleRemoveItem = (id: string) => {
    setInvoice((prev) => ({
      ...prev,
      items: removeItemFromList(prev.items, id),
    }));
  };

  const handleMoveItem = (index: number, direction: -1 | 1) => {
    setInvoice((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.items.length) return prev;
      const nextItems = [...prev.items];
      const [moved] = nextItems.splice(index, 1);
      nextItems.splice(target, 0, moved);
      return { ...prev, items: nextItems };
    });
  };

  const handleToggleItemDelivered = (id: string) => {
    setInvoice((prev) => ({
      ...prev,
      items: toggleItemDeliveredInList(prev.items, id),
    }));
  };

  const handleToggleAllDelivered = (delivered: boolean) => {
    setInvoice((prev) => ({
      ...prev,
      items: setAllItemsDeliveredInList(prev.items, delivered),
    }));
  };

  const handleUpdateAttention = (id: string, patch: Partial<AttentionLine>) => {
    setInvoice((prev) => ({
      ...prev,
      attentionLines: prev.attentionLines.map((line) =>
        line.id === id ? { ...line, ...patch } : line,
      ),
    }));
  };

  const handleResetTemplate = () => {
    isAutoDateRef.current = true;
    setEditingHistoryId(null);
    setDpInput('');
    setRecipientNameError(null);
    const keptColor = invoice.creatorColor || loadPreferredCreatorColor();
    const keptBasic = invoice.basicPrice ?? loadPreferredBasicPrice();
    savePreferredCreatorColor(keptColor);
    setInvoice(createDefaultInvoice(new Date(), keptColor, keptBasic));
    setFeedbackMessage('Membuat nota baru');
  };

  const handleLoadSample = () => {
    isAutoDateRef.current = true;
    setEditingHistoryId(null);
    setDpInput('');
    setRecipientNameError(null);
    setInvoice(createSampleInvoice());
    if (catalog.length === 0) {
      setCatalog(createSampleCatalog());
    }
    setFeedbackMessage('Contoh data & database 6-sheet dimuat');
  };

  const handleSaveToHistory = () => {
    if (!requireRecipientName()) return;
    const currentHistory = historyRef.current;
    const isUpdatingExisting = Boolean(
      editingHistoryId && currentHistory.some((rec) => rec.id === editingHistoryId),
    );
    const { records: nextRecords, savedId } = upsertHistoryRecord(currentHistory, editingHistoryId, {
      savedAt: new Date().toISOString(),
      label: buildInvoiceSummaryLabel(invoice),
      total: summary.grandTotal,
      creatorColor: invoice.creatorColor || DEFAULT_CREATOR_COLOR,
      data: invoice,
    });
    historyRef.current = nextRecords;
    setHistory(nextRecords);
    setEditingHistoryId(savedId);
    const savedRec = nextRecords.find((r) => r.id === savedId);
    if (savedRec && isGoogleSignedIn) {
      if (pendingFirestoreSyncRef.current !== null) {
        window.clearTimeout(pendingFirestoreSyncRef.current);
        pendingFirestoreSyncRef.current = null;
      }
      syncRecordToFirestore(savedRec, 'Gagal menyimpan nota ke riwayat bersama.');
    }
    setFeedbackMessage(
      isUpdatingExisting
        ? 'Perubahan nota diperbarui di riwayat'
        : 'Tersimpan ke riwayat',
    );
  };

  const handleDeleteHistory = (id: string) => {
    const safeId = toSafeInvoiceDocId(id);
    deletedHistoryIdsRef.current.add(safeId);
    syncedRemoteIdsRef.current.delete(safeId);
    saveSyncedRemoteIds(syncedRemoteIdsRef.current);
    const next = historyRef.current.filter(
      (item) => item.id !== id && toSafeInvoiceDocId(item.id) !== safeId,
    );
    historyRef.current = next;
    setHistory(next);
    if (editingHistoryId === id) {
      setEditingHistoryId(null);
    }
    if (isGoogleSignedIn) {
      void deleteSharedInvoice(id).catch(() => {
        setSharedHistoryError('Gagal menghapus nota dari riwayat bersama.');
      });
    }
  };

  const handleReplaceCatalog = useCallback((products: CatalogProduct[], silent = false) => {
    setCatalog(products);
    setInvoice((prev) => {
      const modeCatalog = getCatalogProductsForMode(products, Boolean(prev.isPpnMode));
      return {
        ...prev,
        items: prev.items.map((item) => {
          const match = modeCatalog.find(
            (p) =>
              p.name.trim().replace(/\s+/g, ' ').toLowerCase() ===
              item.name.trim().replace(/\s+/g, ' ').toLowerCase(),
          );
          if (!match) return item;
          if (item.isManualPrice) {
            return {
              ...item,
              unit: item.unit.trim() || match.unit,
            };
          }
          return {
            ...item,
            unit: match.unit,
            price: match.defaultPrice ?? item.price,
            tierPrices: match.tierPrices,
          };
        }),
      };
    });
    if (!silent) {
      setFeedbackMessage(`Database barang diperbarui (${products.length} item)`);
    }
  }, []);

  const applyImportedBasicData = useCallback(
    (rules: BasicBesiRule[], sheetBasicPrice?: string, hasCustomSheet = false) => {
      if (rules.length > 0) {
        basicRulesRef.current = rules;
        setBasicRules(rules);
        setBasicSourceLabel('Sheet CUSTOM');
      }
      if (hasCustomSheet) {
        const nextSheetBasic = sheetBasicPrice?.trim() ?? '';
        const prevSheetBasic = lastSheetBasicPriceRef.current;
        if (nextSheetBasic && nextSheetBasic !== prevSheetBasic) {
          savePreferredBasicPrice(nextSheetBasic);
          setInvoice((prev) => ({ ...prev, basicPrice: nextSheetBasic }));
        } else if (!nextSheetBasic && prevSheetBasic !== '') {
          savePreferredBasicPrice('');
          setInvoice((prev) => {
            const { basicPrice: _removed, ...rest } = prev;
            return rest;
          });
        }
        lastSheetBasicPriceRef.current = nextSheetBasic;
      }
    },
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem(GSHEET_CONFIG_STORAGE_KEY, JSON.stringify(sheetConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [sheetConfig]);

  useEffect(() => {
    return initGoogleAuth((authState) => {
      setIsGoogleSignedIn(authState.isSignedIn);
      setHasSheetsAccessToken(authState.hasActiveSyncToken);
      setGoogleUserEmail(authState.userLabel);
      if (authState.hasActiveSyncToken) {
        setPrivateSheetNeedsAuth(false);
        setSheetStatus((prev) => (prev?.type === 'error' ? null : prev));
      }
    });
  }, []);

  const syncGoogleSheet = useCallback(
    async (overrideInput?: string, silent = false) => {
      const targetInput = (overrideInput ?? sheetConfig.spreadsheetInput) || sheetConfig.spreadsheetId;
      if (!targetInput.trim() || isSyncingRef.current) return;

      isSyncingRef.current = true;
      setIsSyncingSheet(true);
      if (!silent) setSheetStatus(null);

      try {
        let result;
        let accessToken = getInMemoryAccessToken();

        if (accessToken) {
          try {
            result = await fetchCatalogFromGoogleSheet(targetInput, accessToken);
          } catch (firstErr) {
            if (firstErr instanceof GoogleSheetsAuthExpiredError) {
              clearInMemoryAccessToken();
              setHasSheetsAccessToken(false);
              accessToken = null;
            } else {
              throw firstErr;
            }
          }
        }

        if (!result) {
          try {
            result = await fetchCatalogFromPublicGoogleSheet(targetInput);
            setPrivateSheetNeedsAuth(false);
          } catch (publicErr) {
            if (publicErr instanceof PublicSheetPrivateError) {
              if (silent) {
                setPrivateSheetNeedsAuth(true);
                setSheetStatus({
                  type: 'error',
                  text: publicErr.message,
                });
                return;
              }

              setIsSigningInGoogle(true);
              try {
                const authRes = await googleSignInForSheets(googleUserEmail);
                accessToken = authRes.accessToken;
                setIsGoogleSignedIn(true);
                setHasSheetsAccessToken(true);
                setPrivateSheetNeedsAuth(false);
                setGoogleUserEmail(authRes.user.email ?? authRes.user.displayName ?? 'Akun Google');
                result = await fetchCatalogFromGoogleSheet(targetInput, accessToken);
              } catch (authErr) {
                setSheetStatus({
                  type: 'error',
                  text: formatGoogleAuthErrorMessage(authErr),
                });
                return;
              } finally {
                setIsSigningInGoogle(false);
              }
            } else {
              throw publicErr;
            }
          }
        }

        const nextProducts = result.importResult.products;
        const nextBasicRules = result.importResult.basicRules;
        const hasCustomSheet = result.importResult.hasCustomBasicSheet;
        if (nextProducts.length === 0 && nextBasicRules.length === 0) {
          if (!silent) {
            setSheetStatus({
              type: 'error',
              text: 'Spreadsheet terbaca, tetapi belum ditemukan baris barang atau sheet CUSTOM. Pastikan ada kolom NAMA BARANG atau sheet CUSTOM untuk Harga Basic.',
            });
          }
          return;
        }

        setPrivateSheetNeedsAuth(false);
        const catalogChanged =
          nextProducts.length > 0 &&
          catalogSignature(catalogRef.current) !== catalogSignature(nextProducts);
        const basicRulesChanged =
          nextBasicRules.length > 0 &&
          basicRulesSignature(basicRulesRef.current) !== basicRulesSignature(nextBasicRules);
        const nextSheetBasic = result.importResult.sheetBasicPrice?.trim() ?? '';
        const sheetBasicChanged =
          hasCustomSheet && nextSheetBasic !== lastSheetBasicPriceRef.current;

        const nowIso = new Date().toISOString();
        setSheetConfig((prev) => ({
          ...prev,
          spreadsheetInput: overrideInput ?? (prev.spreadsheetInput || result.spreadsheetId),
          spreadsheetId: result.spreadsheetId,
          spreadsheetTitle: result.spreadsheetTitle,
          lastSyncedAt: nowIso,
        }));

        if (nextProducts.length > 0 && (catalogChanged || !silent)) {
          handleReplaceCatalog(nextProducts, silent && !catalogChanged);
        }
        if (
          (nextBasicRules.length > 0 && (basicRulesChanged || !silent)) ||
          sheetBasicChanged
        ) {
          applyImportedBasicData(
            nextBasicRules,
            result.importResult.sheetBasicPrice,
            hasCustomSheet,
          );
        }

        if (silent && (catalogChanged || basicRulesChanged || sheetBasicChanged)) {
          const customNote =
            basicRulesChanged || sheetBasicChanged ? ' & sheet CUSTOM Harga Basic' : '';
          setFeedbackMessage(
            `Database otomatis diperbarui dari Google Sheets (${nextProducts.length} item${customNote})`,
          );
        }

        const customInfo =
          nextBasicRules.length > 0
            ? ` · ${nextBasicRules.length} besi CUSTOM`
            : '';
        const warning =
          result.importResult.invalidUnitCount > 0
            ? ` — ${result.importResult.invalidUnitCount} satuan disesuaikan ke PCS`
            : '';
        setSheetStatus({
          type: 'success',
          text: `Tersinkron dengan "${result.spreadsheetTitle}" (${nextProducts.length} barang${customInfo} · Sheet: ${result.importResult.detectedSheets.join(', ')})${warning}.`,
        });
      } catch (err) {
        if (err instanceof GoogleSheetsAuthExpiredError) {
          clearInMemoryAccessToken();
          setHasSheetsAccessToken(false);
          setPrivateSheetNeedsAuth(true);
        }
        if (!silent || err instanceof GoogleSheetsAuthExpiredError) {
          setSheetStatus({
            type: 'error',
            text: err instanceof Error ? err.message : 'Gagal menyinkronkan Google Sheets.',
          });
        }
      } finally {
        isSyncingRef.current = false;
        setIsSyncingSheet(false);
      }
    },
    [
      applyImportedBasicData,
      googleUserEmail,
      handleReplaceCatalog,
      sheetConfig.spreadsheetId,
      sheetConfig.spreadsheetInput,
    ],
  );

  // Automatic background sync (runs immediately, every 15s + when returning to tab)
  useEffect(() => {
    if (!sheetConfig.autoSync || !sheetConfig.spreadsheetId) return;
    if (!hasSheetsAccessToken && privateSheetNeedsAuth) return;

    const triggerAutoSync = () => {
      const now = Date.now();
      if (now - lastAutoSyncAttemptRef.current < 2_000) return;
      lastAutoSyncAttemptRef.current = now;
      void syncGoogleSheet(sheetConfig.spreadsheetId, true);
    };

    const initialTimer = window.setTimeout(triggerAutoSync, 500);

    const interval = window.setInterval(() => {
      lastAutoSyncAttemptRef.current = Date.now();
      void syncGoogleSheet(sheetConfig.spreadsheetId, true);
    }, 15_000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerAutoSync();
      }
    };

    window.addEventListener('focus', triggerAutoSync);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      window.removeEventListener('focus', triggerAutoSync);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    hasSheetsAccessToken,
    privateSheetNeedsAuth,
    sheetConfig.autoSync,
    sheetConfig.spreadsheetId,
    syncGoogleSheet,
  ]);

  const handleGoogleSignIn = async () => {
    setIsSigningInGoogle(true);
    setSheetStatus(null);
    try {
      const res = await googleSignInForSheets(googleUserEmail);
      setGoogleUserEmail(res.user.email ?? res.user.displayName ?? 'Akun Google');
      setIsGoogleSignedIn(true);
      setHasSheetsAccessToken(true);
      setPrivateSheetNeedsAuth(false);
      const savedTarget = sheetConfig.spreadsheetInput || sheetConfig.spreadsheetId;
      if (savedTarget && extractSpreadsheetId(savedTarget)) {
        await syncGoogleSheet(savedTarget, false);
      }
    } catch (err) {
      setSheetStatus({
        type: 'error',
        text: formatGoogleAuthErrorMessage(err),
      });
    } finally {
      setIsSigningInGoogle(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleSignOut();
    setIsGoogleSignedIn(false);
    setHasSheetsAccessToken(false);
    setPrivateSheetNeedsAuth(false);
    setGoogleUserEmail(null);
    setSheetStatus(null);
  };

  const handleUpdateSheetConfig = (patch: Partial<GoogleSheetLinkConfig>) => {
    if (typeof patch.spreadsheetInput === 'string' || patch.autoSync) {
      setPrivateSheetNeedsAuth(false);
    }
    setSheetConfig((prev) => {
      const next = { ...prev, ...patch };
      if (typeof patch.spreadsheetInput === 'string') {
        const extracted = extractSpreadsheetId(patch.spreadsheetInput);
        if (extracted) {
          next.spreadsheetId = extracted;
        } else if (!patch.spreadsheetInput.trim()) {
          next.spreadsheetId = '';
          next.spreadsheetTitle = '';
          next.lastSyncedAt = null;
        }
      }
      return next;
    });
  };

  const handleDisconnectSheet = () => {
    setPrivateSheetNeedsAuth(false);
    setSheetConfig(DEFAULT_SHEET_CONFIG);
    setSheetStatus(null);
  };

  const handleAddCatalogProduct = (product: CatalogProduct) => {
    setCatalog((prev) => [product, ...prev]);
  };

  const handleDeleteCatalogProduct = (id: string) => {
    setCatalog((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearCatalog = () => {
    setCatalog([]);
    setFeedbackMessage('Database barang dikosongkan');
  };

  const handlePrint = () => {
    if (!requireRecipientName()) return;
    window.print();
  };

  const handleDownloadPng = () => {
    if (!requireRecipientName()) return;
    downloadInvoiceAsPng(invoice, catalog, basicRules);
    setFeedbackMessage('PNG horizontal berhasil diunduh');
  };

  const handleFinishAndCopyPng = async () => {
    if (isCopyingPng) return;
    if (!requireRecipientName()) return;
    setIsCopyingPng(true);
    const snapshotInvoice = invoice;
    const snapshotTotal = summary.grandTotal;
    const hadContent = hasInvoiceContent(snapshotInvoice);

    try {
      const copyResult = await copyInvoicePngToClipboard(snapshotInvoice, catalog, basicRules);
      const finalized = finalizeInvoiceToHistory(
        historyRef.current,
        editingHistoryId,
        snapshotInvoice,
        snapshotTotal,
      );
      historyRef.current = finalized.records;
      setHistory(finalized.records);
      setEditingHistoryId(finalized.nextEditingHistoryId);
      if (hadContent && isGoogleSignedIn) {
        const targetRecord =
          (editingHistoryId
            ? finalized.records.find((r) => r.id === editingHistoryId)
            : finalized.records[0]) ?? null;
        if (targetRecord) {
          if (pendingFirestoreSyncRef.current !== null) {
            window.clearTimeout(pendingFirestoreSyncRef.current);
            pendingFirestoreSyncRef.current = null;
          }
          syncRecordToFirestore(targetRecord, 'Gagal menyimpan nota ke riwayat bersama.');
        }
      }
      isAutoDateRef.current = true;
      savePreferredCreatorColor(finalized.nextInvoice.creatorColor);
      const keptBasic = snapshotInvoice.basicPrice?.trim() || loadPreferredBasicPrice().trim();
      setInvoice(
        keptBasic ? { ...finalized.nextInvoice, basicPrice: keptBasic } : finalized.nextInvoice,
      );
      setDpInput('');

      if (copyResult === 'copied') {
        setFeedbackMessage(
          hadContent
            ? 'PNG otomatis disalin (Ctrl+V) · Nota masuk riwayat & direset'
            : 'PNG disalin ke clipboard (Ctrl+V) · Nota direset',
        );
      } else {
        setFeedbackMessage(
          hadContent
            ? 'PNG diunduh (izin clipboard dibatasi) · Nota masuk riwayat & direset'
            : 'PNG diunduh · Nota direset',
        );
      }
    } finally {
      setIsCopyingPng(false);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-slate-100 text-slate-900">
      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-3 lg:gap-6 no-print">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Proforma Invoice
        </span>

        <nav
          aria-label="Aksi dokumen"
          data-testid="desktop-actions-scroll"
          className="hidden md:flex flex-1 min-w-0 overflow-x-auto touch-pan-x scrollbar-none items-center"
        >
          <div className="flex items-center gap-4 lg:gap-5 w-max mx-auto px-1 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => {
                setCatalogInitialTab('catalog');
                setIsCatalogOpen(true);
              }}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Database Barang ({catalog.length})
            </button>
            <button
              type="button"
              data-testid="open-pl-tb-btn"
              onClick={() => setIsPriceListTbOpen(true)}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer font-semibold text-emerald-700"
            >
              PL TB
            </button>
            <button
              type="button"
              onClick={handleLoadSample}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Muat Contoh
            </button>
            <button
              type="button"
              onClick={handleResetTemplate}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Nota Baru
            </button>
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Riwayat ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setIsPreviewOnly((v) => !v)}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              {isPreviewOnly ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  Tampilkan Editor
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  Preview Penuh
                </>
              )}
            </button>
          </div>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 sm:px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            Cetak / PDF
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher & Scrollable Compact Actions */}
      <div className="lg:hidden shrink-0 bg-white border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-2 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setMobileTab('preview')}
            className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mobileTab === 'preview'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Preview Horizontal
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('editor')}
            className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              mobileTab === 'editor'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Edit Data
          </button>
        </div>

        <nav
          aria-label="Menu aksi cepat"
          data-testid="mobile-actions-scroll"
          className="md:hidden flex-1 min-w-0 overflow-x-auto touch-pan-x scrollbar-none flex items-center gap-1.5 pl-1"
        >
          <button
            type="button"
            onClick={() => {
              setCatalogInitialTab('catalog');
              setIsCatalogOpen(true);
            }}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Database ({catalog.length})
          </button>
          <button
            type="button"
            data-testid="mobile-open-pl-tb-btn"
            onClick={() => setIsPriceListTbOpen(true)}
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md px-2.5 py-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            PL TB
          </button>
          <button
            type="button"
            onClick={handleLoadSample}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Muat Contoh
          </button>
          <button
            type="button"
            onClick={handleResetTemplate}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Nota Baru
          </button>
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Riwayat ({history.length})
          </button>
        </nav>
      </div>

      {/* Main Split Workspace */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Editor Sidebar */}
        {!isPreviewOnly && (
          <div className={`${mobileTab === 'editor' ? 'flex' : 'hidden'} lg:flex h-full min-h-0`}>
            <EditorPanel
              data={invoice}
              catalog={catalog}
              basicRules={basicRules}
              dpInput={dpInput}
              editingHistoryLabel={
                editingHistoryId
                  ? history.find((r) => r.id === editingHistoryId)?.label ?? null
                  : null
              }
              recipientNameError={recipientNameError}
              onRecipientNameBlurEmpty={() =>
                setRecipientNameError(REQUIRED_RECIPIENT_NAME_NOTIFICATION)
              }
              onDpChange={setDpInput}
              onStartNewNota={handleResetTemplate}
              onOpenCatalog={() => {
                setCatalogInitialTab('catalog');
                setIsCatalogOpen(true);
              }}
              onOpenBasicConfig={() => {
                setCatalogInitialTab('basic');
                setIsCatalogOpen(true);
              }}
              onChange={handleInvoiceChange}
              onCommitItem={handleCommitItem}
              onRemoveItem={handleRemoveItem}
              onMoveItem={handleMoveItem}
              onToggleItemDelivered={handleToggleItemDelivered}
              onToggleAllDelivered={handleToggleAllDelivered}
              onUpdateAttention={handleUpdateAttention}
            />
          </div>
        )}

        {/* Right Horizontal A4 Preview Stage */}
        <section
          aria-label="Kanvas Pratinjau Horizontal"
          className={`${
            mobileTab === 'preview' || isPreviewOnly ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-slate-200/75`}
        >
          {/* Preview Utility Bar */}
          <div className="shrink-0 bg-white/90 backdrop-blur border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 sm:gap-3 no-print">
            <div className="w-full sm:w-auto min-w-0 overflow-x-auto touch-pan-x scrollbar-none flex items-center gap-2.5 sm:gap-3 text-xs text-slate-600">
              <span className="font-medium text-slate-800 whitespace-nowrap">
                A4 Landscape (297 × 210 mm)
              </span>
              {(() => {
                const isPpn = Boolean(invoice.isPpnMode);
                const activeCode = isPpn
                  ? invoice.ppnPriceCode === undefined
                    ? 'AUTO'
                    : invoice.ppnPriceCode
                  : invoice.priceCode;
                if (!isPpn && activeCode !== 'AUTO' && !activeCode) return null;
                const modeLabel =
                  activeCode === 'AUTO'
                    ? summary.effectiveCode
                      ? `Auto (${summary.effectiveCode}jt)`
                      : 'Auto (Normal)'
                    : activeCode === 'TB'
                      ? 'Kode: TB (40jt)'
                      : activeCode
                        ? `Kode: ${activeCode}jt`
                        : 'Normal';
                return (
                  <>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                    <span
                      data-testid="preview-price-mode-badge"
                      className={`font-semibold whitespace-nowrap ${
                        isPpn ? 'text-sky-800' : 'text-slate-900'
                      }`}
                    >
                      {isPpn ? `PPN · ${modeLabel}` : modeLabel}
                    </span>
                  </>
                );
              })()}
              {parseNumericInput(invoice.basicPrice ?? '') > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span
                    data-testid="preview-basic-badge"
                    className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 font-semibold text-emerald-800 whitespace-nowrap"
                  >
                    Basic Besi: Rp {formatBasicPriceNumber(parseNumericInput(invoice.basicPrice ?? ''))}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <span className="font-mono-tabular whitespace-nowrap">
                Total: <strong className="text-slate-900">Rp {formatRupiahNumber(summary.grandTotal)}</strong>
              </span>
              {feedbackMessage && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span role="status" className="text-emerald-700 font-medium">
                    {feedbackMessage}
                  </span>
                </>
              )}
            </div>

            <div className="w-full sm:w-auto min-w-0 overflow-x-auto touch-pan-x scrollbar-none flex items-center gap-2">
              <div
                role="group"
                aria-label="Skala pratinjau"
                className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md border border-slate-200"
              >
                <button
                  type="button"
                  onClick={() => setZoomMode('fit')}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    zoomMode === 'fit'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => setZoomMode('75')}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    zoomMode === '75'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  75%
                </button>
                <button
                  type="button"
                  onClick={() => setZoomMode('100')}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    zoomMode === '100'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  100%
                </button>
              </div>

              <button
                type="button"
                onClick={handleSaveToHistory}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                {editingHistoryId && history.some((r) => r.id === editingHistoryId)
                  ? 'Simpan Perubahan'
                  : 'Simpan'}
              </button>

              <button
                type="button"
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh PNG
              </button>
            </div>
          </div>

          {/* Sheet Canvas Container + Bottom-Right Finish & Copy PNG Action */}
          <div className="relative flex-1 min-h-0 flex flex-col">
            {recipientNameError && (
              <div
                role="alert"
                data-testid="recipient-name-alert"
                className="mx-4 mt-3 shrink-0 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 shadow-sm flex items-center justify-between gap-3 no-print"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
                  <p className="font-medium">
                    <strong className="font-semibold">Kolom Nama Pemesan wajib diisi!</strong>{' '}
                    Tanyakan nama dengan menggunakan{' '}
                    <code className="rounded bg-red-100 px-1 py-0.5 font-mono font-semibold text-red-950">
                      /tanya
                    </code>{' '}
                    di WA.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRecipientNameError(null)}
                  aria-label="Tutup notifikasi nama wajib diisi"
                  className="p-1 rounded text-red-700 hover:bg-red-100 hover:text-red-950 shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
            <div
              ref={stageRef}
              data-testid="preview-stage-scroll"
              className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 pb-20 flex touch-pan-x touch-pan-y"
            >
              <div className="m-auto shrink-0">
                <InvoiceSheet
                  data={invoice}
                  catalog={catalog}
                  basicRules={basicRules}
                  scale={activeScale}
                />
              </div>
            </div>

            <div className="absolute bottom-4 right-5 z-20 no-print">
              <button
                type="button"
                data-testid="finish-copy-png-btn"
                disabled={isCopyingPng}
                onClick={handleFinishAndCopyPng}
                title="Cetak nota jadi PNG, salin otomatis ke clipboard (Ctrl+V), simpan ke riwayat, lalu reset nota"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-lg ring-1 ring-white/15 hover:bg-slate-800 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                {isCopyingPng ? 'Menyalin PNG...' : 'Selesai & Copy PNG'}
              </button>
            </div>
          </div>
        </section>
      </main>

      <CatalogModal
        isOpen={isCatalogOpen}
        initialTab={catalogInitialTab}
        products={catalog}
        basicPrice={invoice.basicPrice ?? ''}
        basicRules={basicRules}
        isGoogleConnected={isGoogleSignedIn}
        hasActiveSyncToken={hasSheetsAccessToken}
        googleUserEmail={googleUserEmail}
        isSigningInGoogle={isSigningInGoogle}
        isSyncingSheet={isSyncingSheet}
        sheetConfig={sheetConfig}
        sheetStatus={sheetStatus}
        onGoogleSignIn={() => void handleGoogleSignIn()}
        onGoogleSignOut={() => void handleGoogleSignOut()}
        onUpdateSheetConfig={handleUpdateSheetConfig}
        onSyncSheetNow={(overrideInput) => void syncGoogleSheet(overrideInput, false)}
        onDisconnectSheet={handleDisconnectSheet}
        onBasicPriceChange={(value) => {
          if (value.trim() === '') {
            const { basicPrice: _removed, ...rest } = invoice;
            handleInvoiceChange(rest);
          } else {
            handleInvoiceChange({ ...invoice, basicPrice: value });
          }
        }}
        onUpdateBasicRules={(rules) => {
          setBasicRules(rules);
          setBasicSourceLabel(null);
        }}
        onResetBasicRules={() => {
          setBasicRules(createDefaultBasicBesiRules());
          setBasicSourceLabel(null);
          setFeedbackMessage('Rumus & berat besi dikembalikan ke default');
        }}
        basicSourceLabel={basicSourceLabel}
        onImportBasicRules={applyImportedBasicData}
        onClose={() => setIsCatalogOpen(false)}
        onReplaceCatalog={(products) => handleReplaceCatalog(products, false)}
        onAddProduct={handleAddCatalogProduct}
        onDeleteProduct={handleDeleteCatalogProduct}
        onClearCatalog={handleClearCatalog}
      />

      <HistoryModal
        isOpen={isHistoryOpen}
        records={history}
        activeRecordId={editingHistoryId}
        isSharedConnected={isGoogleSignedIn}
        sharedError={sharedHistoryError}
        onSignInGoogle={() => void handleGoogleSignIn()}
        onClose={() => setIsHistoryOpen(false)}
        onLoad={(record) => {
          const loaded = normalizeLoadedInvoice(record.data);
          isAutoDateRef.current = loaded.dateText === syncDateTextToToday(loaded.dateText);
          setEditingHistoryId(record.id);
          setDpInput('');
          setRecipientNameError(
            isRecipientNameValid(loaded) ? null : REQUIRED_RECIPIENT_NAME_NOTIFICATION,
          );
          setInvoice(loaded);
          setFeedbackMessage(`Mengedit nota "${record.label}"`);
        }}
        onDelete={handleDeleteHistory}
      />

      <PriceListTbModal
        isOpen={isPriceListTbOpen}
        catalog={catalog}
        basicPrice={invoice.basicPrice}
        basicRules={basicRules}
        defaultIsPpnMode={Boolean(invoice.isPpnMode)}
        onClose={() => setIsPriceListTbOpen(false)}
        onNotify={(msg) => setFeedbackMessage(msg)}
      />
    </div>
  );
}
