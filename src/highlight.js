/**
 * 轻量级服务端语法高亮（零第三方依赖）。
 *
 * 设计目标：
 *  - 在 Markdown 渲染阶段为围栏代码块（```lang）着色；
 *  - 输出仅包含转义文本与固定 class 的 <span>，可安全交给 sanitize-html 再次过滤；
 *  - 覆盖常见语言：JS/TS、Python、Java、C/C++/C#、Go、Rust、PHP、Ruby、
 *    Bash、SQL、JSON、HTML/XML、CSS/SCSS、YAML、INI、Diff、Markdown 等；
 *  - 未知语言安全降级为纯文本转义，不抛异常。
 */

const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>]/g, (ch) => ESCAPE_MAP[ch]);
}

function span(cls, text) {
  if (!text) return '';
  return `<span class="tok-${cls}">${escapeHtml(text)}</span>`;
}

function set(list) {
  return new Set(list || []);
}

const EMPTY = new Set();

const IDENT_RE = /[A-Za-z_$\u00a1-\uffff][\w$\u00a1-\uffff]*/y;
const NUMBER_RE =
  /(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)(?:[A-Za-z%]+)?/y;

const COMMON_LITERALS = ['true', 'false', 'null', 'undefined', 'nil', 'None', 'True', 'False'];

/* ------------------------------------------------------------------ */
/* 通用词法高亮                                                        */
/* ------------------------------------------------------------------ */

