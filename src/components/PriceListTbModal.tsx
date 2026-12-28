import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileText, Search, X } from 'lucide-react';
import type { BasicBesiRule, CatalogProduct } from '../types/invoice';
import {
  formatBasicPriceNumber,
  formatIndonesianDate,
  formatRupiahNumber,
  parseNumericInput,
} from '../utils/invoiceLogic';
import {
  formatPriceListWhatsAppText,
  searchPriceListTbItems,
} from '../utils/priceListTb';
import {
  copyPriceListPngToClipboard,
  downloadPriceListAsPng,
} from '../utils/exportPriceListPng';

interface PriceListTbModalProps {
  isOpen: boolean;
  catalog: CatalogProduct[];
  basicPrice?: string;
  basicRules: BasicBesiRule[];
  defaultIsPpnMode?: boolean;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

export function PriceListTbModal({
  isOpen,
  catalog,
  basicPrice,
  basicRules,
  defaultIsPpnMode = false,
  onClose,
  onNotify,
}: PriceListTbModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [isPpnMode, setIsPpnMode] = useState(defaultIsPpnMode);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [isCopying, setIsCopying] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setIsPpnMode(defaultIsPpnMode);
    setStatusMessage(null);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [defaultIsPpnMode, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const matchedItems = useMemo(
    () =>
      searchPriceListTbItems(catalog, searchQuery, {
        isPpnMode,
        basicPrice,
        basicRules,
        limit: 120,
      }),
    [basicPrice, basicRules, catalog, isPpnMode, searchQuery],
  );

  const selectedItems = useMemo(
    () => matchedItems.filter((item) => !excludedIds.has(item.id)),
    [excludedIds, matchedItems],
  );

  if (!isOpen) return null;

  const dateText = `Jember, ${formatIndonesianDate(new Date())}`;
  const basicPriceNum = parseNumericInput(basicPrice ?? '');
  const hasSearch = searchQuery.trim().length > 0;
  const allSelected =
    matchedItems.length > 0 && matchedItems.every((item) => !excludedIds.has(item.id));

  const toggleItemSelection = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setExcludedIds(new Set(matchedItems.map((item) => item.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const handleFinishAndCopy = async () => {
    if (selectedItems.length === 0 || isCopying) return;
    setIsCopying(true);
    setStatusMessage(null);
    try {
      const res = await copyPriceListPngToClipboard(selectedItems, {
        title: isPpnMode ? 'PRICE LIST PPN' : 'PRICE LIST',
        dateText,
        recipientName,
      });
      const count = selectedItems.length;
      setSearchQuery('');
      setExcludedIds(new Set());
      const msg =
        res === 'copied'
          ? `Price List TB (${count} barang) disalin ke clipboard (Ctrl+V) — siap kirim ke customer`
          : `Price List TB (${count} barang) diunduh sebagai PNG — siap kirim ke customer`;
      setStatusMessage({ type: 'success', text: msg });
      onNotify?.(msg);
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyalin Price List TB.',
      });
    } finally {
      setIsCopying(false);
    }
  };

  const handleCopyWhatsAppText = async () => {
    if (selectedItems.length === 0) return;
    const text = formatPriceListWhatsAppText(selectedItems, {
      title: isPpnMode ? 'PRICE LIST PPN' : 'PRICE LIST',
      dateText,
      recipientName,
    });
    try {
      await navigator.clipboard.writeText(text);
      const msg = `Teks Price List TB (${selectedItems.length} barang) disalin — siap tempel di WA`;
      setStatusMessage({ type: 'success', text: msg });
      onNotify?.(msg);
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'Izin clipboard teks dibatasi browser. Gunakan tombol Selesai & Copy atau Unduh PNG.',
      });
    }
  };

  const handleDownloadPng = () => {
    if (selectedItems.length === 0) return;
    downloadPriceListAsPng(selectedItems, {
      title: isPpnMode ? 'PRICE LIST PPN' : 'PRICE LIST',
      dateText,
      recipientName,
    });
    const msg = `Price List TB (${selectedItems.length} barang) berhasil diunduh`;
    setStatusMessage({ type: 'success', text: msg });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pl-tb-modal-title"
      data-testid="pl-tb-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 no-print"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="pl-tb-modal-title" className="text-base font-semibold text-slate-900">
                PL TB — Price List Harga 40jt
              </h2>
              {basicPriceNum > 0 && (
                <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Basic Besi Rp {formatBasicPriceNumber(basicPriceNum)}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Cari barang yang diminta customer — hanya barang hasil pencarian yang masuk ke Price List (harga tier 40jt).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup PL TB"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Search & Options Bar */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                id="pl-tb-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setExcludedIds(new Set());
                  setStatusMessage(null);
                }}
                placeholder="Cari barang (cth: besi 10, spandek, atau pisahkan koma: besi 8, besi 10)..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-8 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setExcludedIds(new Set());
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Kosongkan pencarian PL TB"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="button"
              data-testid="pl-tb-ppn-toggle"
              aria-pressed={isPpnMode}
              onClick={() => {
                setIsPpnMode((v) => !v);
                setExcludedIds(new Set());
              }}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPpnMode
                  ? 'bg-sky-700 text-white border-sky-700 hover:bg-sky-800'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
              }`}
            >
              {isPpnMode ? 'Mode PPN Aktif' : 'Non-PPN'}
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-1">
              <label
                htmlFor="pl-tb-recipient-input"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                Kepada (opsional):
              </label>
              <input
                id="pl-tb-recipient-input"
                type="text"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value.toUpperCase())}
                placeholder="Nama toko / customer"
                className="w-full sm:max-w-xs rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs uppercase text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              />
            </div>

            {matchedItems.length > 0 && (
              <div className="flex items-center gap-3 text-xs text-slate-600">
                <span>
                  Tampil <strong className="text-slate-900">{selectedItems.length}</strong> dari{' '}
                  {matchedItems.length} hasil
                </span>
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="font-medium text-slate-700 underline hover:text-slate-950 cursor-pointer"
                >
                  {allSelected ? 'Batal Semua' : 'Pilih Semua'}
                </button>
              </div>
            )}
          </div>

          {statusMessage && (
            <div
              role="status"
              data-testid="pl-tb-status-banner"
              className={`rounded-md border px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                statusMessage.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {statusMessage.type === 'success' && (
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>

        {/* Search-Only Results Preview Table */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3">
          {!hasSearch ? (
            <div
              data-testid="pl-tb-empty-prompt"
              className="py-14 text-center text-sm text-slate-500 space-y-1.5"
            >
              <p className="font-medium text-slate-700">
                Ketik nama barang pada kolom pencarian di atas.
              </p>
              <p className="text-xs text-slate-500">
                Hanya barang yang sesuai pencarian yang akan muncul dengan harga TB (40jt) dan ikut tersalin ke Price List.
              </p>
            </div>
          ) : matchedItems.length === 0 ? (
            <div className="py-14 text-center text-sm text-slate-500">
              Barang <strong className="text-slate-700">"{searchQuery}"</strong> tidak ditemukan di database {isPpnMode ? 'PPN' : 'non-PPN'}.
            </div>
          ) : (
            <div className="rounded-lg border border-slate-300 overflow-hidden bg-white">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-300 flex items-center justify-between text-xs">
                <span className="font-bold tracking-wide text-slate-900">
                  {isPpnMode ? 'PRICE LIST PPN' : 'PRICE LIST'}
                </span>
                <span className="text-slate-600">{dateText}</span>
              </div>
              <table className="w-full text-xs border-collapse" data-testid="pl-tb-table">
                <thead>
                  <tr className="border-b border-slate-300 bg-slate-50/70 text-slate-700">
                    <th className="w-9 py-2 px-2 text-center font-semibold">Pilih</th>
                    <th className="w-10 py-2 px-2 text-center font-semibold">No</th>
                    <th className="py-2 px-2.5 text-left font-semibold">NAMA BARANG</th>
                    <th className="w-20 py-2 px-2 text-center font-semibold">Satuan</th>
                    <th className="w-36 py-2 px-3 text-right font-semibold">Harga (40jt)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {matchedItems.map((item, idx) => {
                    const isChecked = !excludedIds.has(item.id);
                    return (
                      <tr
                        key={item.id}
                        data-testid={`pl-tb-row-${idx}`}
                        onClick={() => toggleItemSelection(item.id)}
                        className={`cursor-pointer transition-colors ${
                          isChecked ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/60 opacity-45'
                        }`}
                      >
                        <td className="py-2 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleItemSelection(item.id)}
                            aria-label={`Sertakan ${item.name} di Price List`}
                            className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                          />
                        </td>
                        <td className="py-2 px-2 text-center text-slate-500 font-mono-tabular">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2.5 font-medium text-slate-900">
                          <div className="flex items-center gap-1.5">
                            <span>{item.name}</span>
                            {item.priceSource === 'basic' && (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                Basic
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-center text-slate-700">{item.unit || '-'}</td>
                        <td className="py-2 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {item.unitPrice > 0 ? `Rp ${formatRupiahNumber(item.unitPrice)}` : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="pl-tb-copy-text-btn"
              disabled={selectedItems.length === 0}
              onClick={() => void handleCopyWhatsAppText()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              Copy Teks WA
            </button>
            <button
              type="button"
              data-testid="pl-tb-download-png-btn"
              disabled={selectedItems.length === 0}
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Unduh PNG
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
            >
              Tutup
            </button>
            <button
              type="button"
              data-testid="pl-tb-finish-copy-btn"
              disabled={selectedItems.length === 0 || isCopying}
              onClick={() => void handleFinishAndCopy()}
              title="Salin Price List TB jadi gambar PNG ke clipboard (Ctrl+V) untuk dikirim ke customer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer disabled:opacity-45 disabled:pointer-events-none whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              {isCopying ? 'Menyalin...' : 'Selesai & Copy'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
