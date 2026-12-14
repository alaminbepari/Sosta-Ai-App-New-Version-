import React from 'react';

const CONTROL_KW = new Set([
  'import',
  'export',
  'from',
  'as',
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'default',
  'try',
  'catch',
  'finally',
  'throw',
  'await',
  'yield',
]);

const DECL_KW = new Set([
  'const',
  'let',
  'var',
  'function',
  'async',
  'class',
  'extends',
  'implements',
  'interface',
  'type',
  'enum',
  'new',
  'typeof',
  'instanceof',
  'in',
  'of',
  'void',
  'true',
  'false',
  'null',
  'undefined',
  'this',
  'super',
]);

const TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|(`(?:\\[\s\S]|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(<\/?[A-Za-z][A-Za-z0-9.:_-]*|\/>)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\())|(\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

/**
 * Lightweight, XSS-safe VS Code Dark+ tokenizer rendering React text nodes.
 */
export function renderVsCodeHighlightedCode(code: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }

    const [full, comment, str, tag, num, fnCall, ident] = match;
    if (comment) {
      nodes.push(
        <span key={key++} style={{ color: '#6A9955', fontStyle: 'italic' }}>
          {full}
        </span>
      );
    } else if (str) {
      nodes.push(
        <span key={key++} style={{ color: '#CE9178' }}>
          {full}
        </span>
      );
    } else if (tag) {
      const isComponent = /^<\/?[A-Z]/.test(tag);
      nodes.push(
        <span key={key++} style={{ color: isComponent ? '#4EC9B0' : '#569CD6' }}>
          {full}
        </span>
      );
    } else if (num) {
      nodes.push(
        <span key={key++} style={{ color: '#B5CEA8' }}>
          {full}
        </span>
      );
    } else if (fnCall) {
      nodes.push(
        <span key={key++} style={{ color: '#DCDCAA' }}>
          {full}
        </span>
      );
    } else if (ident) {
      if (CONTROL_KW.has(ident)) {
        nodes.push(
          <span key={key++} style={{ color: '#C586C0' }}>
            {full}
          </span>
        );
      } else if (DECL_KW.has(ident)) {
        nodes.push(
          <span key={key++} style={{ color: '#569CD6' }}>
            {full}
          </span>
        );
      } else {
        nodes.push(
          <span key={key++} style={{ color: '#9CDCFE' }}>
            {full}
          </span>
        );
      }
    } else {
      nodes.push(full);
    }

    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }

  return nodes;
}
