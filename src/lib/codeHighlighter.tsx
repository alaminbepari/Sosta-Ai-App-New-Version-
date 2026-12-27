import type { ReactNode } from 'react';

export type HighlightTokenType =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'function'
  | 'type'
  | 'operator'
  | 'punctuation'
  | 'property'
  | 'tag'
  | 'attr';

interface HighlightRule {
  type: HighlightTokenType;
  regex: RegExp;
}

const TOKEN_CLASSES: Record<HighlightTokenType, string> = {
  plain: 'text-slate-800 dark:text-slate-200',
  keyword: 'text-purple-700 dark:text-purple-400 font-medium',
  string: 'text-emerald-700 dark:text-emerald-400',
  comment: 'text-slate-400 dark:text-slate-500 italic',
  number: 'text-amber-700 dark:text-amber-300',
  function: 'text-blue-700 dark:text-sky-300',
  type: 'text-teal-700 dark:text-teal-300',
  operator: 'text-sky-700 dark:text-cyan-300',
  punctuation: 'text-slate-500 dark:text-slate-400',
  property: 'text-rose-700 dark:text-rose-300',
  tag: 'text-rose-700 dark:text-rose-400',
  attr: 'text-amber-700 dark:text-amber-300',
};

const JS_KEYWORDS =
  /\b(?:async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|readonly|return|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield)\b/y;

const PY_KEYWORDS =
  /\b(?:False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b/y;

const SHELL_KEYWORDS =
  /\b(?:if|then|else|elif|fi|for|while|do|done|case|esac|in|function|export|local|return|exit|echo|cd|ls|mkdir|rm|cp|mv|grep|sed|awk|curl|npm|npx|pnpm|yarn|node|python|python3|git|docker|sudo)\b/y;

const SQL_KEYWORDS =
  /\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|JOIN|INNER|LEFT|RIGHT|OUTER|ON|GROUP|BY|ORDER|ASC|DESC|LIMIT|OFFSET|AS|AND|OR|NOT|NULL|IS|IN|EXISTS|HAVING|UNION|ALL|DISTINCT|COUNT|SUM|AVG|MAX|MIN|PRIMARY|KEY|FOREIGN|REFERENCES|INDEX|IF|BEGIN|COMMIT|ROLLBACK|select|from|where|insert|into|values|update|set|delete|create|table|alter|drop|join|inner|left|right|outer|on|group|by|order|asc|desc|limit|offset|as|and|or|not|null|is|in|exists|having|union|all|distinct|count|sum|avg|max|min|primary|key|foreign|references|index|if|begin|commit|rollback)\b/y;

const GENERIC_KEYWORDS =
  /\b(?:abstract|as|async|await|bool|boolean|break|byte|case|catch|char|class|const|continue|default|defer|define|def|do|double|elif|else|enum|export|extends|false|final|finally|float|fn|for|from|func|function|go|if|impl|implements|import|in|include|int|interface|is|let|long|loop|match|mod|mut|namespace|new|nil|none|null|or|override|package|private|protected|pub|public|readonly|return|self|short|signed|sizeof|static|struct|super|switch|template|this|throw|throws|true|try|type|typedef|typeof|uint|undefined|union|unsigned|use|using|val|var|virtual|void|volatile|where|while|with|yield)\b/y;

function normalizeLanguage(lang: string): string {
  const clean = (lang || '').trim().toLowerCase();
  const aliases: Record<string, string> = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'jsx',
    ts: 'typescript',
    tsx: 'tsx',
    py: 'python',
    python3: 'python',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    yml: 'yaml',
    md: 'markdown',
    htm: 'html',
    xml: 'html',
    svg: 'html',
    postgres: 'sql',
    postgresql: 'sql',
    mysql: 'sql',
    sqlite: 'sql',
  };
  return aliases[clean] || clean || 'plaintext';
}

export function formatLanguageLabel(lang: string): string {
  const clean = (lang || '').trim().toLowerCase();
  if (!clean || clean === 'code' || clean === 'text' || clean === 'txt') {
    return 'text';
  }
  const display: Record<string, string> = {
    js: 'JavaScript',
    javascript: 'JavaScript',
    jsx: 'JSX',
    ts: 'TypeScript',
    typescript: 'TypeScript',
    tsx: 'TSX',
    py: 'Python',
    python: 'Python',
    html: 'HTML',
    svg: 'SVG',
    xml: 'XML',
    css: 'CSS',
    scss: 'SCSS',
    json: 'JSON',
    bash: 'Bash',
    sh: 'Shell',
    shell: 'Shell',
    zsh: 'Zsh',
    sql: 'SQL',
    yaml: 'YAML',
    yml: 'YAML',
    md: 'Markdown',
    markdown: 'Markdown',
    go: 'Go',
    rust: 'Rust',
    rs: 'Rust',
    java: 'Java',
    cpp: 'C++',
    c: 'C',
    php: 'PHP',
    ruby: 'Ruby',
    rb: 'Ruby',
  };
  return display[clean] || clean;
}

