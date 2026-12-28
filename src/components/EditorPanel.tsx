import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, Calculator, Check, CornerDownLeft, Database, Pencil, Trash2, X } from 'lucide-react';
import type {
  AttentionLine,
  BasicBesiRule,
  CatalogProduct,
  InvoiceData,
  InvoiceItem,
  PriceTierCode,
  TierPriceMap,
} from '../types/invoice';
import {
  type BasicPricingContext,
  COMMON_DATABASE_UNITS,
  CREATOR_COLOR_PRESETS,
  DEFAULT_CREATOR_COLOR,
  PRICE_TIER_CODES,
  findCatalogMatch,
  formatBasicPriceNumber,
  formatRupiahNumber,
  formatTodayPlaceDate,
  getCatalogProductsForMode,
  getSearchTokens,
  isInvoiceItemEmpty,
  normalizeDatabaseUnit,
  normalizePriceCode,
  parseNumericInput,
  resolveDeliveredSummary,
  resolveDpCalculation,
  resolveEffectiveBasicUnitPrice,
  resolveInvoiceSummary,
  resolveItemPricing,
  resolveItemUnit,
  searchCatalogProducts,
  syncDateTextToToday,
} from '../utils/invoiceLogic';

function renderHighlightedProductName(name: string, query: string) {
  const tokens = Array.from(new Set(getSearchTokens(query))).sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return name;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = name.split(regex);
  return parts.map((part, idx) =>
    tokens.some((t) => part.toLowerCase() === t) ? (
      <mark key={idx} className="bg-amber-100 text-slate-950 font-semibold rounded-xs px-0.5">
        {part}
      </mark>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

interface DraftItemState {
  name: string;
  unit: string;
  qty: string;
  price: string;
  manualPrice: string;
  tierPrices?: TierPriceMap;
  isManualPrice: boolean;
  isManualUnit: boolean;
}

const EMPTY_DRAFT: DraftItemState = {
  name: '',
  unit: '',
  qty: '',
  price: '',
  manualPrice: '',
  tierPrices: undefined,
  isManualPrice: false,
  isManualUnit: false,
};

interface EditorPanelProps {
  data: InvoiceData;
  catalog: CatalogProduct[];
  basicRules: BasicBesiRule[];
  dpInput: string;
  editingHistoryLabel?: string | null;
  recipientNameError?: string | null;
  onRecipientNameBlurEmpty?: () => void;
  onDpChange: (value: string) => void;
  onStartNewNota: () => void;
  onOpenCatalog: () => void;
  onOpenBasicConfig: () => void;
  onChange: (next: InvoiceData) => void;
  onCommitItem: (draft: Omit<InvoiceItem, 'id'>, editingItemId: string | null) => void;
  onRemoveItem: (id: string) => void;
  onMoveItem: (index: number, direction: -1 | 1) => void;
  onToggleItemDelivered: (id: string) => void;
  onToggleAllDelivered: (delivered: boolean) => void;
  onUpdateAttention: (id: string, patch: Partial<AttentionLine>) => void;
}

export function EditorPanel({
  data,
  catalog,
  basicRules,
  dpInput,
  editingHistoryLabel = null,
  recipientNameError = null,
  onRecipientNameBlurEmpty,
  onDpChange,
  onStartNewNota,
  onOpenCatalog,
  onOpenBasicConfig,
  onChange,
  onCommitItem,
  onRemoveItem,
  onMoveItem,
  onToggleItemDelivered,
  onToggleAllDelivered,
  onUpdateAttention,
}: EditorPanelProps) {
  const [draft, setDraft] = useState<DraftItemState>(EMPTY_DRAFT);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [codeInputText, setCodeInputText] = useState<string>(
    data.priceCode === 'AUTO' ? 'AUTO' : data.priceCode,
  );
  const [ppnCodeInputText, setPpnCodeInputText] = useState<string>(
    (data.ppnPriceCode ?? 'AUTO') === 'AUTO' ? 'AUTO' : (data.ppnPriceCode ?? 'AUTO'),
  );
  const recipientDetailsRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const qtyInputRef = useRef<HTMLInputElement>(null);
  const suggestionListRef = useRef<HTMLDivElement>(null);
  const blurTimeoutRef = useRef<number | null>(null);

  const clearBlurTimeout = () => {
    if (blurTimeoutRef.current !== null) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = null;
    }
  };

  // Clear local draft whenever a completely different invoice record is loaded
  useEffect(() => {
    clearBlurTimeout();
    setDraft(EMPTY_DRAFT);
    setEditingItemId(null);
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
  }, [data.id]);

  useEffect(() => () => clearBlurTimeout(), []);

  const isPpnMode = Boolean(data.isPpnMode);
  const activePpnCode: PriceTierCode = data.ppnPriceCode === undefined ? 'AUTO' : data.ppnPriceCode;
  const modeCatalog = getCatalogProductsForMode(catalog, isPpnMode);
  const basicContext: BasicPricingContext = { basicPrice: data.basicPrice, basicRules };
  const basicPriceNum = parseNumericInput(data.basicPrice ?? '');
  const summary = resolveInvoiceSummary(data, catalog, basicContext);
  const deliveredSummary = resolveDeliveredSummary(data, catalog, basicContext);
  const dpCalculation = resolveDpCalculation(summary.grandTotal, dpInput);
  const activeCreatorColor = data.creatorColor || DEFAULT_CREATOR_COLOR;

  const effectiveCodeDisplay =
    normalizePriceCode(codeInputText) === data.priceCode
      ? codeInputText
      : data.priceCode === 'AUTO'
        ? 'AUTO'
        : data.priceCode;

  const effectivePpnCodeDisplay =
    normalizePriceCode(ppnCodeInputText) === activePpnCode
      ? ppnCodeInputText
      : activePpnCode === 'AUTO'
        ? 'AUTO'
        : activePpnCode;

  const handleUseTodayDate = () => {
    onChange({
      ...data,
      dateText: syncDateTextToToday(data.dateText),
    });
  };

  const handleTogglePpnMode = () => {
    clearBlurTimeout();
    const nextIsPpnMode = !isPpnMode;
    const nextModeCatalog = getCatalogProductsForMode(catalog, nextIsPpnMode);
    setDraft(EMPTY_DRAFT);
    setEditingItemId(null);
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
    onChange({
      ...data,
      isPpnMode: nextIsPpnMode,
      ppnPriceCode: data.ppnPriceCode === undefined ? 'AUTO' : data.ppnPriceCode,
      items: data.items.map((item) => {
        if (item.isManualPrice) return item;
        const match = findCatalogMatch(item.name, nextModeCatalog);
        if (!match) return item;
        return {
          ...item,
          unit: match.unit,
          price: match.defaultPrice ?? item.price,
          tierPrices: match.tierPrices,
        };
      }),
    });
  };

  const handlePriceCodeTextChange = (raw: string) => {
    setCodeInputText(raw);
    const trimmed = raw.trim().toUpperCase();
    if (trimmed === '' || trimmed === 'NORMAL' || trimmed === 'KATALOG') {
      onChange({ ...data, priceCode: '' });
      return;
    }
    const normalized = normalizePriceCode(raw);
    if (normalized !== '') {
      onChange({ ...data, priceCode: normalized });
    }
  };

  const handleSelectPriceCode = (code: PriceTierCode) => {
    setCodeInputText(code === 'AUTO' ? 'AUTO' : code);
    onChange({ ...data, priceCode: code });
  };

  const handlePpnPriceCodeTextChange = (raw: string) => {
    setPpnCodeInputText(raw);
    const trimmed = raw.trim().toUpperCase();
    if (trimmed === '' || trimmed === 'NORMAL' || trimmed === 'KATALOG') {
      onChange({ ...data, isPpnMode: true, ppnPriceCode: '' });
      return;
    }
    const normalized = normalizePriceCode(raw);
    if (normalized !== '') {
      onChange({ ...data, isPpnMode: true, ppnPriceCode: normalized });
    }
  };

  const handleSelectPpnPriceCode = (code: PriceTierCode) => {
    setPpnCodeInputText(code === 'AUTO' ? 'AUTO' : code);
    onChange({ ...data, isPpnMode: true, ppnPriceCode: code });
  };

  const handleDraftNameChange = (value: string) => {
    clearBlurTimeout();
    const exactMatch = findCatalogMatch(value, modeCatalog);
    if (exactMatch) {
      setDraft((prev) => ({
        ...prev,
        name: value,
        unit: prev.isManualUnit ? prev.unit : exactMatch.unit,
        price: prev.isManualPrice ? prev.price : (exactMatch.defaultPrice ?? prev.price),
        tierPrices: prev.isManualPrice ? undefined : exactMatch.tierPrices,
      }));
    } else {
      setDraft((prev) => ({
        ...prev,
        name: value,
        unit: !value.trim() ? '' : prev.isManualUnit ? prev.unit : '',
        isManualUnit: value.trim() ? prev.isManualUnit : false,
      }));
    }
    setIsDropdownOpen(true);
    setHighlightedIndex(-1);
  };

  const handleSelectCatalogProduct = (product: CatalogProduct, focusQty = true) => {
    clearBlurTimeout();
    setDraft((prev) => ({
      ...prev,
      name: product.name,
      unit: product.unit,
      price: product.defaultPrice ?? '',
      manualPrice: '',
      tierPrices: product.tierPrices,
      isManualPrice: false,
      isManualUnit: false,
    }));
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
    if (focusQty) {
      window.requestAnimationFrame(() => {
        qtyInputRef.current?.focus();
      });
    }
  };

  const handleCommitDraft = () => {
    clearBlurTimeout();
    const hasContent =
      draft.name.trim() !== '' ||
      draft.qty.trim() !== '' ||
      draft.price.trim() !== '' ||
      draft.manualPrice.trim() !== '';
    if (!hasContent) return;

    const match = findCatalogMatch(draft.name, modeCatalog);
    const cleanManual = draft.manualPrice.trim();
    const payload: Omit<InvoiceItem, 'id'> = {
      name: draft.name.trim(),
      unit: (draft.isManualUnit ? draft.unit : '') || match?.unit || draft.unit || '',
      qty: draft.qty.trim(),
      price: draft.isManualPrice ? draft.price.trim() : draft.price.trim() || match?.defaultPrice || '',
      ...(cleanManual ? { manualPrice: cleanManual } : {}),
      tierPrices: draft.isManualPrice ? undefined : (draft.tierPrices ?? match?.tierPrices),
      isManualPrice: draft.isManualPrice,
    };

    onCommitItem(payload, editingItemId);
    setDraft(EMPTY_DRAFT);
    setEditingItemId(null);
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  };

  const handleEntryFieldKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCommitDraft();
    }
  };

  const handleLoadItemIntoDraft = (item: InvoiceItem) => {
    const match = findCatalogMatch(item.name, modeCatalog);
    const resolvedUnit = item.unit || match?.unit || '';
    setEditingItemId(item.id);
    setDraft({
      name: item.name,
      unit: resolvedUnit,
      qty: item.qty,
      price: item.price || match?.defaultPrice || '',
      manualPrice: item.manualPrice ?? '',
      tierPrices: item.isManualPrice ? undefined : (item.tierPrices ?? match?.tierPrices),
      isManualPrice: Boolean(item.isManualPrice),
      isManualUnit: Boolean(
        item.unit &&
          match?.unit &&
          normalizeDatabaseUnit(item.unit) !== normalizeDatabaseUnit(match.unit),
      ),
    });
    setIsDropdownOpen(false);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  };

  const handleCancelEditDraft = () => {
    setEditingItemId(null);
    setDraft(EMPTY_DRAFT);
    setIsDropdownOpen(false);
    window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
  };

  const populatedItems = data.items.filter((item) => !isInvoiceItemEmpty(item));
  const unitOptions = Array.from(
    new Set([
      ...COMMON_DATABASE_UNITS,
      ...catalog.map((p) => normalizeDatabaseUnit(p.unit)).filter(Boolean),
      ...(draft.unit ? [normalizeDatabaseUnit(draft.unit) || draft.unit] : []),
    ]),
  );
  const matchingProducts =
    modeCatalog.length > 0
      ? searchCatalogProducts(modeCatalog, draft.name, { includeUnit: true, limit: 25 })
      : [];
  const showSuggestions = isDropdownOpen && matchingProducts.length > 0;

  useEffect(() => {
    if (!showSuggestions || highlightedIndex < 0) return;
    const listEl = suggestionListRef.current;
    if (!listEl) return;
    const activeEl = listEl.children[highlightedIndex] as HTMLElement | undefined;
    if (!activeEl) return;

    const listRect = listEl.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      listEl.scrollTop -= listRect.top - itemRect.top;
    } else if (itemRect.bottom > listRect.bottom) {
      listEl.scrollTop += itemRect.bottom - listRect.bottom;
    }
  }, [highlightedIndex, showSuggestions]);
  const draftCatalogMatch = findCatalogMatch(draft.name, modeCatalog);
  const draftBasicUnitPrice = !draft.isManualPrice
    ? resolveEffectiveBasicUnitPrice(draft.name, data.basicPrice, draftCatalogMatch, basicRules)
    : null;
  const displayedDraftPrice =
    draftBasicUnitPrice !== null ? String(draftBasicUnitPrice) : draft.price;
  const draftResolved = resolveItemPricing(
    {
      id: 'draft-preview',
      name: draft.name,
      unit: draft.unit,
      qty: draft.qty,
      price: draft.price,
      manualPrice: draft.manualPrice,
      tierPrices: draft.isManualPrice ? undefined : (draft.tierPrices ?? draftCatalogMatch?.tierPrices),
      isManualPrice: draft.isManualPrice,
    },
    summary.effectiveCode,
    modeCatalog,
    basicContext,
  );
  const draftHasManualPrice =
    draft.manualPrice.trim() !== '' && parseNumericInput(draft.manualPrice) > 0;
  const draftManualDiscountTotal =
    draftHasManualPrice && draftResolved.normalLineTotal > draftResolved.tierLineTotal
      ? draftResolved.normalLineTotal - draftResolved.tierLineTotal
      : 0;

  return (
    <aside
      aria-label="Panel Editor Proforma Invoice"
      className="w-full lg:w-[440px] shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-y-auto no-print"
    >
      <div className="p-5 space-y-6">
        {editingHistoryLabel && (
          <div
            role="status"
            data-testid="editing-history-banner"
            className="rounded-lg border border-slate-900/20 bg-slate-900 text-white px-3 py-2 flex items-center justify-between gap-2 text-xs"
          >
            <div className="min-w-0">
              <span className="text-slate-300">Sedang mengedit riwayat: </span>
              <strong className="font-semibold truncate">{editingHistoryLabel}</strong>
            </div>
            <button
              type="button"
              onClick={onStartNewNota}
              className="shrink-0 rounded bg-white/15 hover:bg-white/25 px-2 py-1 text-[11px] font-medium text-white cursor-pointer whitespace-nowrap"
            >
              Buat Baru
            </button>
          </div>
        )}
        {/* Section 1: Header & Recipient */}
        <section aria-labelledby="section-header-info" className="space-y-3.5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 id="section-header-info" className="text-sm font-semibold text-slate-900">
              1. Informasi Dokumen & Tujuan
            </h2>
            <button
              type="button"
              onClick={handleUseTodayDate}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Otomatis Hari Ini
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="doc-title" className="block text-xs font-medium text-slate-700 mb-1">
                Judul Dokumen
              </label>
              <input
                id="doc-title"
                type="text"
                value={data.documentTitle}
                onChange={(e) => onChange({ ...data, documentTitle: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label htmlFor="doc-date" className="block text-xs font-medium text-slate-700 mb-1">
                Tempat & Tanggal
              </label>
              <input
                id="doc-date"
                type="text"
                value={data.dateText}
                onChange={(e) => onChange({ ...data, dateText: e.target.value })}
                placeholder={formatTodayPlaceDate('Jember')}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="doc-recipient-heading" className="block text-xs font-medium text-slate-700 mb-1">
                Sapaan Tujuan
              </label>
              <input
                id="doc-recipient-heading"
                type="text"
                value={data.recipientHeading}
                onChange={(e) => onChange({ ...data, recipientHeading: e.target.value })}
                placeholder="Kepada Yth."
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label htmlFor="doc-district" className="block text-xs font-medium text-slate-700 mb-1">
                Kecamatan (Alamat Pemesan)
              </label>
              <input
                id="doc-district"
                type="text"
                enterKeyHint="next"
                value={data.district ?? ''}
                onChange={(e) => {
                  const target = e.target;
                  const start = target.selectionStart;
                  const end = target.selectionEnd;
                  onChange({ ...data, district: target.value.toUpperCase() });
                  window.requestAnimationFrame(() => {
                    if (document.activeElement === target && start !== null && end !== null) {
                      target.setSelectionRange(start, end);
                    }
                  });
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.keyCode === 13) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    recipientDetailsRef.current?.focus();
                  }
                }}
                placeholder="Contoh: SUMBERSARI"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm uppercase text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="doc-recipient-details" className="block text-xs font-medium text-slate-700">
                Nama Pemesan / Toko <span className="text-red-600" aria-hidden="true">*</span>
              </label>
              <span className="text-[11px] font-medium text-red-600">Wajib diisi</span>
            </div>
            <input
              ref={recipientDetailsRef}
              id="doc-recipient-details"
              type="text"
              enterKeyHint="next"
              required
              aria-required="true"
              aria-invalid={Boolean(recipientNameError)}
              value={data.recipientDetails}
              onChange={(e) => {
                const target = e.target;
                const start = target.selectionStart;
                const end = target.selectionEnd;
                const sanitized = target.value.replace(/[\r\n]+/g, ' ').toUpperCase();
                onChange({ ...data, recipientDetails: sanitized });
                window.requestAnimationFrame(() => {
                  if (document.activeElement === target && start !== null && end !== null) {
                    target.setSelectionRange(start, end);
                  }
                });
              }}
              onBlur={() => {
                if (!data.recipientDetails.trim()) {
                  onRecipientNameBlurEmpty?.();
                }
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.keyCode === 13) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  nameInputRef.current?.focus();
                  nameInputRef.current?.scrollIntoView({ block: 'nearest' });
                }
              }}
              placeholder="Contoh: TB. SUMBER MAKMUR"
              className={`w-full rounded-md border px-2.5 py-1.5 text-sm uppercase text-slate-900 focus:outline-none focus:ring-1 ${
                recipientNameError
                  ? 'border-red-500 bg-red-50/40 focus:border-red-600 focus:ring-red-500'
                  : 'border-slate-300 focus:border-slate-900 focus:ring-slate-900'
              }`}
            />
            {recipientNameError ? (
              <p
                role="alert"
                data-testid="recipient-name-inline-error"
                className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800"
              >
                {recipientNameError}
              </p>
            ) : !data.recipientDetails.trim() ? (
              <p className="mt-1 text-[11px] text-amber-700">
                Wajib diisi — jika belum ada nama, tanyakan nama dengan menggunakan{' '}
                <code className="font-mono font-semibold text-amber-900">/tanya</code> di WA.
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700">
                Warna Identitas Pembuat Nota (Pojok Kiri Atas)
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                <span>Kustom</span>
                <input
                  type="color"
                  aria-label="Pilih warna kustom pembuat nota"
                  value={activeCreatorColor}
                  onChange={(e) => onChange({ ...data, creatorColor: e.target.value })}
                  className="w-6 h-6 rounded border border-slate-300 bg-white p-0.5 cursor-pointer"
                />
              </label>
            </div>
            <div
              role="group"
              aria-label="Pilihan warna identitas pembuat nota"
              className="flex flex-wrap items-center gap-2"
            >
              {CREATOR_COLOR_PRESETS.map((preset) => {
                const isSelected =
                  activeCreatorColor.toLowerCase() === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    aria-label={`Pilih warna ${preset.label}`}
                    aria-pressed={isSelected}
                    title={preset.label}
                    onClick={() => onChange({ ...data, creatorColor: preset.hex })}
                    className={`w-7 h-7 rounded-md border flex items-center justify-center transition-transform cursor-pointer ${
                      isSelected
                        ? 'ring-2 ring-slate-900 ring-offset-1 border-slate-900 scale-105'
                        : 'border-slate-300 hover:scale-105'
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  >
                    {isSelected && (
                      <Check
                        className={`w-3.5 h-3.5 ${
                          preset.hex === '#eab308' ? 'text-slate-900' : 'text-white'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {data.displayOptions.showInvoiceNumber && (
            <div>
              <label htmlFor="doc-invoice-number" className="block text-xs font-medium text-slate-700 mb-1">
                Nomor Invoice
              </label>
              <input
                id="doc-invoice-number"
                type="text"
                value={data.invoiceNumber}
                onChange={(e) => onChange({ ...data, invoiceNumber: e.target.value })}
                placeholder="PI/2026/11/001"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-mono-tabular text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          )}
        </section>

        {/* Section 2: Kode Harga & Single-Row Item Input */}
        <section aria-labelledby="section-items" className="space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h2 id="section-items" className="text-sm font-semibold text-slate-900">
              2. Daftar Barang ({populatedItems.length} item)
            </h2>
            <button
              type="button"
              onClick={onOpenCatalog}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              Database ({catalog.length})
            </button>
          </div>

          {/* Harga Khusus PPN Card (directly above Kode Harga) */}
          <div
            data-testid="ppn-pricing-card"
            className={`rounded-lg border p-3 space-y-2 transition-colors ${
              isPpnMode
                ? 'border-sky-300 bg-sky-50/70'
                : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">
                  Harga Khusus PPN
                </p>
                <p className="text-[11px] leading-snug text-slate-600">
                  {isPpnMode
                    ? `Aktif: menampilkan khusus barang PPN (${modeCatalog.length} item).`
                    : 'Nonaktif: hanya barang & harga normal non-PPN yang tampil.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="ppn-toggle-btn"
                aria-pressed={isPpnMode}
                aria-label="PPN"
                onClick={handleTogglePpnMode}
                className={`px-3 py-1.5 rounded-md border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isPpnMode
                    ? 'bg-sky-700 text-white border-sky-700 hover:bg-sky-800'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                PPN {isPpnMode ? 'Aktif' : ''}
              </button>
            </div>

            {isPpnMode && (
              <div className="pt-2 border-t border-sky-200/80 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ppn-price-code-input" className="text-xs font-semibold text-slate-800">
                    Kode Harga PPN (Auto / 5 / 10 / 20 / 40 / TB)
                  </label>
                  <input
                    id="ppn-price-code-input"
                    type="text"
                    value={effectivePpnCodeDisplay}
                    onChange={(e) => handlePpnPriceCodeTextChange(e.target.value)}
                    placeholder="AUTO / 5 / 10 / 20 / 40 / TB"
                    className="w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono-tabular font-semibold text-slate-900 uppercase focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div
                  role="group"
                  aria-label="Pilihan cepat kode harga PPN"
                  className="grid grid-cols-7 gap-1"
                >
                  {PRICE_TIER_CODES.map((code) => {
                    const label =
                      code === 'AUTO'
                        ? 'Auto'
                        : code === ''
                          ? 'Normal'
                          : code === 'TB'
                            ? 'TB'
                            : `${code}jt`;
                    const isActive = activePpnCode === code;
                    return (
                      <button
                        key={`ppn-${label}`}
                        type="button"
                        onClick={() => handleSelectPpnPriceCode(code)}
                        className={`py-1.5 px-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          isActive
                            ? 'bg-sky-700 text-white border-sky-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-sky-100/70'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] leading-snug text-slate-600">
                  {activePpnCode === 'TB'
                    ? 'Mode PPN TB aktif: harga PPN memakai tier 40jt, baris HARGA NORMAL disembunyikan, hanya tampil TOTAL.'
                    : activePpnCode === 'AUTO'
                      ? summary.effectiveCode
                        ? summary.showNormalRow
                          ? `Mode PPN Otomatis: total normal Rp ${formatRupiahNumber(summary.normalTotal)} menyentuh tier ${summary.effectiveCode}jt. Harga item & TOTAL memakai potongan PPN ${summary.effectiveCode}jt.`
                          : `Mode PPN Otomatis: total Rp ${formatRupiahNumber(summary.grandTotal)} menyentuh batas ${summary.effectiveCode}jt (belum ada selisih diskon PPN, baris HARGA NORMAL disembunyikan).`
                        : 'Mode PPN Otomatis: tidak ada diskon (total < 5jt), otomatis masuk diskon PPN 5jt, 10jt, 20jt, 40jt saat total menyentuh batasnya.'
                      : activePpnCode
                        ? summary.showNormalRow
                          ? `Kode PPN ${activePpnCode}jt aktif: harga item & TOTAL memakai potongan PPN ${activePpnCode}jt.`
                          : `Kode PPN ${activePpnCode}jt aktif: belum ada selisih diskon PPN pada barang di nota.`
                        : 'Mode PPN Normal: memakai harga normal PPN tanpa potongan tier.'}
                </p>
              </div>
            )}
          </div>

          {/* Kode Harga / Diskon Input Column */}
          <div
            data-testid="regular-pricing-card"
            className={`rounded-lg border p-3 space-y-2 ${
              isPpnMode
                ? 'border-slate-200 bg-slate-50/50 opacity-65'
                : 'border-slate-200 bg-slate-50'
            }`}
          >
            {isPpnMode ? (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-semibold text-slate-600">
                  Kode Harga (Non-PPN)
                </span>
                <span>Nonaktif saat mode PPN aktif</span>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="price-code-input" className="text-xs font-semibold text-slate-800">
                    Kode Harga (Auto / 5 / 10 / 20 / 40 / TB)
                  </label>
                  <input
                    id="price-code-input"
                    type="text"
                    value={effectiveCodeDisplay}
                    onChange={(e) => handlePriceCodeTextChange(e.target.value)}
                    placeholder="AUTO / 5 / 10 / 20 / 40 / TB"
                    className="w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono-tabular font-semibold text-slate-900 uppercase focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div role="group" aria-label="Pilihan cepat kode harga" className="grid grid-cols-7 gap-1">
                  {PRICE_TIER_CODES.map((code) => {
                    const label =
                      code === 'AUTO'
                        ? 'Auto'
                        : code === ''
                          ? 'Normal'
                          : code === 'TB'
                            ? 'TB'
                            : `${code}jt`;
                    const isActive = data.priceCode === code;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => handleSelectPriceCode(code)}
                        className={`py-1.5 px-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          isActive
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <p className="text-[11px] leading-snug text-slate-600">
                  {data.priceCode === 'TB'
                    ? 'Mode TB aktif: harga berubah langsung ke tier 40jt, baris HARGA NORMAL disembunyikan, hanya tampil TOTAL.'
                    : data.priceCode === 'AUTO'
                      ? summary.effectiveCode
                        ? summary.showNormalRow
                          ? `Mode Otomatis: total normal Rp ${formatRupiahNumber(summary.normalTotal)} menyentuh tier ${summary.effectiveCode}jt. Harga item & TOTAL memakai potongan ${summary.effectiveCode}jt, dengan HARGA NORMAL & DISKON Rp ${formatRupiahNumber(summary.discountTotal)} di atas TOTAL.`
                          : `Mode Otomatis: total Rp ${formatRupiahNumber(summary.grandTotal)} menyentuh batas ${summary.effectiveCode}jt (belum ada selisih harga diskon, sehingga baris HARGA NORMAL disembunyikan).`
                        : 'Mode Otomatis: tidak ada diskon (total < 5jt), hanya tampil TOTAL. Otomatis masuk diskon 5jt, 10jt, 20jt, 40jt saat total menyentuh batasnya.'
                      : data.priceCode
                        ? summary.showNormalRow
                          ? `Kode ${data.priceCode}jt aktif: harga item & TOTAL memakai potongan sheet ${data.priceCode}jt, dengan HARGA NORMAL & DISKON Rp ${formatRupiahNumber(summary.discountTotal)} di atas TOTAL.`
                          : `Kode ${data.priceCode}jt aktif: belum ada selisih harga diskon pada barang di nota, sehingga baris HARGA NORMAL disembunyikan.`
                        : 'Mode Normal: tidak ada diskon, baris HARGA NORMAL disembunyikan dan hanya tampil TOTAL.'}
                </p>
              </>
            )}
          </div>

          {/* Harga Basic Besi Card */}
          <div
            data-testid="basic-price-card"
            className={`rounded-lg border p-3 space-y-2 transition-colors ${
              basicPriceNum > 0
                ? 'border-emerald-300 bg-emerald-50/70'
                : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Calculator className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                <label
                  htmlFor="basic-price-input"
                  className="text-xs font-semibold text-slate-900 truncate"
                >
                  Harga Basic Besi (Rp/kg)
                </label>
                {basicPriceNum > 0 && (
                  <span className="shrink-0 rounded bg-emerald-100 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                    Aktif
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onOpenBasicConfig}
                className="text-[11px] font-medium text-emerald-800 hover:text-emerald-950 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Rumus &amp; Berat ({basicRules.length})
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="basic-price-input"
                type="text"
                inputMode="decimal"
                value={data.basicPrice ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.trim() === '') {
                    const { basicPrice: _removed, ...rest } = data;
                    onChange(rest);
                  } else {
                    onChange({ ...data, basicPrice: val });
                  }
                }}
                placeholder="Kosong = normal database (cth: 11.000)"
                className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-tabular font-semibold text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-700"
              />
              {(data.basicPrice ?? '').trim() !== '' && (
                <button
                  type="button"
                  aria-label="Hapus harga basic"
                  onClick={() => {
                    const { basicPrice: _removed, ...rest } = data;
                    onChange(rest);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Hapus
                </button>
              )}
            </div>

            <p className="text-[11px] leading-snug text-slate-600">
              {basicPriceNum > 0
                ? `Basic Rp ${formatBasicPriceNumber(basicPriceNum)} aktif: harga besi beton dihitung dari (Basic + Rumus Tambahan) × Berat (dibulatkan). Hapus untuk kembali ke harga database.`
                : 'Jika diisi, semua harga besi beton otomatis dihitung dari (Basic + Rumus Tambahan) × Berat. Kosongkan untuk harga normal database.'}
            </p>
          </div>

          {/* Single 1-Row Input Form (never grows downward) */}
          <div
            data-testid="single-item-entry-form"
            className={`rounded-lg border p-3 space-y-2.5 ${
              editingItemId
                ? 'border-slate-900 bg-slate-50'
                : 'border-slate-200 bg-slate-50/70'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                {editingItemId ? 'Edit Barang Terpilih' : 'Input Barang (1 Baris)'}
              </span>
              {editingItemId && (
                <button
                  type="button"
                  onClick={handleCancelEditDraft}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  Batal Edit
                </button>
              )}
            </div>

            <div className="relative">
              <label
                htmlFor="entry-item-name"
                className="block text-xs font-medium text-slate-600 mb-1"
              >
                Nama Barang
              </label>
              <input
                ref={nameInputRef}
                id="entry-item-name"
                type="text"
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showSuggestions}
                aria-controls="catalog-suggestion-listbox"
                aria-activedescendant={
                  showSuggestions && highlightedIndex >= 0
                    ? `catalog-option-${highlightedIndex}`
                    : undefined
                }
                value={draft.name}
                onFocus={() => {
                  clearBlurTimeout();
                  setIsDropdownOpen(true);
                  setHighlightedIndex(-1);
                }}
                onBlur={() => {
                  clearBlurTimeout();
                  blurTimeoutRef.current = window.setTimeout(() => {
                    blurTimeoutRef.current = null;
                    setIsDropdownOpen(false);
                  }, 150);
                }}
                onChange={(e) => handleDraftNameChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && matchingProducts.length > 0) {
                    e.preventDefault();
                    if (!isDropdownOpen) {
                      setIsDropdownOpen(true);
                      setHighlightedIndex(0);
                    } else {
                      setHighlightedIndex((prev) =>
                        prev < matchingProducts.length - 1 ? prev + 1 : 0,
                      );
                    }
                    return;
                  }
                  if (e.key === 'ArrowUp' && showSuggestions) {
                    e.preventDefault();
                    setHighlightedIndex((prev) =>
                      prev > 0 ? prev - 1 : matchingProducts.length - 1,
                    );
                    return;
                  }
                  if (e.key === 'Escape' && showSuggestions) {
                    setIsDropdownOpen(false);
                    setHighlightedIndex(-1);
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (
                      showSuggestions &&
                      highlightedIndex >= 0 &&
                      matchingProducts[highlightedIndex]
                    ) {
                      handleSelectCatalogProduct(matchingProducts[highlightedIndex], true);
                    } else {
                      handleCommitDraft();
                    }
                  }
                }}
                placeholder={
                  modeCatalog.length > 0
                    ? isPpnMode
                      ? 'Ketik kata kunci barang PPN...'
                      : 'Ketik kata kunci barang (cth: besi 10)...'
                    : isPpnMode && catalog.length > 0
                      ? 'Belum ada barang PPN di database...'
                      : 'Nama barang atau deskripsi'
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />

              {showSuggestions && (
                <div
                  ref={suggestionListRef}
                  id="catalog-suggestion-listbox"
                  role="listbox"
                  aria-label="Pilihan barang dari database"
                  className="absolute left-0 right-0 top-full mt-1 z-30 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg divide-y divide-slate-100"
                >
                  {matchingProducts.map((product, pIdx) => {
                    const suggestionBasicPrice =
                      basicPriceNum > 0
                        ? resolveEffectiveBasicUnitPrice(
                            product.name,
                            data.basicPrice,
                            product,
                            basicRules,
                          )
                        : null;
                    return (
                      <button
                        key={product.id}
                        id={`catalog-option-${pIdx}`}
                        type="button"
                        role="option"
                        aria-selected={highlightedIndex === pIdx || draft.name === product.name}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectCatalogProduct(product, true);
                        }}
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer ${
                          highlightedIndex === pIdx
                            ? 'bg-slate-200/80 ring-1 ring-inset ring-slate-300'
                            : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="text-xs font-medium text-slate-900 truncate">
                          {renderHighlightedProductName(product.name, draft.name)}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {suggestionBasicPrice !== null && (
                            <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-emerald-800">
                              Rp {formatRupiahNumber(suggestionBasicPrice)}
                            </span>
                          )}
                          {product.unit && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {product.unit}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-12 gap-2 items-end">
              <div className="col-span-4">
                <label
                  htmlFor="entry-item-unit"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  Satuan
                </label>
                <select
                  id="entry-item-unit"
                  value={draft.unit}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      unit: e.target.value,
                      isManualUnit: e.target.value !== '',
                    }))
                  }
                  onKeyDown={handleEntryFieldKeyDown}
                  className="w-full rounded-md border border-slate-300 bg-white px-1.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                >
                  <option value="">- Pilih -</option>
                  {unitOptions.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-3">
                <label
                  htmlFor="entry-item-qty"
                  className="block text-xs font-medium text-slate-600 mb-1"
                >
                  Qty
                </label>
                <input
                  ref={qtyInputRef}
                  id="entry-item-qty"
                  type="text"
                  inputMode="decimal"
                  value={draft.qty}
                  onChange={(e) => setDraft((prev) => ({ ...prev, qty: e.target.value }))}
                  onKeyDown={handleEntryFieldKeyDown}
                  placeholder="0"
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-mono-tabular text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>
              <div className="col-span-5">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor="entry-item-price"
                    className="block text-xs font-medium text-slate-600 truncate"
                  >
                    Harga Katalog (Rp)
                  </label>
                  {draft.isManualPrice && draftCatalogMatch?.defaultPrice && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          price: draftCatalogMatch.defaultPrice ?? '',
                          tierPrices: draftCatalogMatch.tierPrices,
                          isManualPrice: false,
                        }))
                      }
                      title="Kembalikan ke harga database katalog"
                      className="text-[10px] font-medium text-slate-600 underline hover:text-slate-900 shrink-0 cursor-pointer"
                    >
                      Reset
                    </button>
                  )}
                </div>
                <input
                  id="entry-item-price"
                  type="text"
                  inputMode="numeric"
                  value={displayedDraftPrice}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      price: e.target.value,
                      isManualPrice: true,
                      tierPrices: undefined,
                    }))
                  }
                  onKeyDown={handleEntryFieldKeyDown}
                  placeholder="0"
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm font-mono-tabular text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-12 gap-2 items-end">
              <div className="col-span-8">
                <div className="flex items-center justify-between gap-1 mb-1">
                  <label
                    htmlFor="entry-item-manual-price"
                    className="block text-xs font-medium text-slate-600 truncate"
                  >
                    Harga Manual (Rp)
                  </label>
                  {draft.manualPrice.trim() !== '' && (
                    <button
                      type="button"
                      data-testid="clear-manual-price-btn"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          manualPrice: '',
                        }))
                      }
                      title="Hapus harga manual dan kembali ke harga katalog"
                      className="text-[10px] font-medium text-amber-700 underline hover:text-amber-900 shrink-0 cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>
                <input
                  id="entry-item-manual-price"
                  type="text"
                  inputMode="numeric"
                  value={draft.manualPrice}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      manualPrice: e.target.value,
                    }))
                  }
                  onKeyDown={handleEntryFieldKeyDown}
                  placeholder="Opsional (kosong = ikut katalog)"
                  className={`w-full rounded-md border px-2 py-1.5 text-sm font-mono-tabular text-slate-900 focus:outline-none focus:ring-1 ${
                    draftHasManualPrice
                      ? 'border-amber-400 bg-amber-50/60 focus:border-amber-700 focus:ring-amber-700'
                      : 'border-slate-300 bg-white focus:border-slate-900 focus:ring-slate-900'
                  }`}
                />
              </div>
              <div className="col-span-4">
                <button
                  type="button"
                  onClick={handleCommitDraft}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-md bg-slate-900 px-2 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap h-[34px]"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  {editingItemId ? 'Simpan' : 'Masuk'}
                </button>
              </div>
            </div>

            {(draft.name.trim() || draft.qty.trim() || displayedDraftPrice || draft.manualPrice.trim()) && (
              <div className="pt-1.5 border-t border-slate-200/80 text-xs flex items-center justify-between gap-2 text-slate-600">
                <span className="truncate">
                  {draftHasManualPrice
                    ? draftManualDiscountTotal > 0
                      ? `Harga Manual · Diskon Rp ${formatRupiahNumber(draftManualDiscountTotal)}`
                      : 'Estimasi Harga Manual'
                    : summary.effectiveCode && summary.effectiveCode !== 'TB'
                      ? `Estimasi Kode ${summary.effectiveCode}jt`
                      : summary.effectiveCode === 'TB'
                        ? 'Estimasi TB (40jt)'
                        : 'Estimasi baris'}
                </span>
                <span className="font-semibold text-slate-900 font-mono-tabular shrink-0">
                  Rp {formatRupiahNumber(draftResolved.tierLineTotal)}
                </span>
              </div>
            )}
          </div>

          {/* Compact Readout of Committed Items with Delivered Checkboxes */}
          {populatedItems.length > 0 && (
            <div className="space-y-2.5">
              <div
                data-testid="committed-items-list"
                className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100"
              >
                <div className="px-2.5 py-2 bg-slate-50/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-700">
                    Centang Barang Terkirim ({deliveredSummary.deliveredCount}/{deliveredSummary.totalCount})
                  </span>
                  <button
                    type="button"
                    data-testid="toggle-all-delivered-btn"
                    onClick={() => onToggleAllDelivered(!deliveredSummary.allDelivered)}
                    className="font-medium text-slate-600 underline hover:text-slate-900 cursor-pointer shrink-0"
                  >
                    {deliveredSummary.allDelivered ? 'Batal Semua' : 'Centang Semua'}
                  </button>
                </div>
                {populatedItems.map((item, idx) => {
                  const itemMatch = findCatalogMatch(item.name, modeCatalog);
                  const resolved = resolveItemPricing(
                    item,
                    summary.effectiveCode,
                    modeCatalog,
                    basicContext,
                  );
                  const hasExplicitManual = Boolean(item.manualPrice?.trim());
                  const manualLineDiscount =
                    hasExplicitManual && resolved.normalLineTotal > resolved.tierLineTotal
                      ? resolved.normalLineTotal - resolved.tierLineTotal
                      : 0;
                  const isBasicAdjusted =
                    !hasExplicitManual &&
                    !item.isManualPrice &&
                    basicPriceNum > 0 &&
                    resolveEffectiveBasicUnitPrice(
                      item.name,
                      data.basicPrice,
                      itemMatch,
                      basicRules,
                    ) !== null;
                  const displayUnit = resolveItemUnit(item, modeCatalog);
                  const isEditing = editingItemId === item.id;
                  const isDelivered = Boolean(item.delivered);
                  return (
                    <div
                      key={item.id}
                      data-testid={`committed-item-${idx}`}
                      className={`px-2.5 py-2 flex items-center justify-between gap-2 text-xs ${
                        isEditing
                          ? 'bg-slate-100'
                          : isDelivered
                            ? 'bg-emerald-50/70 hover:bg-emerald-50'
                            : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <input
                        type="checkbox"
                        data-testid={`delivered-checkbox-${idx}`}
                        checked={isDelivered}
                        onChange={() => onToggleItemDelivered(item.id)}
                        aria-label={`Tandai terkirim: ${item.name || `baris ${idx + 1}`}`}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => handleLoadItemIntoDraft(item)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="font-medium text-slate-900 truncate">
                            <span className="font-mono-tabular text-slate-500 mr-1.5">{idx + 1}.</span>
                            {item.name || '(Tanpa nama)'}
                          </p>
                          {hasExplicitManual && (
                            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Manual
                            </span>
                          )}
                          {isBasicAdjusted && (
                            <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              Basic
                            </span>
                          )}
                          {isDelivered && (
                            <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                              Terkirim
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                          {[item.qty || '0', displayUnit].filter(Boolean).join(' ')} × Rp{' '}
                          {formatRupiahNumber(resolved.sheetDisplayUnitPrice)} ={' '}
                          <strong className="text-slate-800">
                            Rp {formatRupiahNumber(resolved.sheetDisplayLineTotal)}
                          </strong>
                        </p>
                        {manualLineDiscount > 0 && (
                          <p className="text-[10px] text-amber-800 font-mono-tabular mt-0.5">
                            Katalog Rp {formatRupiahNumber(resolved.normalUnitPrice)} · Diskon Rp{' '}
                            {formatRupiahNumber(manualLineDiscount)}
                          </p>
                        )}
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadItemIntoDraft(item)}
                          aria-label={`Edit barang baris ${idx + 1}`}
                          className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMoveItem(idx, -1)}
                          disabled={idx === 0}
                          aria-label={`Pindahkan baris ${idx + 1} ke atas`}
                          className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMoveItem(idx, 1)}
                          disabled={idx === populatedItems.length - 1}
                          aria-label={`Pindahkan baris ${idx + 1} ke bawah`}
                          className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (editingItemId === item.id) {
                              handleCancelEditDraft();
                            }
                            onRemoveItem(item.id);
                          }}
                          aria-label={`Hapus barang baris ${idx + 1}`}
                          className="p-1 rounded text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Delivered vs Undelivered Summary Box (never printed or exported on nota) */}
              <div
                data-testid="delivered-summary-card"
                className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    Total Barang Terkirim
                  </span>
                  <span className="text-[10px] font-medium text-slate-500">
                    Tidak tampil di nota
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-700">
                  <span>
                    Sudah Terkirim ({deliveredSummary.deliveredCount}/{deliveredSummary.totalCount} barang)
                  </span>
                  <span
                    data-testid="delivered-total-amount"
                    className={`font-mono-tabular font-bold text-sm ${
                      deliveredSummary.deliveredTotal > 0 ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    Rp {formatRupiahNumber(deliveredSummary.deliveredTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600 pt-1 border-t border-emerald-200/70">
                  <span>Belum Terkirim ({deliveredSummary.undeliveredCount} barang)</span>
                  <span
                    data-testid="undelivered-total-amount"
                    className="font-mono-tabular font-semibold text-slate-800"
                  >
                    Rp {formatRupiahNumber(deliveredSummary.undeliveredTotal)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Calculator-only DP & Remaining Balance Box (never printed or exported on nota) */}
          <div
            data-testid="dp-calculator-card"
            className="rounded-lg border border-slate-200 bg-slate-50/90 p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Hitung DP &amp; Kekurangan
              </span>
              <span className="text-[10px] font-medium text-slate-500">
                Tidak tampil di nota
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label
                  htmlFor="dp-amount-input"
                  className="block text-xs font-medium text-slate-600"
                >
                  Nominal DP / Uang Muka (Rp)
                </label>
                {dpInput.trim() !== '' && (
                  <button
                    type="button"
                    onClick={() => onDpChange('')}
                    aria-label="Hapus nominal DP"
                    className="text-[11px] font-medium text-slate-600 underline hover:text-slate-900 cursor-pointer"
                  >
                    Reset DP
                  </button>
                )}
              </div>
              <input
                id="dp-amount-input"
                type="text"
                inputMode="numeric"
                value={dpInput}
                onChange={(e) => onDpChange(e.target.value)}
                placeholder="cth: 2.000.000"
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono-tabular text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-1 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>Total Nota</span>
                <span className="font-mono-tabular font-medium text-slate-800">
                  Rp {formatRupiahNumber(summary.grandTotal)}
                </span>
              </div>
              {dpCalculation.dpAmount > 0 && (
                <div className="flex items-center justify-between text-slate-600">
                  <span>DP Dibayar</span>
                  <span
                    data-testid="dp-paid-amount"
                    className="font-mono-tabular font-medium text-slate-800"
                  >
                    - Rp {formatRupiahNumber(dpCalculation.dpAmount)}
                  </span>
                </div>
              )}
              <div
                data-testid="dp-calculator-result"
                className="pt-1 border-t border-slate-200/80 flex items-center justify-between"
              >
                {summary.grandTotal <= 0 ? (
                  <>
                    <span className="font-semibold text-slate-700">Kurang Bayar</span>
                    <span
                      data-testid="dp-remaining-amount"
                      className="font-mono-tabular font-semibold text-slate-500"
                    >
                      Rp -
                    </span>
                  </>
                ) : dpCalculation.isPaidOff ? (
                  <>
                    <span className="font-semibold text-emerald-700">Status Pembayaran</span>
                    <span
                      data-testid="dp-remaining-amount"
                      className="font-mono-tabular font-bold text-emerald-700"
                    >
                      Lunas
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-slate-900">Kurang Bayar</span>
                    <span
                      data-testid="dp-remaining-amount"
                      className="font-mono-tabular font-bold text-amber-700 text-sm"
                    >
                      Rp {formatRupiahNumber(dpCalculation.remaining)}
                    </span>
                  </>
                )}
              </div>
              {summary.grandTotal > 0 && dpCalculation.overpayment > 0 && (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>Lebih Bayar / Kembalian</span>
                  <span
                    data-testid="dp-overpayment-amount"
                    className="font-mono-tabular font-semibold"
                  >
                    Rp {formatRupiahNumber(dpCalculation.overpayment)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Attention & Signature */}
        <section aria-labelledby="section-footer-info" className="space-y-3.5">
          <div className="border-b border-slate-200 pb-2">
            <h2 id="section-footer-info" className="text-sm font-semibold text-slate-900">
              3. Catatan Perhatian & Tanda Tangan
            </h2>
          </div>

          <div className="space-y-2.5">
            {data.attentionLines.map((line, index) => (
              <div key={line.id} className="space-y-1">
                <label
                  htmlFor={`att-line-${line.id}`}
                  className="block text-xs font-medium text-slate-600"
                >
                  Poin Perhatian {index + 1}
                </label>
                <input
                  id={`att-line-${line.id}`}
                  type="text"
                  value={`${line.prefix}${line.boldPart}${line.suffix}`}
                  onChange={(e) =>
                    onUpdateAttention(line.id, {
                      prefix: e.target.value,
                      boldPart: '',
                      suffix: '',
                    })
                  }
                  className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sig-greeting" className="block text-xs font-medium text-slate-700 mb-1">
                Salam Penutup
              </label>
              <input
                id="sig-greeting"
                type="text"
                value={data.signatureGreeting}
                onChange={(e) => onChange({ ...data, signatureGreeting: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label htmlFor="sig-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nama Penandatangan (opsional)
              </label>
              <input
                id="sig-name"
                type="text"
                value={data.signatureName}
                onChange={(e) => onChange({ ...data, signatureName: e.target.value })}
                placeholder="( Nama / Bagian )"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>
        </section>

        {/* Section 4: Display Options */}
        <section aria-labelledby="section-display-opts" className="space-y-2.5 pb-4">
          <div className="border-b border-slate-200 pb-2">
            <h2 id="section-display-opts" className="text-sm font-semibold text-slate-900">
              4. Opsi Tampilan Lembar
            </h2>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={data.displayOptions.showRowDividers}
              onChange={(e) =>
                onChange({
                  ...data,
                  displayOptions: {
                    ...data.displayOptions,
                    showRowDividers: e.target.checked,
                  },
                })
              }
              className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <span>Tampilkan garis horizontal pemisah antar barang</span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={data.displayOptions.showInvoiceNumber}
              onChange={(e) =>
                onChange({
                  ...data,
                  displayOptions: {
                    ...data.displayOptions,
                    showInvoiceNumber: e.target.checked,
                  },
                })
              }
              className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <span>Tampilkan nomor invoice di bawah judul</span>
          </label>
        </section>
      </div>
    </aside>
  );
}