function tokenize(code, cfg) {
  const n = code.length;
  const strings = (cfg.strings || ["'", '"']).slice().sort((a, b) => b.length - a.length);
  const lineComments = cfg.line || [];
  const blockComments = cfg.block || [];
  const keywords = cfg.keywords || EMPTY;
  const literals = cfg.literals || EMPTY;
  const types = cfg.types || EMPTY;
  const ci = !!cfg.caseInsensitive;

  let out = '';
  let i = 0;

  const startsWith = (s, at) => code.startsWith(s, at);
  const peekNonSpace = (from) => {
    let k = from;
    while (k < n && (code[k] === ' ' || code[k] === '\t')) k += 1;
    return code[k] || '';
  };

  while (i < n) {
    // 1) 块注释
    let handled = false;
    for (const [open, close] of blockComments) {
      if (startsWith(open, i)) {
        let end = code.indexOf(close, i + open.length);
        end = end === -1 ? n : end + close.length;
        out += span('comment', code.slice(i, end));
        i = end;
        handled = true;
        break;
      }
    }
    if (handled) continue;

    // 2) 行注释
    for (const lc of lineComments) {
      if (startsWith(lc, i)) {
        // 避免把 "http://" 里的 // 当注释（简单判断前一个字符是否为标识符）
        const prev = code[i - 1] || '';
        if (lc === '//' && /[\w$]/.test(prev)) break;
        let end = code.indexOf('\n', i);
        end = end === -1 ? n : end;
        out += span('comment', code.slice(i, end));
        i = end;
        handled = true;
        break;
      }
    }
    if (handled) continue;

    // 3) 预处理指令（C/C++/C#）
    if (cfg.preprocessor && code[i] === '#' && (i === 0 || code[i - 1] === '\n')) {
      let end = code.indexOf('\n', i);
      end = end === -1 ? n : end;
      out += span('meta', code.slice(i, end));
      i = end;
      continue;
    }

    // 4) 字符串
    const quote = strings.find((q) => startsWith(q, i));
    if (quote) {
      const multiline = quote.length > 1 || quote === '`';
      let j = i + quote.length;
      let closed = false;
      while (j < n) {
        const ch = code[j];
        if (ch === '\\') {
          j += 2;
          continue;
        }
        if (startsWith(quote, j)) {
          j += quote.length;
          closed = true;
          break;
        }
        if (!multiline && ch === '\n') break;
        j += 1;
      }
      const text = code.slice(i, j);
      const isPropertyKey = closed && cfg.stringKeysAsAttr && peekNonSpace(j) === ':';
      out += span(isPropertyKey ? 'attr' : 'string', text);
      i = j;
      continue;
    }

    // 5) 数字
    NUMBER_RE.lastIndex = i;
    const num = NUMBER_RE.exec(code);
    if (num && num.index === i) {
      out += span('number', num[0]);
      i += num[0].length;
      continue;
    }

    // 6) 十六进制颜色（CSS）
    if (cfg.hashColors && code[i] === '#') {
      const m = /^#(?:[0-9a-fA-F]{3,8})\b/.exec(code.slice(i));
      if (m) {
        out += span('number', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // 7) 标识符 / 关键字
    IDENT_RE.lastIndex = i;
    const id = IDENT_RE.exec(code);
    if (id && id.index === i) {
      const word = id[0];
      const key = ci ? word.toLowerCase() : word;
      const next = peekNonSpace(i + word.length);
      let cls = '';

      if (keywords.has(key)) cls = 'keyword';
      else if (literals.has(key)) cls = 'literal';
      else if (types.has(key)) cls = 'type';
      else if (word[0] === '$' && cfg.dollarVars) cls = 'variable';
      else if (cfg.keyColon && next === ':') cls = 'attr';
      else if (cfg.functions !== false && next === '(') cls = 'function';
      else if (cfg.uppercaseTypes && /^[A-Z]/.test(word) && word.length > 1) cls = 'type';

      out += cls ? span(cls, word) : escapeHtml(word);
      i += word.length;
      continue;
    }

    // 8) 运算符与标点
    const ch = code[i];
    if ('+-*/%=<>!&|^~?:'.includes(ch)) {
      let j = i + 1;
      while (j < n && '+-*/%=<>!&|^~?:'.includes(code[j]) && j - i < 3) j += 1;
      out += span('operator', code.slice(i, j));
      i = j;
      continue;
    }
    if ('(){}[];,.' .includes(ch)) {
      out += span('punct', ch);
      i += 1;
      continue;
    }

    // 9) 其它字符（含空白与换行）
    out += escapeHtml(ch);
    i += 1;
  }

  return out;
}

/* ------------------------------------------------------------------ */
/* 各语言配置                                                          */
/* ------------------------------------------------------------------ */

const JS_KEYWORDS = [
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'let', 'new', 'of', 'return', 'static', 'super', 'switch', 'this', 'throw', 'try', 'typeof',
  'var', 'void', 'while', 'with', 'yield', 'async', 'await', 'get', 'set', 'from', 'as',
];

const JS_TYPES = [
  'Array', 'Boolean', 'Date', 'Error', 'Function', 'JSON', 'Map', 'Math', 'Number', 'Object',
  'Promise', 'RegExp', 'Set', 'String', 'Symbol', 'WeakMap', 'WeakSet', 'BigInt', 'Infinity',
  'NaN', 'console', 'window', 'document', 'globalThis', 'process', 'Buffer', 'require', 'module',
  'exports', 'Intl', 'Reflect', 'Proxy',
];

const PY_KEYWORDS = [
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda',
  'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'match',
  'case',
];

const PY_TYPES = [
  'int', 'float', 'str', 'bool', 'list', 'dict', 'set', 'tuple', 'bytes', 'object', 'type',
  'Exception', 'ValueError', 'TypeError', 'KeyError', 'range', 'len', 'print', 'open', 'super',
  'self', 'cls', 'None', 'True', 'False',
];

const JAVA_KEYWORDS = [
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
  'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float',
  'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native',
  'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp',
  'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void',
  'volatile', 'while', 'var', 'record', 'sealed', 'permits', 'yield',
];

const C_KEYWORDS = [
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum',
  'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register', 'restrict',
  'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
  'unsigned', 'void', 'volatile', 'while', '_Bool', '_Complex', '_Atomic',
];

const CPP_KEYWORDS = C_KEYWORDS.concat([
  'alignas', 'alignof', 'and', 'and_eq', 'asm', 'bitand', 'bitor', 'bool', 'catch', 'char8_t',
  'char16_t', 'char32_t', 'class', 'compl', 'concept', 'consteval', 'constexpr', 'constinit',
  'const_cast', 'co_await', 'co_return', 'co_yield', 'decltype', 'delete', 'dynamic_cast',
  'explicit', 'export', 'false', 'friend', 'mutable', 'namespace', 'new', 'noexcept', 'not',
  'not_eq', 'nullptr', 'operator', 'or', 'or_eq', 'override', 'private', 'protected', 'public',
  'reinterpret_cast', 'requires', 'static_assert', 'static_cast', 'template', 'this',
  'thread_local', 'throw', 'true', 'try', 'typeid', 'typename', 'using', 'virtual', 'xor',
  'xor_eq',
]);

const CS_KEYWORDS = [
  'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class',
  'const', 'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event',
  'explicit', 'extern', 'false', 'finally', 'fixed', 'float', 'for', 'foreach', 'goto', 'if',
  'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new',
  'null', 'object', 'operator', 'out', 'override', 'params', 'private', 'protected', 'public',
  'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short', 'sizeof', 'stackalloc', 'static',
  'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'uint', 'ulong',
  'unchecked', 'unsafe', 'ushort', 'using', 'var', 'virtual', 'void', 'volatile', 'while',
  'async', 'await', 'record', 'init',
];

const GO_KEYWORDS = [
  'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for',
  'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return',
  'select', 'struct', 'switch', 'type', 'var',
];

const RUST_KEYWORDS = [
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum', 'extern',
  'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub',
  'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type',
  'unsafe', 'use', 'where', 'while', 'union', 'macro_rules',
];

const PHP_KEYWORDS = [
  'abstract', 'and', 'array', 'as', 'break', 'callable', 'case', 'catch', 'class', 'clone',
  'const', 'continue', 'declare', 'default', 'do', 'echo', 'else', 'elseif', 'empty', 'enddeclare',
  'endfor', 'endforeach', 'endif', 'endswitch', 'endwhile', 'enum', 'eval', 'exit', 'extends',
  'final', 'finally', 'fn', 'for', 'foreach', 'function', 'global', 'goto', 'if', 'implements',
  'include', 'include_once', 'instanceof', 'insteadof', 'interface', 'isset', 'list', 'match',
  'namespace', 'new', 'or', 'print', 'private', 'protected', 'public', 'readonly', 'require',
  'require_once', 'return', 'static', 'switch', 'throw', 'trait', 'try', 'unset', 'use', 'var',
  'while', 'xor', 'yield',
];

const RUBY_KEYWORDS = [
  'alias', 'and', 'begin', 'break', 'case', 'class', 'def', 'defined?', 'do', 'else', 'elsif',
  'end', 'ensure', 'for', 'if', 'in', 'module', 'next', 'not', 'or', 'redo', 'rescue', 'retry',
  'return', 'self', 'super', 'then', 'undef', 'unless', 'until', 'when', 'while', 'yield', 'require',
];

const BASH_KEYWORDS = [
  'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac',
  'in', 'function', 'select', 'time', 'coproc', 'local', 'return', 'break', 'continue', 'export',
  'unset', 'readonly', 'declare', 'typeset', 'alias', 'source', 'echo', 'exit', 'shift', 'set',
];

const BASH_TYPES = ['true', 'false', 'test', 'sudo', 'cd', 'ls', 'cp', 'mv', 'rm', 'mkdir', 'chmod', 'chown', 'grep', 'sed', 'awk', 'curl', 'wget', 'npm', 'node', 'git', 'docker'];

const SQL_KEYWORDS = [
  'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create',
  'table', 'alter', 'drop', 'index', 'view', 'join', 'inner', 'left', 'right', 'full', 'outer',
  'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'distinct', 'as', 'and', 'or', 'not',
  'null', 'is', 'in', 'between', 'like', 'exists', 'case', 'when', 'then', 'else', 'end', 'union',
  'all', 'primary', 'key', 'foreign', 'references', 'default', 'unique', 'check', 'constraint',
  'cascade', 'begin', 'commit', 'rollback', 'transaction', 'if', 'replace', 'with', 'asc', 'desc',
  'count', 'sum', 'avg', 'min', 'max', 'coalesce', 'cast', 'int', 'integer', 'text', 'varchar',
  'date', 'datetime', 'boolean', 'blob', 'real', 'pragma',
];

const CSS_KEYWORDS = [
  'important', 'media', 'supports', 'keyframes', 'font-face', 'import', 'charset', 'namespace',
  'page', 'layer', 'container', 'from', 'to', 'and', 'or', 'not', 'only', 'screen', 'print',
];

const DOCKER_KEYWORDS = [
  'FROM', 'RUN', 'CMD', 'LABEL', 'MAINTAINER', 'EXPOSE', 'ENV', 'ADD', 'COPY', 'ENTRYPOINT',
  'VOLUME', 'USER', 'WORKDIR', 'ARG', 'ONBUILD', 'STOPSIGNAL', 'HEALTHCHECK', 'SHELL', 'AS',
];

const MAKEFILE_KEYWORDS = ['ifeq', 'ifneq', 'ifdef', 'ifndef', 'else', 'endif', 'include', 'define', 'endef', 'export', 'unexport', 'override', '.PHONY'];

const LANGUAGES = {
  javascript: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ["'", '"', '`'],
    keywords: set(JS_KEYWORDS),
    literals: set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']),
    types: set(JS_TYPES),
  },
  typescript: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ["'", '"', '`'],
    keywords: set(JS_KEYWORDS.concat([
      'abstract', 'any', 'boolean', 'declare', 'enum', 'implements', 'interface', 'keyof',
      'namespace', 'never', 'number', 'object', 'private', 'protected', 'public', 'readonly',
      'string', 'symbol', 'type', 'unknown', 'infer', 'is', 'asserts', 'satisfies', 'override',
    ])),
    literals: set(['true', 'false', 'null', 'undefined']),
    types: set(JS_TYPES.concat(['Record', 'Partial', 'Pick', 'Omit', 'Readonly', 'ReturnType', 'Awaited'])),
  },
  python: {
    line: ['#'],
    strings: ["'''", '"""', "'", '"'],
    keywords: set(PY_KEYWORDS),
    literals: set(['True', 'False', 'None']),
    types: set(PY_TYPES),
  },
  java: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(JAVA_KEYWORDS),
    literals: set(['true', 'false', 'null']),
    types: set(['String', 'Integer', 'Long', 'Double', 'Float', 'Boolean', 'Object', 'List', 'Map', 'Set', 'ArrayList', 'HashMap', 'Optional', 'Stream', 'System', 'Math', 'Exception']),
  },
  c: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(C_KEYWORDS),
    literals: set(['true', 'false', 'NULL']),
    types: set(['size_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'FILE', 'bool']),
    preprocessor: true,
  },
  cpp: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(CPP_KEYWORDS),
    literals: set(['true', 'false', 'nullptr', 'NULL']),
    types: set(['string', 'vector', 'map', 'set', 'unordered_map', 'unordered_set', 'shared_ptr', 'unique_ptr', 'optional', 'size_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'FILE', 'bool', 'std']),
    preprocessor: true,
  },
  csharp: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'"],
    keywords: set(CS_KEYWORDS),
    literals: set(['true', 'false', 'null']),
    types: set(['String', 'Int32', 'Int64', 'Double', 'Boolean', 'Object', 'List', 'Dictionary', 'Task', 'Console', 'Math', 'Exception']),
    preprocessor: true,
  },
  go: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', '`', "'"],
    keywords: set(GO_KEYWORDS),
    literals: set(['true', 'false', 'nil', 'iota']),
    types: set(['string', 'int', 'int8', 'int16', 'int32', 'int64', 'uint', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'bool', 'byte', 'rune', 'error', 'any', 'make', 'len', 'cap', 'append', 'copy', 'delete', 'panic', 'recover', 'fmt', 'context']),
  },
  rust: {
    line: ['//'],
    block: [['/*', '*/']],
    strings: ['"', "'"],
    keywords: set(RUST_KEYWORDS),
    literals: set(['true', 'false', 'None', 'Some', 'Ok', 'Err']),
    types: set(['i8', 'i16', 'i32', 'i64', 'i128', 'isize', 'u8', 'u16', 'u32', 'u64', 'u128', 'usize', 'f32', 'f64', 'bool', 'char', 'str', 'String', 'Vec', 'Option', 'Result', 'Box', 'Rc', 'Arc', 'HashMap', 'HashSet', 'Self']),
  },
  php: {
    line: ['//', '#'],
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(PHP_KEYWORDS),
    literals: set(['true', 'false', 'null', 'TRUE', 'FALSE', 'NULL']),
    types: set(['int', 'float', 'string', 'bool', 'array', 'object', 'callable', 'iterable', 'self', 'parent', 'static', 'void', 'mixed', 'never']),
    dollarVars: true,
  },
  ruby: {
    line: ['#'],
    strings: ["'", '"'],
    keywords: set(RUBY_KEYWORDS),
    literals: set(['true', 'false', 'nil', 'self']),
    types: set(['String', 'Integer', 'Float', 'Array', 'Hash', 'Symbol', 'Proc', 'Class', 'Module', 'puts', 'require', 'attr_accessor']),
  },
  bash: {
    line: ['#'],
    strings: ["'", '"'],
    keywords: set(BASH_KEYWORDS),
    literals: set(['true', 'false']),
    types: set(BASH_TYPES),
    dollarVars: true,
  },
  sql: {
    line: ['--'],
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(SQL_KEYWORDS),
    literals: set(['null', 'true', 'false']),
    caseInsensitive: true,
  },
  css: {
    block: [['/*', '*/']],
    strings: ["'", '"'],
    keywords: set(CSS_KEYWORDS),
    hashColors: true,
    keyColon: true,
    functions: true,
  },
  json: {
    strings: ['"'],
    keywords: EMPTY,
    literals: set(['true', 'false', 'null']),
    stringKeysAsAttr: true,
  },
  yaml: { custom: highlightYaml },
  ini: { custom: highlightIni },
  diff: { custom: highlightDiff },
  markdown: { custom: highlightMarkdown },
  markup: { custom: highlightMarkup },
  dockerfile: {
    line: ['#'],
    strings: ["'", '"'],
    keywords: set(DOCKER_KEYWORDS),
  },
  makefile: {
    line: ['#'],
    strings: ["'", '"'],
    keywords: set(MAKEFILE_KEYWORDS),
  },
};

/* ------------------------------------------------------------------ */
/* 自定义高亮：标记语言 / 配置语言 / 文本格式                          */
/* ------------------------------------------------------------------ */

function highlightMarkup(code) {
  const TAG_RE = /<!--[\s\S]*?-->|<![^>]*>|<\?[\s\S]*?\?>|<\/?([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^'">])*)(\/?)>/g;
  const ATTR_RE = /([a-zA-Z_:][\w:.-]*)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)?/g;

  let out = '';
  let last = 0;
  let match;
  while ((match = TAG_RE.exec(code)) !== null) {
    out += escapeHtml(code.slice(last, match.index));
    const raw = match[0];
    if (raw.startsWith('<!--')) {
      out += span('comment', raw);
    } else if (raw.startsWith('<!') || raw.startsWith('<?')) {
      out += span('meta', raw);
    } else {
      const closing = raw.startsWith('</');
      const name = match[1];
      const attrs = match[2] || '';
      const selfClose = match[3] || '';
      out += span('punct', closing ? '</' : '<');
      out += span('tag', name);
      out += highlightAttrs(attrs, ATTR_RE);
      out += span('punct', (selfClose || '') + '>');
    }
    last = TAG_RE.lastIndex;
  }
  out += escapeHtml(code.slice(last));
  return out;
}

function highlightAttrs(attrs, ATTR_RE) {
  let out = '';
  let last = 0;
  let m;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(attrs)) !== null) {
    out += escapeHtml(attrs.slice(last, m.index));
    out += span('attr', m[1]);
    if (m[2]) out += span('operator', m[2]);
    if (m[3]) out += span('string', m[3]);
    last = ATTR_RE.lastIndex;
  }
  out += escapeHtml(attrs.slice(last));
  return out;
}

function yamlScalar(text) {
  const trimmed = text.trim();
  if (!trimmed) return escapeHtml(text);
  const lead = text.slice(0, text.indexOf(trimmed));
  const tail = text.slice(lead.length + trimmed.length);
  let body;
  if (/^(['"]).*\1$/.test(trimmed)) body = span('string', trimmed);
  else if (/^(true|false|null|yes|no|on|off|~)$/i.test(trimmed)) body = span('literal', trimmed);
  else if (/^[-+]?\d+(\.\d+)?$/.test(trimmed)) body = span('number', trimmed);
  else body = escapeHtml(trimmed);
  return escapeHtml(lead) + body + escapeHtml(tail);
}

function highlightYaml(code) {
  return code
    .split('\n')
    .map((line) => {
      if (/^\s*#/.test(line)) return span('comment', line);
      if (/^\s*(---|\.\.\.)\s*$/.test(line)) return span('meta', line);
      const kv = /^(\s*(?:-\s+)?)([^\s:#][^:#]*?)(\s*:)(\s*)(.*)$/.exec(line);
      if (kv) {
        return (
          escapeHtml(kv[1]) +
          span('attr', kv[2]) +
          span('operator', kv[3] + kv[4]) +
          yamlScalar(kv[5])
        );
      }
      const bullet = /^(\s*-\s+)(.*)$/.exec(line);
      if (bullet) return escapeHtml(bullet[1]) + yamlScalar(bullet[2]);
      return yamlScalar(line);
    })
    .join('\n');
}

function iniScalar(text) {
  const trimmed = text.trim();
  if (!trimmed) return escapeHtml(text);
  const lead = text.slice(0, text.indexOf(trimmed));
  const tail = text.slice(lead.length + trimmed.length);
  let body;
  if (/^(['"]).*\1$/.test(trimmed)) body = span('string', trimmed);
  else if (/^(true|false|yes|no)$/i.test(trimmed)) body = span('literal', trimmed);
  else if (/^[-+]?\d+(\.\d+)?$/.test(trimmed)) body = span('number', trimmed);
  else body = escapeHtml(trimmed);
  return escapeHtml(lead) + body + escapeHtml(tail);
}

function highlightIni(code) {
  return code
    .split('\n')
    .map((line) => {
      if (/^\s*[#;]/.test(line)) return span('comment', line);
      const section = /^(\s*)(\[[^\]]*\])(.*)$/.exec(line);
      if (section) return escapeHtml(section[1]) + span('type', section[2]) + escapeHtml(section[3]);
      const kv = /^(\s*)([^=:\s][^=:]*?)(\s*[=:])(.*)$/.exec(line);
      if (kv) return escapeHtml(kv[1]) + span('attr', kv[2]) + span('operator', kv[3]) + iniScalar(kv[4]);
      return iniScalar(line);
    })
    .join('\n');
}

function highlightDiff(code) {
  return code
    .split('\n')
    .map((line) => {
      if (/^(diff --git|index |--- |\+\+\+ |@@)/.test(line)) return span('meta', line);
      if (line.startsWith('+')) return span('ins', line || ' ');
      if (line.startsWith('-')) return span('del', line || ' ');
      return escapeHtml(line);
    })
    .join('\n');
}

function markdownInline(line) {
  let s = escapeHtml(line);
  s = s.replace(/(`[^`]*`)/g, '<span class="tok-string">$1</span>');
  s = s.replace(/(\*\*[^*]+\*\*|__[^_]+__)/g, '<span class="tok-keyword">$1</span>');
  s = s.replace(/(\*[^*\n]+\*|_[^_\n]+_)/g, '<span class="tok-type">$1</span>');
  s = s.replace(/(!?\[[^\]]*\]\([^)]*\))/g, '<span class="tok-function">$1</span>');
  return s;
}

