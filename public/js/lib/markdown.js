/**
 * 安全的 Markdown → DOM 轉換。
 * 不使用 innerHTML：所有文字都以 textNode 建立，AI 回覆中的 HTML 標籤只會被當成純文字顯示。
 * 支援：標題、清單、粗體、斜體、行內程式碼、分隔線、【景點】標示。
 */

/** @param {string} text @param {{linkify?: (name: string) => string|null}} [opts] */
export function renderMarkdown(text, opts = {}) {
  const root = document.createElement("div");
  root.className = "md";
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  let list = null;
  let para = null;

  const closeList = () => { list = null; };
  const closePara = () => { para = null; };

  for (const line of lines) {
    let m;
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      closeList(); closePara();
      root.appendChild(document.createElement("hr"));
    } else if ((m = line.match(/^\s*#{1,6}\s+(.*)$/))) {
      closeList(); closePara();
      const h = document.createElement("h4");
      appendInline(h, m[1], opts);
      root.appendChild(h);
    } else if ((m = line.match(/^(\s*)[-*•]\s+(.*)$/)) || (m = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/))) {
      closePara();
      const ordered = /^\s*\d/.test(line);
      const content = ordered ? m[3] : m[2];
      const tag = ordered ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = document.createElement(tag);
        root.appendChild(list);
      }
      const li = document.createElement("li");
      appendInline(li, content, opts);
      list.appendChild(li);
    } else if (line.trim() === "") {
      closeList(); closePara();
    } else {
      closeList();
      if (!para) {
        para = document.createElement("p");
        root.appendChild(para);
      } else {
        para.appendChild(document.createElement("br"));
      }
      appendInline(para, line.trim(), opts);
    }
  }
  return root;
}

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|【[^】]{1,40}】|\*[^*\s][^*]*\*)/g;

function appendInline(parent, text, opts) {
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    const tok = match[0];
    let el;
    if (tok.startsWith("**") || tok.startsWith("__")) {
      el = document.createElement("strong");
      appendInline(el, tok.slice(2, -2), opts);
    } else if (tok.startsWith("`")) {
      el = document.createElement("code");
      el.textContent = tok.slice(1, -1);
    } else if (tok.startsWith("【")) {
      const name = tok.slice(1, -1);
      const href = opts.linkify?.(name);
      if (href) {
        el = document.createElement("a");
        el.href = href;
        el.appendChild(Object.assign(document.createElement("mark"), { textContent: name }));
      } else {
        el = Object.assign(document.createElement("mark"), { textContent: name });
      }
    } else {
      el = document.createElement("em");
      appendInline(el, tok.slice(1, -1), opts);
    }
    parent.appendChild(el);
    last = match.index + tok.length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}
