import { extractText } from 'unpdf';
import mammoth from 'mammoth';

const MAX_EXTRACTED_CHARS = 45_000;

export interface ExtractedDocumentResult {
  text: string;
  pageCount?: number;
  truncated: boolean;
  detectedType: 'pdf' | 'docx' | 'text';
  scannedPdf?: boolean;
}

export function cleanExtractedText(raw: string, maxChars = MAX_EXTRACTED_CHARS): {
  text: string;
  truncated: boolean;
} {
  // Remove NUL bytes and collapse excessive blank lines
  const sanitized = raw
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

  if (sanitized.length > maxChars) {
    return {
      text: `${sanitized.slice(0, maxChars)}\n\n[Document truncated to ${maxChars.toLocaleString()} characters]`,
      truncated: true,
    };
  }
  return { text: sanitized, truncated: false };
}

export function detectDocumentKind(fileName: string, mimeType: string): 'pdf' | 'docx' | 'text' {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = mimeType.trim().toLowerCase();
  if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    return 'pdf';
  }
  if (
    lowerMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    return 'docx';
  }
  return 'text';
}

export async function extractDocumentTextFromBuffer(params: {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}): Promise<ExtractedDocumentResult> {
  const kind = detectDocumentKind(params.fileName, params.mimeType);

  if (kind === 'pdf') {
    try {
      const { totalPages, text } = await extractText(new Uint8Array(params.buffer), {
        mergePages: true,
      });
      const rawText = Array.isArray(text) ? text.join('\n\n') : String(text ?? '');
      const cleaned = cleanExtractedText(rawText);
      if (!cleaned.text) {
        return {
          text: '',
          pageCount: totalPages,
          truncated: false,
          detectedType: 'pdf',
          scannedPdf: true,
        };
      }
      return {
        text: cleaned.text,
        pageCount: totalPages,
        truncated: cleaned.truncated,
        detectedType: 'pdf',
        scannedPdf: false,
      };
    } catch {
      throw new Error(
        'Could not read this PDF file. Please verify it is a valid, non-password-protected PDF.'
      );
    }
  }

  if (kind === 'docx') {
    try {
      const result = await mammoth.extractRawText({ buffer: params.buffer });
      const cleaned = cleanExtractedText(result.value || '');
      if (!cleaned.text) {
        throw new Error('This Word document appears to be empty.');
      }
      return {
        text: cleaned.text,
        truncated: cleaned.truncated,
        detectedType: 'docx',
      };
    } catch (err) {
      if (err instanceof Error && err.message.includes('appears to be empty')) {
        throw err;
      }
      throw new Error('Could not extract text from this Word (.docx) file. Please check the file format.');
    }
  }

  const decoded = params.buffer.toString('utf8');
  const cleaned = cleanExtractedText(decoded);
  return {
    text: cleaned.text,
    truncated: cleaned.truncated,
    detectedType: 'text',
  };
}