function highlightMarkdown(code) {
  let inFence = false;
  return code
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return span('meta', line);
      }
      if (inFence) return escapeHtml(line);
      if (/^\s{0,3}#{1,6}\s/.test(line)) {
        const m = /^(\s{0,3})(#{1,6})(\s+)(.*)$/.exec(line);
        return escapeHtml(m[1]) + span('keyword', m[2]) + escapeHtml(m[3]) + markdownInline(m[4]);
      }
      if (/^\s*>/.test(line)) return span('comment', line);
      if (/^\s*(?:[-*+]|\d+\.)\s/.test(line)) {
        const m = /^(\s*)((?:[-*+]|\d+\.))(\s+)(.*)$/.exec(line);
        return escapeHtml(m[1]) + span('number', m[2]) + escapeHtml(m[3]) + markdownInline(m[4]);
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) return span('meta', line);
      return markdownInline(line);
    })
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* 对外接口                                                            */
/* ------------------------------------------------------------------ */

const ALIASES = {
  js: 'javascript', javascript: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  ts: 'typescript', typescript: 'typescript', tsx: 'typescript',
  py: 'python', python: 'python', python3: 'python',
  java: 'java', kotlin: 'java', kt: 'java', scala: 'java',
  c: 'c', h: 'c',
  cpp: 'cpp', 'c++': 'cpp', cc: 'cpp', hpp: 'cpp', hxx: 'cpp', cxx: 'cpp',
  cs: 'csharp', csharp: 'csharp', 'c#': 'csharp', dotnet: 'csharp',
  go: 'go', golang: 'go',
  rs: 'rust', rust: 'rust',
  php: 'php',
  rb: 'ruby', ruby: 'ruby',
  sh: 'bash', bash: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', powershell: 'bash', ps1: 'bash',
  sql: 'sql', sqlite: 'sql', mysql: 'sql', postgres: 'sql', postgresql: 'sql',
  css: 'css', scss: 'css', less: 'css', sass: 'css',
  json: 'json', jsonc: 'json', json5: 'json',
  yaml: 'yaml', yml: 'yaml',
  ini: 'ini', toml: 'ini', conf: 'ini', properties: 'ini', cfg: 'ini', env: 'ini',
  diff: 'diff', patch: 'diff',
  md: 'markdown', markdown: 'markdown',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', xhtml: 'markup',
  dockerfile: 'dockerfile', docker: 'dockerfile',
  makefile: 'makefile', make: 'makefile', mk: 'makefile',
  text: 'text', plaintext: 'text', plain: 'text', txt: 'text',
};

/** 把语言标识归一化到内部语言键。 */
function normalizeLang(lang) {
  const key = String(lang || '').trim().toLowerCase().split(/\s+/)[0];
  if (!key) return 'text';
  if (ALIASES[key]) return ALIASES[key];
  if (LANGUAGES[key]) return key;
  return 'text';
}

/**
 * 高亮代码，返回安全 HTML。
 * @param {string} code 源码
 * @param {string} lang 语言标识（如 js / python / json）
 */
function highlight(code, lang) {
  const text = String(code == null ? '' : code);
  const key = normalizeLang(lang);
  if (key === 'text') return escapeHtml(text);
  const cfg = LANGUAGES[key];
  if (!cfg) return escapeHtml(text);
  try {
    if (typeof cfg.custom === 'function') return cfg.custom(text);
    return tokenize(text, cfg);
  } catch (_err) {
    return escapeHtml(text);
  }
}

module.exports = {
  highlight,
  normalizeLang,
  escapeHtml,
  supportedLanguages: Object.keys(LANGUAGES),
};
