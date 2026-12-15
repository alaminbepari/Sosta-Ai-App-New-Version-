import { PDFDocument } from 'pdf-lib';
import {
  sanitizeFileStudioFileName,
  type FileStudioItemRecord,
  type StructuredDocumentData,
} from '../../shared/fileStudio';

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function hasNonLatinUnicode(doc: StructuredDocumentData): boolean {
  const sample = JSON.stringify(doc);
  return /[^\x00-\xFF]/.test(sample);
}

export function isWinAnsiFallbackPdfBase64(base64: string | undefined): boolean {
  if (!base64) return true;
  try {
    const head = atob(base64.slice(0, 2400));
    if (head.includes('SostaAI WinAnsi Fallback')) return true;
    const tailLen = Math.min(base64.length, 2400);
    const tailOffset = Math.max(0, Math.floor((base64.length - tailLen) / 4) * 4);
    const tail = atob(base64.slice(tailOffset));
    return tail.includes('SostaAI WinAnsi Fallback');
  } catch {
    return false;
  }
}

async function ensureCanvasUnicodeFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const loadCalls = [
    document.fonts.load('400 24px "Noto Sans Bengali"'),
    document.fonts.load('700 42px "Noto Sans Bengali"'),
    document.fonts.load('400 24px "Hind Siliguri"'),
    document.fonts.load('700 42px "Hind Siliguri"'),
    document.fonts.ready,
  ];
  await Promise.race([
    Promise.allSettled(loadCalls),
    new Promise<void>((resolve) => setTimeout(resolve, 2500)),
  ]);
}

