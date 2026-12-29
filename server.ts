import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9-_]{15,120}$/;

function extractFilenameFromContentDisposition(headerValue: string | null): string {
  if (!headerValue) return '';
  const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''))
        .replace(/\.xlsx$/i, '')
        .trim();
    } catch {
      // Fallback below
    }
  }
  const basicMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i);
  const raw = (basicMatch?.[1] ?? basicMatch?.[2] ?? '').trim();
  return raw.replace(/\.xlsx$/i, '').trim();
}

async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/sheets/public-export', async (req: Request, res: Response) => {
    const rawId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!SPREADSHEET_ID_REGEX.test(rawId)) {
      res.status(400).json({
        error: 'INVALID_SPREADSHEET_ID',
        message: 'ID Google Spreadsheet tidak valid.',
      });
      return;
    }

    const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      rawId,
    )}/export?format=xlsx`;

    try {
      const upstream = await fetch(exportUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(12_000),
        headers: {
          'User-Agent': 'ProformaInvoiceSync/1.0',
          Accept:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,*/*',
        },
      });

      if (upstream.status === 404) {
        res.status(404).json({
          error: 'NOT_FOUND',
          message: 'Spreadsheet tidak ditemukan. Periksa kembali link Google Sheets.',
        });
        return;
      }

      const finalUrl = upstream.url || '';
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (
        upstream.status === 401 ||
        upstream.status === 403 ||
        finalUrl.includes('accounts.google.com') ||
        contentType.includes('text/html')
      ) {
        res.status(403).json({
          error: 'PRIVATE_SHEET',
          message:
            'Spreadsheet bersifat privat. Sign in dengan Google atau ubah akses Google Sheets ke "Siapa saja yang memiliki link dapat melihat".',
        });
        return;
      }

      if (!upstream.ok) {
        res.status(502).json({
          error: 'UPSTREAM_ERROR',
          message: `Gagal mengunduh Google Spreadsheet (status ${upstream.status}).`,
        });
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      // Verify ZIP/XLSX magic header ('PK') so HTML login interstitials are never misparsed
      if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        res.status(403).json({
          error: 'PRIVATE_SHEET',
          message:
            'Spreadsheet belum dibuka untuk akses link publik. Sign in dengan Google atau aktifkan akses "Siapa saja yang memiliki link dapat melihat".',
        });
        return;
      }

      const sheetTitle = extractFilenameFromContentDisposition(
        upstream.headers.get('content-disposition'),
      );
      if (sheetTitle) {
        res.setHeader('X-Spreadsheet-Title', encodeURIComponent(sheetTitle));
      }
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(buffer);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'Koneksi ke Google Sheets habis waktu. Coba lagi sebentar.'
          : 'Gagal terhubung ke Google Sheets.';
      res.status(502).json({
        error: 'FETCH_FAILED',
        message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Prevent Vite 8's middleware-mode @vite/client from opening an unreachable
    // ws://localhost:24678 HMR socket when HMR is intentionally disabled.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) {
          next();
          return;
        }
        const code = transformed.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled */',
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
