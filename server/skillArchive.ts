import { inflateRawSync } from 'node:zlib';
import {
  MAX_EXTRACTED_SKILL_BYTES,
  MAX_IMPORT_FILE_BYTES,
  parseSkillMarkdown,
  type ParsedSkillPayload,
} from '../shared/skillParser';
import type { UserSkillSourceType } from '../shared/types';

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const MAX_ZIP_ENTRIES = 128;

interface ZipCandidateEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export function isZipBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05) &&
    (buf[3] === 0x04 || buf[3] === 0x06)
  );
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      return i;
    }
  }
  return -1;
}

function sanitizeZipEntryName(rawName: string): string | null {
  const normalized = rawName.replace(/\\/g, '/').trim();
  if (!normalized || normalized.endsWith('/')) return null;
  if (normalized.startsWith('/') || normalized.includes('..') || normalized.includes('\0')) {
    return null;
  }
  return normalized;
}

function readZipCentralEntries(buf: Buffer): ZipCandidateEntry[] {
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset === -1) {
    throw new Error('Invalid .skill archive: central directory not found.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralSize = buf.readUInt32LE(eocdOffset + 12);
  const centralOffset = buf.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0 ||
    totalEntries > MAX_ZIP_ENTRIES ||
    centralOffset + centralSize > eocdOffset
  ) {
    throw new Error('Unsupported or oversized .skill archive.');
  }

  const entries: ZipCandidateEntry[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== ZIP_CENTRAL_HEADER_SIG) {
      throw new Error('Corrupted .skill archive entry.');
    }
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + fileNameLen;
    if (nameEnd > buf.length) {
      throw new Error('Truncated .skill archive filename.');
    }
    const rawName = buf.subarray(cursor + 46, nameEnd).toString('utf8');
    const safeName = sanitizeZipEntryName(rawName);
    if (safeName) {
      entries.push({
        name: safeName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }
    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

function extractZipEntryText(buf: Buffer, entry: ZipCandidateEntry): string {
  if (entry.uncompressedSize > MAX_EXTRACTED_SKILL_BYTES) {
    throw new Error('SKILL.md inside .skill archive exceeds maximum allowed size (256 KB).');
  }
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== ZIP_LOCAL_HEADER_SIG) {
    throw new Error('Invalid local entry header inside .skill archive.');
  }
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataStart < 0 || dataEnd > buf.length) {
    throw new Error('Truncated entry data inside .skill archive.');
  }
  const compressedSlice = buf.subarray(dataStart, dataEnd);

  let rawOut: Buffer;
  if (entry.compressionMethod === 0) {
    rawOut = compressedSlice;
  } else if (entry.compressionMethod === 8) {
    rawOut = inflateRawSync(compressedSlice, {
      maxOutputLength: MAX_EXTRACTED_SKILL_BYTES + 1024,
    });
  } else {
    throw new Error('Unsupported compression method inside .skill archive.');
  }

  if (rawOut.length > MAX_EXTRACTED_SKILL_BYTES) {
    throw new Error('Extracted skill instructions exceed 256 KB limit.');
  }
  return rawOut.toString('utf8');
}

function scoreEntryCandidate(entryName: string): number {
  const lower = entryName.toLowerCase();
  const base = lower.split('/').pop() || '';
  const depth = lower.split('/').length;
  if (base === 'skill.md') return 1000 - depth;
  if (base.endsWith('.md') || base.endsWith('.markdown')) return 500 - depth;
  if (base.endsWith('.txt')) return 100 - depth;
  return -1;
}

export function extractSkillFromBuffer(params: {
  buffer: Buffer;
  fileName?: string;
  sourceType?: UserSkillSourceType;
}): ParsedSkillPayload {
  if (params.buffer.length === 0) {
    throw new Error('Uploaded skill file is empty.');
  }
  if (params.buffer.length > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Skill file exceeds maximum allowed size (1 MB).');
  }

  if (isZipBuffer(params.buffer)) {
    const entries = readZipCentralEntries(params.buffer);
    const ranked = entries
      .map((entry) => ({ entry, score: scoreEntryCandidate(entry.name) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    if (ranked.length === 0) {
      throw new Error('No SKILL.md or markdown instructions found inside .skill archive.');
    }

    const best = ranked[0].entry;
    const text = extractZipEntryText(params.buffer, best);
    return parseSkillMarkdown(text, {
      fileName: best.name || params.fileName,
      sourceType: params.sourceType || 'claude_skill',
    });
  }

  if (params.buffer.length > MAX_EXTRACTED_SKILL_BYTES) {
    throw new Error('Skill text file exceeds maximum allowed size (256 KB).');
  }

  return parseSkillMarkdown(params.buffer.toString('utf8'), {
    fileName: params.fileName,
    sourceType: params.sourceType,
  });
}