function segmentGraphemes(text: string): string[] {
  const IntlWithSegmenter = Intl as unknown as {
    Segmenter?: new (
      locale: string,
      opts: { granularity: 'grapheme' }
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
  };
  if (typeof Intl !== 'undefined' && IntlWithSegmenter.Segmenter) {
    const seg = new IntlWithSegmenter.Segmenter('bn', { granularity: 'grapheme' });
    return Array.from(seg.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

function clipCanvasTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const raw = String(text || '');
  if (!raw || ctx.measureText(raw).width <= maxWidth) return raw;
  const clusters = segmentGraphemes(raw);
  let out = '';
  for (const ch of clusters) {
    if (ctx.measureText(out + ch + '…').width > maxWidth) {
      return out ? out + '…' : '';
    }
    out += ch;
  }
  return out;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = (text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

/**
 * Renders structured documents (including Bangla, Hindi, Arabic, CJK) onto crisp high-DPI
 * A4 canvas pages using native browser font shaping, then wraps them into a genuine binary PDF.
 */
export async function buildUnicodeCrispPdfBlob(doc: StructuredDocumentData): Promise<Blob> {
  await ensureCanvasUnicodeFontsLoaded();
  const pageW = 1240; // 150 DPI A4 width
  const pageH = 1754; // 150 DPI A4 height
  const margin = 92;
  const contentW = pageW - margin * 2;
  const fontStack = "'Noto Sans Bengali', 'Hind Siliguri', 'Inter', system-ui, sans-serif";

  const pages: HTMLCanvasElement[] = [];
  const createPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = pageW;
    canvas.height = pageH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, pageW, pageH);
    // Clean top bar
    ctx.fillStyle = '#3B3B5E';
    ctx.fillRect(0, 0, pageW, 14);
    pages.push(canvas);
    return { canvas, ctx, y: margin + 24 };
  };

  let current = createPage();
  const ensureSpace = (needed: number) => {
    if (current.y + needed > pageH - margin) {
      current = createPage();
    }
  };

  // Document Title
  current.ctx.fillStyle = '#0F172A';
  current.ctx.font = `700 42px ${fontStack}`;
  for (const line of wrapCanvasText(current.ctx, doc.title, contentW)) {
    ensureSpace(56);
    current.ctx.fillText(line, margin, current.y);
    current.y += 54;
  }

  const metaLine = [doc.subtitle, doc.author, doc.date].filter(Boolean).join('  ·  ');
  if (metaLine) {
    current.ctx.fillStyle = '#64748B';
    current.ctx.font = `400 22px ${fontStack}`;
    for (const line of wrapCanvasText(current.ctx, metaLine, contentW)) {
      ensureSpace(34);
      current.ctx.fillText(line, margin, current.y);
      current.y += 32;
    }
  }

  current.y += 10;
  current.ctx.strokeStyle = '#E2E8F0';
  current.ctx.lineWidth = 2;
  current.ctx.beginPath();
  current.ctx.moveTo(margin, current.y);
  current.ctx.lineTo(pageW - margin, current.y);
  current.ctx.stroke();
  current.y += 42;

  for (const sec of doc.sections) {
    ensureSpace(54);
    current.ctx.fillStyle = '#1E293B';
    current.ctx.font = `700 30px ${fontStack}`;
    for (const line of wrapCanvasText(current.ctx, sec.heading, contentW)) {
      ensureSpace(44);
      current.ctx.fillText(line, margin, current.y);
      current.y += 42;
    }
    current.y += 6;

    current.ctx.fillStyle = '#334155';
    current.ctx.font = `400 24px ${fontStack}`;
    for (const para of sec.paragraphs || []) {
      for (const line of wrapCanvasText(current.ctx, para, contentW)) {
        ensureSpace(36);
        current.ctx.fillText(line, margin, current.y);
        current.y += 35;
      }
      current.y += 14;
    }

    for (const bullet of sec.bullets || []) {
      const lines = wrapCanvasText(current.ctx, bullet, contentW - 36);
      lines.forEach((line, idx) => {
        ensureSpace(36);
        if (idx === 0) {
          current.ctx.fillStyle = '#3B3B5E';
          current.ctx.fillText('•', margin + 8, current.y);
          current.ctx.fillStyle = '#334155';
        }
        current.ctx.fillText(line, margin + 32, current.y);
        current.y += 34;
      });
      current.y += 6;
    }

    if (sec.table && sec.table.headers.length > 0) {
      current.y += 10;
      const cols = sec.table.headers.length;
      const colW = contentW / cols;
      const rowH = 44;

      ensureSpace(rowH + 10);
      current.ctx.fillStyle = '#F1F5F9';
      current.ctx.fillRect(margin, current.y - 30, contentW, rowH);
      current.ctx.strokeStyle = '#CBD5E1';
      current.ctx.lineWidth = 1.5;
      current.ctx.strokeRect(margin, current.y - 30, contentW, rowH);

      current.ctx.fillStyle = '#0F172A';
      current.ctx.font = `700 21px ${fontStack}`;
      sec.table.headers.forEach((h, i) => {
        const clipped = clipCanvasTextToWidth(current.ctx, h, Math.max(40, colW - 24));
        current.ctx.fillText(clipped, margin + i * colW + 12, current.y);
      });
      current.y += rowH;

      current.ctx.font = `400 20px ${fontStack}`;
      for (const row of sec.table.rows) {
        ensureSpace(rowH + 8);
        current.ctx.strokeStyle = '#E2E8F0';
        current.ctx.strokeRect(margin, current.y - 30, contentW, rowH);
        current.ctx.fillStyle = '#334155';
        row.slice(0, cols).forEach((cell, i) => {
          const clipped = clipCanvasTextToWidth(current.ctx, String(cell || ''), Math.max(40, colW - 24));
          current.ctx.fillText(clipped, margin + i * colW + 12, current.y);
        });
        current.y += rowH;
      }
      current.y += 18;
    }

    current.y += 18;
  }

  // Page numbers
  pages.forEach((canvas, idx) => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#94A3B8';
    ctx.font = `400 18px ${fontStack}`;
    ctx.fillText(`Page ${idx + 1} of ${pages.length}`, pageW - margin - 120, pageH - 42);
  });

  const pdfDoc = await PDFDocument.create();
  for (const canvas of pages) {
    const pngDataUrl = canvas.toDataURL('image/png');
    const pngBase64 = pngDataUrl.split(',')[1] || '';
    const pngBytes = Uint8Array.from(atob(pngBase64), (c) => c.charCodeAt(0));
    const embedded = await pdfDoc.embedPng(pngBytes);
    const pdfPage = pdfDoc.addPage([595.28, 841.89]);
    pdfPage.drawImage(embedded, {
      x: 0,
      y: 0,
      width: 595.28,
      height: 841.89,
    });
  }

  const pdfBytes = await pdfDoc.save();
  const safeCopy = new Uint8Array(pdfBytes.byteLength);
  safeCopy.set(pdfBytes);
  return new Blob([safeCopy], { type: 'application/pdf' });
}

export async function rasterizeSvgToBlob(
  svgString: string,
  mimeType: 'image/png' | 'image/jpeg' = 'image/png'
): Promise<Blob> {
  const vbMatch = svgString.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  const width = Math.min(2048, Math.max(512, Math.round(Number(vbMatch?.[1] || 1024))));
  const height = Math.min(2048, Math.max(512, Math.round(Number(vbMatch?.[2] || 1024))));

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to render SVG to image'));
      el.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    if (mimeType === 'image/jpeg') {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Canvas export returned null'))),
        mimeType,
        0.95
      );
    });
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function downloadFileStudioItem(
  item: FileStudioItemRecord,
  overrideImageFormat?: 'png' | 'jpg' | 'svg'
): Promise<void> {
  // SVG / Built-in Design Engine artwork exported as crisp PNG, JPG, or SVG
  if (item.previewKind === 'svg' && item.previewText) {
    if (overrideImageFormat === 'svg' || (item.format === 'svg' && !overrideImageFormat)) {
      const blob = new Blob([item.previewText], { type: 'image/svg+xml;charset=utf-8' });
      triggerBlobDownload(blob, sanitizeFileStudioFileName(item.title, '.svg'));
      return;
    }
    const targetMime = overrideImageFormat === 'jpg' ? 'image/jpeg' : 'image/png';
    const ext = overrideImageFormat === 'jpg' ? '.jpg' : '.png';
    const blob = await rasterizeSvgToBlob(item.previewText, targetMime);
    triggerBlobDownload(blob, sanitizeFileStudioFileName(item.title, ext));
    return;
  }

  // For non-Latin Unicode PDFs, use the server Chromium vector PDF if present; only synthesize in-browser if server used WinAnsi fallback
  if (
    item.format === 'pdf' &&
    item.structuredData &&
    hasNonLatinUnicode(item.structuredData) &&
    (!item.binaryBase64 || isWinAnsiFallbackPdfBase64(item.binaryBase64))
  ) {
    const blob = await buildUnicodeCrispPdfBlob(item.structuredData);
    triggerBlobDownload(blob, sanitizeFileStudioFileName(item.title, '.pdf'));
    return;
  }

  if (item.binaryBase64) {
    const blob = base64ToBlob(item.binaryBase64, item.mimeType);
    triggerBlobDownload(blob, item.fileName);
    return;
  }

  if (item.previewText) {
    const blob = new Blob([item.previewText], { type: item.mimeType || 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, item.fileName);
  }
}