function getRulesForLanguage(normLang: string): HighlightRule[] {
  if (normLang === 'json') {
    return [
      { type: 'property', regex: /"(?:\\.|[^"\\])*"(?=\s*:)/y },
      { type: 'string', regex: /"(?:\\.|[^"\\])*"/y },
      { type: 'number', regex: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y },
      { type: 'keyword', regex: /\b(?:true|false|null)\b/y },
      { type: 'punctuation', regex: /[{}[\]:,]/y },
    ];
  }

  if (normLang === 'html') {
    return [
      { type: 'comment', regex: /<!--[\s\S]*?(?:-->|$)/y },
      { type: 'tag', regex: /<\/?[A-Za-z][\w:-]*/y },
      { type: 'tag', regex: /\/?>/y },
      { type: 'attr', regex: /\b[A-Za-z_:][\w:.-]*(?=\s*=)/y },
      { type: 'string', regex: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y },
      { type: 'operator', regex: /=/y },
    ];
  }

  if (normLang === 'css' || normLang === 'scss') {
    return [
      { type: 'comment', regex: /\/\*[\s\S]*?(?:\*\/|$)/y },
      { type: 'string', regex: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/y },
      { type: 'keyword', regex: /@[a-z-]+|\!important\b/y },
      { type: 'property', regex: /[a-z-]+(?=\s*:)/y },
      { type: 'number', regex: /#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|dvh|%|s|ms|deg)?\b/y },
      { type: 'function', regex: /\b[a-z-]+(?=\s*\()/y },
      { type: 'punctuation', regex: /[{}();:,]/y },
    ];
  }

  if (normLang === 'python') {
    return [
      { type: 'comment', regex: /#[^\n]*/y },
      { type: 'string', regex: /(?:[furbFURB]{0,2})(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/y },
      { type: 'attr', regex: /@[A-Za-z_][\w.]*/y },
      { type: 'keyword', regex: PY_KEYWORDS },
      { type: 'number', regex: /\b0[xXoObB][\da-fA-F_]+\b|\b\d+(?:_\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?j?\b/y },
      { type: 'type', regex: /\b[A-Z][A-Za-z0-9_]*\b/y },
      { type: 'function', regex: /\b[a-z_][\w]*(?=\s*\()/y },
      { type: 'operator', regex: /->|==|!=|<=|>=|\*\*|\/\/|[+\-*/%=<>!&|^~]/y },
      { type: 'punctuation', regex: /[{}[\](),.:;]/y },
    ];
  }

  if (normLang === 'bash') {
    return [
      { type: 'comment', regex: /#[^\n]*/y },
      { type: 'string', regex: /"(?:\\.|[^"\\])*"|'[^']*'/y },
      { type: 'property', regex: /\$\{?[A-Za-z_][\w]*\}?|\$[0-9@#?*!]/y },
      { type: 'keyword', regex: SHELL_KEYWORDS },
      { type: 'attr', regex: /(?:^|\s)--?[A-Za-z0-9-]+/y },
      { type: 'number', regex: /\b\d+\b/y },
      { type: 'operator', regex: /&&|\|\||>>|>|<|\|/y },
    ];
  }

  if (normLang === 'sql') {
    return [
      { type: 'comment', regex: /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y },
      { type: 'string', regex: /'(?:''|[^'])*'/y },
      { type: 'keyword', regex: SQL_KEYWORDS },
      { type: 'number', regex: /\b\d+(?:\.\d+)?\b/y },
      { type: 'function', regex: /\b[A-Za-z_][\w]*(?=\s*\()/y },
      { type: 'operator', regex: /<>|!=|<=|>=|[=<>+\-*/%]/y },
      { type: 'punctuation', regex: /[(),.;]/y },
    ];
  }

  if (normLang === 'plaintext' || normLang === 'text') {
    return [];
  }

  const keywordRegex =
    normLang === 'javascript' || normLang === 'jsx' || normLang === 'typescript' || normLang === 'tsx'
      ? JS_KEYWORDS
      : GENERIC_KEYWORDS;

  return [
    { type: 'comment', regex: /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y },
    { type: 'string', regex: /`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y },
    { type: 'keyword', regex: keywordRegex },
    { type: 'number', regex: /\b0[xXoObB][\da-fA-F_]+n?\b|\b\d+(?:_\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?n?\b/y },
    { type: 'type', regex: /\b[A-Z][A-Za-z0-9_]*\b/y },
    { type: 'function', regex: /\b[a-z_$][\w$]*(?=\s*\()/y },
    { type: 'property', regex: /(?<=\.)[A-Za-z_$][\w$]*/y },
    { type: 'operator', regex: /=>|===|!==|==|!=|<=|>=|\?\?|\?\.|\.\.\.|[+\-*/%=<>!&|^~?:]/y },
    { type: 'punctuation', regex: /[{}[\](),.;]/y },
  ];
}

export function highlightCode(code: string, language: string): ReactNode {
  const normLang = normalizeLanguage(language);
  const rules = getRulesForLanguage(normLang);
  if (rules.length === 0 || !code) {
    return code;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  let plainStart = 0;
  let keyIdx = 0;

  while (cursor < code.length) {
    let matchedType: HighlightTokenType | null = null;
    let matchedEnd = cursor;

    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      rule.regex.lastIndex = cursor;
      const m = rule.regex.exec(code);
      if (m && m[0].length > 0) {
        matchedType = rule.type;
        matchedEnd = cursor + m[0].length;
        break;
      }
    }

    if (matchedType) {
      if (cursor > plainStart) {
        nodes.push(code.slice(plainStart, cursor));
      }
      const tokenText = code.slice(cursor, matchedEnd);
      nodes.push(
        <span key={keyIdx++} className={TOKEN_CLASSES[matchedType]}>
          {tokenText}
        </span>
      );
      cursor = matchedEnd;
      plainStart = matchedEnd;
    } else {
      cursor += 1;
    }
  }

  if (plainStart < code.length) {
    nodes.push(code.slice(plainStart));
  }

  return nodes;
}
