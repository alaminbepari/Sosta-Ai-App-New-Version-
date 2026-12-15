import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Presentation,
  X,
} from 'lucide-react';
import type { FileStudioFormat, FileStudioItemRecord } from '../../shared/fileStudio';
import type { GeneratedMediaItem } from '../../shared/types';
import { api } from '../lib/api';
import {
  base64ToBlob,
  buildUnicodeCrispPdfBlob,
  downloadFileStudioItem,
  triggerBlobDownload,
} from '../lib/fileStudioClientExport';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFormatIcon(format?: FileStudioFormat) {
  switch (format) {
    case 'xlsx':
    case 'csv':
      return FileSpreadsheet;
    case 'pptx':
      return Presentation;
    case 'xml':
    case 'json':
    case 'html':
    case 'md':
      return FileCode2;
    case 'image':
    case 'svg':
      return ImageIcon;
    default:
      return FileText;
  }
}

interface ChatFileArtifactCardProps {
  media: GeneratedMediaItem;
}

export function ChatFileArtifactCard({ media }: ChatFileArtifactCardProps) {
  const [hydratedItem, setHydratedItem] = useState<FileStudioItemRecord | null>(null);
  const [loadingItem, setLoadingItem] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [htmlViewMode, setHtmlViewMode] = useState<'preview' | 'code'>('preview');

  const isHybridImage = media.kind === 'image' && Boolean(media.fileItemId);

  const ensureItemLoaded = useCallback(async (): Promise<FileStudioItemRecord | null> => {
    if (hydratedItem) return hydratedItem;
    if (!media.fileItemId) return null;
    setLoadingItem(true);
    setErrorMsg(null);
    try {
      const res = await api.getFileStudioItem(media.fileItemId);
      setHydratedItem(res.item);
      return res.item;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load file.');
      return null;
    } finally {
      setLoadingItem(false);
    }
  }, [hydratedItem, media.fileItemId]);

  // Auto-hydrate raster hybrid images when reloading chat history (where url was kept slim in DB)
  useEffect(() => {
    if (isHybridImage && !media.url && media.fileItemId && !hydratedItem && !loadingItem) {
      void ensureItemLoaded();
    }
  }, [isHybridImage, media.url, media.fileItemId, hydratedItem, loadingItem, ensureItemLoaded]);

  const handleDownloadPrimary = async (overrideImageFormat?: 'png' | 'jpg' | 'svg') => {
    const key = overrideImageFormat || 'primary';
    setDownloadingKey(key);
    setErrorMsg(null);
    try {
      const item = await ensureItemLoaded();
      if (item) {
        await downloadFileStudioItem(item, overrideImageFormat);
        return;
      }
      if (media.url) {
        const a = document.createElement('a');
        a.href = media.url;
        a.download = media.fileName || `sostaai-${media.kind}-${media.id}.png`;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleCrossExport = async (
    targetFormat: Exclude<FileStudioFormat, 'image' | 'svg'>
  ) => {
    if (!media.fileItemId) return;
    setDownloadingKey(targetFormat);
    setErrorMsg(null);
    try {
      if (targetFormat === 'pdf') {
        const item = await ensureItemLoaded();
        if (item?.structuredData && /[^\x00-\xFF]/.test(JSON.stringify(item.structuredData))) {
          const pdfBlob = await buildUnicodeCrispPdfBlob(item.structuredData);
          const base = (item.title || 'document').replace(/[^\w\s-]/g, '').trim() || 'document';
          triggerBlobDownload(pdfBlob, `${base}.pdf`);
          return;
        }
      }
      const res = await api.exportFileStudioItemAs(media.fileItemId, targetFormat);
      const blob = base64ToBlob(res.exported.binaryBase64, res.exported.mimeType);
      triggerBlobDownload(blob, res.exported.fileName);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Could not export ${targetFormat.toUpperCase()}.`);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleTogglePreview = async () => {
    if (previewOpen) {
      setPreviewOpen(false);
      return;
    }
    const item = await ensureItemLoaded();
    if (item) {
      setActiveSheetIdx(0);
      setActiveSlideIdx(0);
      setPreviewOpen(true);
    }
  };

  const handleCopyPreviewText = async () => {
    if (!hydratedItem?.previewText) return;
    try {
      await navigator.clipboard.writeText(hydratedItem.previewText);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  // ---------------------------------------------------------------------------
  // IMAGE CARD (Hybrid Image Engine: Thumbnails, Posters, Logos, Photos)
  // ---------------------------------------------------------------------------
  if (media.kind === 'image') {
    const resolvedImageSrc =
      media.url ||
      (hydratedItem?.binaryBase64
        ? `data:${hydratedItem.mimeType};base64,${hydratedItem.binaryBase64}`
        : '');
    const isSvgDesign =
      media.mimeType === 'image/svg+xml' ||
      hydratedItem?.mimeType === 'image/svg+xml' ||
      resolvedImageSrc.startsWith('data:image/svg+xml');

    return (
      <>
        <div
          data-testid="inline-media-image"
          className="max-w-xl rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#2E3038] bg-white dark:bg-[#191B20]"
        >
          <div className="relative bg-[#F5F6F8] dark:bg-[#111318] flex items-center justify-center min-h-[180px]">
            {resolvedImageSrc ? (
              <>
                <img
                  src={resolvedImageSrc}
                  alt={media.prompt}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onClick={() => setLightboxOpen(true)}
                  className="w-full max-h-[440px] object-contain cursor-zoom-in"
                />
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label="Open full-size image preview"
                  className="absolute top-2.5 right-2.5 p-2 rounded-lg bg-black/55 hover:bg-black/75 text-white backdrop-blur-xs transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </>
            ) : loadingItem ? (
              <div className="py-12 flex items-center gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading image…</span>
              </div>
            ) : (
              <div className="py-10 px-4 flex flex-col items-center gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                <ImageIcon className="w-5 h-5 opacity-60" />
                <span>Image preview unavailable</span>
              </div>
            )}
          </div>

          <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEEF2] dark:border-[#262830]">
            <div className="min-w-0 flex items-center gap-1.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">
              <span className="truncate font-medium text-[#18181B] dark:text-[#F4F4F5]">
                {media.fileName || 'Generated Visual'}
              </span>
              {media.aspectRatio && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">{media.aspectRatio}</span>
                </>
              )}
              {media.sizeBytes ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums whitespace-nowrap">{formatBytes(media.sizeBytes)}</span>
                </>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isHybridImage ? (
                <>
                  <button
                    type="button"
                    disabled={downloadingKey !== null}
                    onClick={() => void handleDownloadPrimary('png')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#18181B] text-white dark:bg-white dark:text-[#18181B] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap"
                  >
                    {downloadingKey === 'png' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingKey !== null}
                    onClick={() => void handleDownloadPrimary('jpg')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#18181B] dark:text-[#ECECEC] hover:border-[#4F6BFF]/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {downloadingKey === 'jpg' ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                    <span>JPG</span>
                  </button>
                  {isSvgDesign && (
                    <button
                      type="button"
                      disabled={downloadingKey !== null}
                      onClick={() => void handleDownloadPrimary('svg')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#18181B] dark:text-[#ECECEC] hover:border-[#4F6BFF]/60 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <span>SVG</span>
                    </button>
                  )}
                </>
              ) : (
                <a
                  href={media.url}
                  download={`sostaai-image-${media.id}.png`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181B] text-white dark:bg-white dark:text-[#18181B] text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="px-3.5 py-2 border-t border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {lightboxOpen && resolvedImageSrc && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Image full preview"
            onClick={() => setLightboxOpen(false)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-4xl max-h-[90vh] flex flex-col items-center gap-3"
            >
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close preview"
                className="self-end p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={resolvedImageSrc}
                alt={media.prompt}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[80vh] rounded-xl object-contain bg-[#0F1117]"
              />
            </div>
          </div>
        )}
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // VIDEO CARD (Preserved cleanly)
  // ---------------------------------------------------------------------------
  if (media.kind === 'video') {
    return (
      <div
        data-testid="inline-media-video"
        className="max-w-lg rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#2E3038] bg-white dark:bg-[#191B20]"
      >
        <video
          src={media.url}
          controls
          playsInline
          preload="metadata"
          className="w-full max-h-[420px] bg-black"
        />
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs border-t border-[#ECEEF2] dark:border-[#262830]">
          <span className="truncate text-[#52525B] dark:text-[#A1A1AA]">
            {media.modelName || 'Video Studio'}
            {media.aspectRatio ? ` · ${media.aspectRatio}` : ''}
            {media.duration ? ` · ${media.duration}` : ''}
          </span>
          <a
            href={media.url}
            download={`sostaai-video-${media.id}.mp4`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181B] text-white dark:bg-white dark:text-[#18181B] font-medium hover:opacity-90 shrink-0 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download</span>
          </a>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // FILE ARTIFACT CARD (PDF, DOCX, XLSX, PPTX, XML, CSV, JSON, HTML, MD, TXT, SVG)
  // ---------------------------------------------------------------------------
  const FormatIcon = getFormatIcon(media.fileFormat);
  const formatLabel = (media.fileFormat || 'file').toUpperCase();
  const sizeLabel = formatBytes(media.sizeBytes);
  const sheets = hydratedItem?.structuredData?.sheets || [];
  const activeSheet = sheets[activeSheetIdx] || sheets[0];
  const slides = hydratedItem?.structuredData?.slides || [];
  const activeSlide = slides[activeSlideIdx] || slides[0];

  return (
    <div
      data-testid="inline-media-file"
      className="max-w-2xl rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#2E3038] bg-white dark:bg-[#191B20]"
    >
      {/* Main File Action Header */}
      <div className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg border border-[#E5E7EB] dark:border-[#2E3038] bg-[#F8F9FB] dark:bg-[#22252D] flex items-center justify-center shrink-0 text-[#3B3B5E] dark:text-[#A5B4FC]">
            <FormatIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#111827] dark:text-[#F4F4F5] truncate">
              {media.fileName || `Generated.${media.fileFormat || 'pdf'}`}
            </p>
            <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA3AF] flex flex-wrap items-center gap-1.5">
              <span className="font-mono tabular-nums font-medium text-[#374151] dark:text-[#D1D5DB]">
                {formatLabel}
              </span>
              {sizeLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{sizeLabel}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>Ready to download</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loadingItem}
            onClick={() => void handleTogglePreview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#18181B] dark:text-[#ECECEC] hover:border-[#4F6BFF]/60 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {loadingItem ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : previewOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <Eye className="w-3.5 h-3.5" />
            )}
            <span>{previewOpen ? 'Hide Preview' : 'Preview'}</span>
          </button>

          <button
            type="button"
            disabled={downloadingKey !== null}
            onClick={() => void handleDownloadPrimary()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#18181B] text-white dark:bg-white dark:text-[#18181B] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap"
          >
            {downloadingKey === 'primary' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Download {formatLabel}</span>
          </button>
        </div>
      </div>

      {/* Cross-Format One-Click Export Bar (e.g. PDF <-> Word DOCX <-> Excel <-> PPTX <-> XML) */}
      {media.altFormats && media.altFormats.length > 0 && (
        <div className="px-3.5 sm:px-4 py-2 border-t border-[#F0F1F4] dark:border-[#242730] bg-[#FAFAFB] dark:bg-[#14161B] flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[#6B7280] dark:text-[#9CA3AF] mr-1">Also download as:</span>
          {media.altFormats.map((fmt) => (
            <button
              key={fmt}
              type="button"
              disabled={downloadingKey !== null}
              onClick={() => void handleCrossExport(fmt)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E2E4E8] dark:border-[#2E313B] bg-white dark:bg-[#1E2128] text-[#1F2937] dark:text-[#E5E7EB] hover:border-[#4F6BFF] hover:text-[#4F6BFF] dark:hover:text-[#93C5FD] font-mono text-[11px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {downloadingKey === fmt ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3 opacity-70" />
              )}
              <span>.{fmt}</span>
            </button>
          ))}
        </div>
      )}

      {/* Inline Expandable Live File Preview */}
      {previewOpen && hydratedItem && (
        <div className="border-t border-[#E5E7EB] dark:border-[#2E3038] bg-[#F8F9FB] dark:bg-[#111318] p-3.5 sm:p-4">
          {hydratedItem.previewKind === 'document' && hydratedItem.structuredData && (
            <div className="max-h-[420px] overflow-y-auto rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-white dark:bg-[#181A20] p-5 sm:p-6 space-y-4 text-sm text-[#1F2937] dark:text-[#E5E7EB]">
              <div className="border-b border-[#E5E7EB] dark:border-[#2A2D36] pb-3">
                <h4 className="text-base font-bold text-[#111827] dark:text-white">
                  {hydratedItem.structuredData.title}
                </h4>
                {(hydratedItem.structuredData.subtitle || hydratedItem.structuredData.date) && (
                  <p className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                    {[hydratedItem.structuredData.subtitle, hydratedItem.structuredData.date]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </div>

              {hydratedItem.structuredData.sections.map((sec, sIdx) => (
                <section key={sIdx} className="space-y-2">
                  <h5 className="text-sm font-semibold text-[#111827] dark:text-white">
                    {sec.heading}
                  </h5>
                  {(sec.paragraphs || []).map((p, pIdx) => (
                    <p key={pIdx} className="leading-relaxed text-[#374151] dark:text-[#D1D5DB]">
                      {p}
                    </p>
                  ))}
                  {sec.bullets && sec.bullets.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-[#374151] dark:text-[#D1D5DB]">
                      {sec.bullets.map((b, bIdx) => (
                        <li key={bIdx}>{b}</li>
                      ))}
                    </ul>
                  )}
                  {sec.table && sec.table.headers.length > 0 && (
                    <div className="overflow-x-auto pt-1">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#E5E7EB] dark:border-[#2E313B] bg-[#F9FAFB] dark:bg-[#20232B]">
                            {sec.table.headers.map((h, hIdx) => (
                              <th
                                key={hIdx}
                                className="text-left font-semibold px-2.5 py-2 text-[#111827] dark:text-[#F4F4F5]"
                              >
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sec.table.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-[#F0F1F4] dark:border-[#242730]"
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-2.5 py-1.5 tabular-nums text-[#374151] dark:text-[#D1D5DB]"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}

          {hydratedItem.previewKind === 'spreadsheet' && activeSheet && (
            <div className="space-y-2.5">
              {sheets.length > 1 && (
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#ECEEF2] dark:bg-[#1D2028] w-fit">
                  {sheets.map((sh, idx) => (
                    <button
                      key={sh.name + idx}
                      type="button"
                      onClick={() => setActiveSheetIdx(idx)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        idx === activeSheetIdx
                          ? 'bg-white dark:bg-[#2A2E39] text-[#111827] dark:text-white shadow-xs'
                          : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-white'
                      }`}
                    >
                      {sh.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="max-h-[360px] overflow-auto rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-white dark:bg-[#181A20]">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-[#F9FAFB] dark:bg-[#20232B] border-b border-[#E5E7EB] dark:border-[#2E313B]">
                    <tr>
                      {activeSheet.headers.map((h, i) => (
                        <th
                          key={i}
                          className="text-left font-semibold px-3 py-2 text-[#111827] dark:text-white whitespace-nowrap"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeSheet.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="border-b border-[#F0F1F4] dark:border-[#242730] hover:bg-[#F9FAFB] dark:hover:bg-[#1F222A]"
                      >
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-3 py-2 font-mono tabular-nums text-[#374151] dark:text-[#D1D5DB] whitespace-nowrap"
                          >
                            {String(cell ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {hydratedItem.previewKind === 'presentation' && activeSlide && (
            <div className="space-y-2.5">
              <div className="rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-[#0F172A] text-white p-6 min-h-[220px] flex flex-col justify-between">
                <div className="space-y-2">
                  <p className="text-xs font-mono tabular-nums text-slate-400">
                    Slide {activeSlideIdx + 1} / {slides.length}
                  </p>
                  <h4 className="text-lg font-bold tracking-tight">{activeSlide.title}</h4>
                  {activeSlide.subtitle && (
                    <p className="text-xs text-slate-300">{activeSlide.subtitle}</p>
                  )}
                  <ul className="pt-2 space-y-1.5 text-sm text-slate-200 list-disc pl-5">
                    {activeSlide.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              </div>
              {slides.length > 1 && (
                <div className="flex items-center justify-between text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  <button
                    type="button"
                    disabled={activeSlideIdx === 0}
                    onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#18181B] dark:text-white disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <span className="font-mono tabular-nums">
                    {activeSlideIdx + 1} / {slides.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeSlideIdx >= slides.length - 1}
                    onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#18181B] dark:text-white disabled:opacity-40"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {hydratedItem.previewKind === 'html' && hydratedItem.previewText && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#ECEEF2] dark:bg-[#1D2028]">
                  <button
                    type="button"
                    onClick={() => setHtmlViewMode('preview')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                      htmlViewMode === 'preview'
                        ? 'bg-white dark:bg-[#2A2E39] text-[#111827] dark:text-white'
                        : 'text-[#6B7280] dark:text-[#9CA3AF]'
                    }`}
                  >
                    Rendered
                  </button>
                  <button
                    type="button"
                    onClick={() => setHtmlViewMode('code')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 ${
                      htmlViewMode === 'code'
                        ? 'bg-white dark:bg-[#2A2E39] text-[#111827] dark:text-white'
                        : 'text-[#6B7280] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    <span>HTML</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyPreviewText()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#374151] dark:text-[#D1D5DB]"
                >
                  {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              {htmlViewMode === 'preview' ? (
                <iframe
                  title={hydratedItem.fileName}
                  sandbox=""
                  srcDoc={hydratedItem.previewText}
                  className="w-full h-[320px] rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-white"
                />
              ) : (
                <pre className="max-h-[320px] overflow-auto rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-[#0F172A] text-slate-100 p-3.5 text-xs font-mono leading-relaxed">
                  {hydratedItem.previewText}
                </pre>
              )}
            </div>
          )}

          {hydratedItem.previewKind === 'svg' && hydratedItem.binaryBase64 && (
            <div className="rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-white dark:bg-[#181A20] p-4 flex items-center justify-center">
              <img
                src={`data:image/svg+xml;base64,${hydratedItem.binaryBase64}`}
                alt={hydratedItem.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[340px] object-contain"
              />
            </div>
          )}

          {hydratedItem.previewKind === 'code' && hydratedItem.previewText && (
            <div className="space-y-2">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleCopyPreviewText()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-[#E2E4E8] dark:border-[#32343A] bg-white dark:bg-[#23252C] text-[#374151] dark:text-[#D1D5DB]"
                >
                  {copiedCode ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="max-h-[340px] overflow-auto rounded-lg border border-[#E5E7EB] dark:border-[#2A2D36] bg-[#0F172A] text-slate-100 p-3.5 text-xs font-mono leading-relaxed whitespace-pre">
                {hydratedItem.previewText}
              </pre>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="px-3.5 py-2 border-t border-rose-200 dark:border-rose-900/40 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
