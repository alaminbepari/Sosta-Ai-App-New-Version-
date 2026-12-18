import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  SKILL_DESCRIPTION_MAX_LEN,
  SKILL_INSTRUCTIONS_MAX_LEN,
  SKILL_NAME_MAX_LEN,
  parseSkillMarkdown,
} from './skillParser';
import { extractSkillFromBuffer } from '../server/skillArchive';

function buildTestZip(entries: Array<{ name: string; content: string; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.from(entry.content, 'utf8');
    const compressedBuf = entry.deflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = entry.deflate ? 8 : 0;

    const local = Buffer.alloc(30 + nameBuf.length + compressedBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressedBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    compressedBuf.copy(local, 30 + nameBuf.length);
    localParts.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(compressedBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test('parseSkillMarkdown extracts YAML frontmatter name, description, and body', () => {
  const raw = `---
name: "Bangla Academic Tutor"
description: Explains STEM topics clearly in Bangla and English.
---
# Teaching Rules
- Always explain step-by-step.
- Include one concrete example.`;

  const parsed = parseSkillMarkdown(raw);
  assert.equal(parsed.name, 'Bangla Academic Tutor');
  assert.equal(parsed.description, 'Explains STEM topics clearly in Bangla and English.');
  assert.equal(parsed.sourceType, 'skill_md');
  assert.match(parsed.instructions, /# Teaching Rules/);
});

test('parseSkillMarkdown falls back to H1 heading and filename cleanly and caps lengths', () => {
  const longBody = 'x'.repeat(SKILL_INSTRUCTIONS_MAX_LEN + 500);
  const parsed = parseSkillMarkdown(`# ${'VeryLongName'.repeat(12)}\n${longBody}`, {
    fileName: 'senior-reviewer.md',
  });
  assert.equal(parsed.name.length, SKILL_NAME_MAX_LEN);
  assert.ok(parsed.description.length <= SKILL_DESCRIPTION_MAX_LEN);
  assert.equal(parsed.instructions.length, SKILL_INSTRUCTIONS_MAX_LEN);
  assert.equal(parsed.sourceType, 'custom');
});

test('extractSkillFromBuffer reads deflated Claude .skill ZIP package with SKILL.md', () => {
  const zip = buildTestZip([
    { name: 'ui-auditor/README.md', content: '# Extra docs', deflate: true },
    {
      name: 'ui-auditor/SKILL.md',
      content: `---\nname: UI Design Auditor\ndescription: Audits spacing, typography, and dark mode contrast.\n---\nAlways check contrast ratios and mobile breakpoints first.`,
      deflate: true,
    },
  ]);

  const extracted = extractSkillFromBuffer({
    buffer: zip,
    fileName: 'ui-auditor.skill',
  });

  assert.equal(extracted.name, 'UI Design Auditor');
  assert.equal(extracted.description, 'Audits spacing, typography, and dark mode contrast.');
  assert.equal(extracted.sourceType, 'claude_skill');
  assert.match(extracted.instructions, /Always check contrast ratios/);
});

test('extractSkillFromBuffer blocks path traversal entries in malicious archives', () => {
  const zip = buildTestZip([
    { name: '../../etc/passwd', content: 'root:x:0:0:', deflate: false },
  ]);

  assert.throws(
    () => extractSkillFromBuffer({ buffer: zip, fileName: 'evil.skill' }),
    /No SKILL\.md/i
  );
});
