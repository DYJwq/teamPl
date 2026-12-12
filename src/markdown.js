/**
 * Markdown 与 LaTeX 渲染模块。
 * 渲染流程（安全）：
 *   1. 先把围栏代码块 / 行内代码抽取为占位符，避免 LaTeX 抽取误伤代码；
 *   2. 抽取 LaTeX 公式为占位符；
 *   3. 还原代码占位符，用 marked 将 Markdown 转为 HTML（代码块由 highlight.js 模块着色）；
 *   4. 用 sanitize-html 做白名单过滤，剔除脚本等不可信 HTML；
 *   5. 用 KaTeX（服务端）将公式占位符还原为安全 HTML。
 */
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');
const katex = require('katex');
const { highlight, normalizeLang } = require('./highlight');

const TOKEN = 'MATHBLOCKPLACEHOLDER';
const CODE_TOKEN = 'CODEPROTECTBLOCK';
const INLINE_TOKEN = 'CODEPROTECTINLINE';

// marked 转义/渲染默认即可，关闭自动把单换行转 <br>，便于公式占位符整体成段。
marked.setOptions({ gfm: true, breaks: false });

// 自定义代码块渲染器：输出带语言标记的高亮 HTML（文本已转义、仅含固定 class 的 span）。
const renderer = new marked.Renderer();
renderer.code = function (code, infostring) {
  const info = String(infostring || '').trim().split(/\s+/)[0];
  const lang = normalizeLang(info);
  const body = highlight(code, info);
  const label = info ? info.replace(/[^\w+#.-]/g, '') : '';
  const attr = label ? ` data-lang="${escapeHtml(label)}"` : '';
  return `<pre class="code-block"${attr}><code class="language-${lang}">${body}</code></pre>`;
};
marked.use({ renderer });

/**
 * 将 Markdown 源文本渲染为已消毒的安全 HTML（含 LaTeX 与代码高亮）。
 * @param {string} content Markdown / LaTeX 源文本
 * @param {object} [opts] 可选配置
 * @param {function} [opts.mentionResolver] @用户名 解析器：入参用户名，返回 { id, username } 或 null
 * @returns {string} 安全 HTML
 */
function renderMarkdown(content, opts) {
  if (content === null || content === undefined) return '';
  let text = String(content);
  const mentionResolver = opts && typeof opts.mentionResolver === 'function' ? opts.mentionResolver : null;

  const blocks = [];
  const inlines = [];
  const maths = [];

  // 1) 保护围栏代码块（``` / ~~~），防止其中的 $ 被当成公式。
  text = text.replace(
    /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\n]*)\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm,
    (whole) => {
      const id = blocks.length;
      blocks.push(whole);
      return `\n\n${CODE_TOKEN}${id}X\n\n`;
    }
  );

  // 2) 保护行内代码 `code`。
  text = text.replace(/`([^`\n]+)`/g, (_whole, body) => {
    const id = inlines.length;
    inlines.push(body);
    return `${INLINE_TOKEN}${id}X`;
  });

  // 2.5) @提及 链接化：代码已被保护，剩余文本中的 @用户名 转换为指向用户主页的链接。
  if (mentionResolver) {
    text = text.replace(/@([A-Za-z0-9_\-\u4e00-\u9fa5]{2,32})/g, (whole, name) => {
      const u = mentionResolver(name);
      return u ? `[@${name}](/users/${u.id})` : whole;
    });
  }

  // 3) 抽取块级公式：$$...$$ 与 \[...\]
  text = text.replace(
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g,
    (_m, d1, d2) => {
      const tex = String(d1 || d2 || '').trim();
      const id = maths.length;
      maths.push({ tex, display: true });
      return `\n\n${TOKEN}${id}\n\n`;
    }
  );

  // 4) 抽取行内公式：\(...\) 与 $...$（$ 前后需为非空白，降低货币误判）
  text = text.replace(
    /\\\(([^\\\n]+?)\\\)|(?<!\$)\$([^\s$][^$\n]*?[^\s$])\$(?!\$)/g,
    (_m, i1, i2) => {
      const tex = String(i1 || i2 || '').trim();
      const id = maths.length;
      maths.push({ tex, display: false });
      return `${TOKEN}${id}`;
    }
  );

  // 5) 还原代码占位符，交回 marked 渲染。
  inlines.forEach((body, i) => {
    text = text.split(`${INLINE_TOKEN}${i}X`).join('`' + body + '`');
  });
  blocks.forEach((raw, i) => {
    text = text.split(`${CODE_TOKEN}${i}X`).join(raw);
  });

  // 6) Markdown -> HTML
  let html = '';
  try {
    html = marked.parse(text);
  } catch (_e) {
    html = `<pre>${escapeHtml(text)}</pre>`;
  }

  // 7) 白名单消毒
  let clean = sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'hr',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'strong', 'em', 'b', 'i', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup',
      'code', 'pre', 'blockquote', 'kbd', 'mark', 'small',
      'ul', 'ol', 'li', 'dl', 'dt', 'dd',
      'a', 'img',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
      'span', 'div', 'details', 'summary',
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
      code: ['class'],
      pre: ['class', 'data-lang'],
      span: ['class'],
      div: ['class'],
      th: ['align'],
      td: ['align'],
      details: ['open'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }),
    },
  });

  // 8) 还原公式：块级公式优先替换整个段落，行内公式直接替换。
  let out = clean;
  for (let i = 0; i < maths.length; i++) {
    const m = maths[i];
    let rendered;
    try {
      rendered = katex.renderToString(m.tex, {
        throwOnError: false,
        displayMode: m.display,
        output: 'html',
        strict: false,
      });
    } catch (_e) {
      rendered = `<code>${escapeHtml(m.tex)}</code>`;
    }
    const token = `${TOKEN}${i}`;
    if (m.display) {
      const paragraphRe = new RegExp(`<p>\\s*${token}\\s*</p>`, 'g');
      if (paragraphRe.test(out)) {
        out = out.replace(paragraphRe, rendered);
      } else {
        out = out.split(token).join(rendered);
      }
    } else {
      out = out.split(token).join(rendered);
    }
  }

  return out;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { renderMarkdown, escapeHtml };
