import { formatIndonesianDate, formatRupiahNumber } from './invoiceLogic';
import type { PriceListTbItem } from './priceListTb';

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  if (!text) return [''];
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

export interface PriceListRenderOptions {
  title?: string;
  dateText?: string;
  recipientName?: string;
  noteText?: string;
}

export function renderPriceListToCanvas(
  items: readonly PriceListTbItem[],
  options: PriceListRenderOptions = {},
): HTMLCanvasElement | null {
  const width = 1280;
  const marginX = 56;
  const contentWidth = width - marginX * 2;
  const fontFamily = '"Calibri", "Carlito", "Segoe UI", Arial, sans-serif';

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;

  const colWidths = [
    Math.round(contentWidth * 0.08),
    Math.round(contentWidth * 0.54),
    Math.round(contentWidth * 0.13),
    contentWidth -
      (Math.round(contentWidth * 0.08) +
        Math.round(contentWidth * 0.54) +
        Math.round(contentWidth * 0.13)),
  ];

  const colX: number[] = [];
  let accX = marginX;
  for (const w of colWidths) {
    colX.push(accX);
    accX += w;
  }
  const tableRight = marginX + contentWidth;

  mCtx.font = `22px ${fontFamily}`;
  const lineH = 30;
  const measuredRows = items.map((item) => {
    const lines = wrapLines(mCtx, item.name.trim(), colWidths[1] - 28);
    return {
      item,
      lines,
      rowH: Math.max(42, lines.length * lineH + 14),
    };
  });

  const title = (options.title ?? 'PRICE LIST').trim() || 'PRICE LIST';
  const dateText = (options.dateText ?? `Jember, ${formatIndonesianDate(new Date())}`).trim();
  const recipientName = (options.recipientName ?? '').trim().toUpperCase();
  const noteText =
    (options.noteText ?? 'Harga dapat berubah sewaktu-waktu tanpa pemberitahuan sebelumnya.').trim();

  const headerBottomY = recipientName ? 156 : 132;
  const tableTop = headerBottomY + 12;
  const headerRowH = 46;
  const bodyRowsHeight = measuredRows.reduce((sum, r) => sum + r.rowH, 0) + 12;
  const bodyHeight = Math.max(120, bodyRowsHeight);
  const tableBottom = tableTop + headerRowH + bodyHeight;
  const footerHeight = 74;
  const height = tableBottom + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Top-left & bottom-right shop corner accents
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 48, 22);
  ctx.fillRect(width - 48, height - 22, 48, 22);

  // Title box (left)
  const titleBoxW = 300;
  const titleBoxH = 50;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(marginX, 46, titleBoxW, titleBoxH);

  ctx.fillStyle = '#000000';
  ctx.font = `bold 25px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, marginX + titleBoxW / 2, 46 + titleBoxH / 2 + 1);

  // Date & optional recipient (right)
  const rightHeaderX = colX[2];
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `22px ${fontFamily}`;
  ctx.fillText(dateText, rightHeaderX, 44);
  if (recipientName) {
    ctx.font = `bold 21px ${fontFamily}`;
    ctx.fillText(`Kepada Yth. ${recipientName}`, rightHeaderX, 82);
  }

  // Table outer frame & horizontal header divider
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(marginX, tableTop, contentWidth, tableBottom - tableTop);

  const bodyTop = tableTop + headerRowH;
  ctx.beginPath();
  ctx.moveTo(marginX, bodyTop);
  ctx.lineTo(tableRight, bodyTop);
  for (let i = 1; i < colX.length; i++) {
    ctx.moveTo(colX[i], tableTop);
    ctx.lineTo(colX[i], tableBottom);
  }
  ctx.stroke();

  // Headers
  const headers = ['No', 'NAMA BARANG', 'Satuan', 'Harga'];
  ctx.fillStyle = '#000000';
  ctx.font = `bold 23px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  headers.forEach((h, i) => {
    ctx.fillText(h, colX[i] + colWidths[i] / 2, tableTop + headerRowH / 2 + 1);
  });

  // Rows
  let curY = bodyTop + 6;
  measuredRows.forEach((row, idx) => {
    const { item, lines, rowH } = row;
    if (idx > 0) {
      ctx.save();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(marginX, curY - 2);
      ctx.lineTo(tableRight, curY - 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = '#000000';
    ctx.font = `22px ${fontFamily}`;
    ctx.textBaseline = 'top';

    ctx.textAlign = 'center';
    ctx.fillText(`${idx + 1}`, colX[0] + colWidths[0] / 2, curY + 6);

    ctx.textAlign = 'left';
    lines.forEach((line, lIdx) => {
      if (line) {
        ctx.fillText(line, colX[1] + 14, curY + 6 + lIdx * lineH);
      }
    });

    if (item.unit) {
      ctx.textAlign = 'center';
      ctx.fillText(item.unit, colX[2] + colWidths[2] / 2, curY + 6);
    }

    ctx.textAlign = 'left';
    ctx.fillText('Rp', colX[3] + 16, curY + 6);
    ctx.textAlign = 'right';
    ctx.font = `bold 22px ${fontFamily}`;
    ctx.fillText(formatRupiahNumber(item.unitPrice), tableRight - 16, curY + 6);

    curY += rowH;
  });

  // Footer note
  ctx.fillStyle = '#334155';
  ctx.font = `17px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(noteText, marginX, tableBottom + 18);

  return canvas;
}

function triggerPriceListDownload(canvas: HTMLCanvasElement): void {
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  link.download = `price-list-tb-${stamp}.png`;
  link.href = dataUrl;
  link.click();
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Gagal membuat gambar Price List'));
    }, 'image/png');
  });
}

export function downloadPriceListAsPng(
  items: readonly PriceListTbItem[],
  options: PriceListRenderOptions = {},
): void {
  const canvas = renderPriceListToCanvas(items, options);
  if (!canvas) return;
  triggerPriceListDownload(canvas);
}

export async function copyPriceListPngToClipboard(
  items: readonly PriceListTbItem[],
  options: PriceListRenderOptions = {},
): Promise<'copied' | 'downloaded-fallback'> {
  const canvas = renderPriceListToCanvas(items, options);
  if (!canvas) {
    throw new Error('Gagal membuat gambar Price List');
  }

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': canvasToPngBlob(canvas) }),
      ]);
      return 'copied';
    } catch {
      try {
        const blob = await canvasToPngBlob(canvas);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return 'copied';
      } catch {
        // Fallback below if clipboard image access is blocked
      }
    }
  }

  triggerPriceListDownload(canvas);
  return 'downloaded-fallback';
}
