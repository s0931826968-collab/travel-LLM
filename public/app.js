const messagesEl = document.getElementById("messages");
const form = document.getElementById("chat-form");
const input = document.getElementById("chat-input");
const sendBtn = document.getElementById("send-btn");
const cardsEl = document.getElementById("cards");
const filterEl = document.getElementById("filter");

let sessionId = sessionStorage.getItem("sessionId") || undefined;
/** @type {{role: "user"|"assistant", content: string}[]} */
const history = [];
let destinations = [];

// ---------- 簡易 Markdown 轉 HTML（先跳脫，避免 XSS） ----------
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function renderMarkdown(md) {
  const lines = escapeHtml(md).split("\n");
  let html = "";
  let list = null; // "ul" | "ol" | null
  const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`(.+?)`/g, "<code>$1</code>");
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const line of lines) {
    let m;
    if ((m = line.match(/^#{1,6}\s+(.*)/))) { closeList(); html += `<h4>${inline(m[1])}</h4>`; }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== "ul") { closeList(); html += "<ul>"; list = "ul"; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== "ol") { closeList(); html += "<ol>"; list = "ol"; } html += `<li>${inline(m[1])}</li>`; }
    else if (line.trim() === "") { closeList(); }
    else { closeList(); html += `<p>${inline(line)}</p>`; }
  }
  closeList();
  return html;
}

// ---------- 聊天 ----------
function addMessage(role, text = "") {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  wrap.appendChild(bubble);
  messagesEl.appendChild(wrap);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return bubble;
}

async function ask(question) {
  addMessage("user", question);
  const bubble = addMessage("assistant");
  bubble.classList.add("typing");
  sendBtn.disabled = true;

  let answer = "";
  let sources = [];
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, message: question, history }),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    // 解析 Server-Sent Events
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split("\n\n");
      buffer = events.pop();
      for (const raw of events) {
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const data = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] ?? "{}");
        if (event === "sources") {
          sources = data.sources;
          sessionId = data.sessionId;
          sessionStorage.setItem("sessionId", sessionId);
        } else if (event === "delta") {
          answer += data.text;
          bubble.innerHTML = renderMarkdown(answer);
          messagesEl.scrollTop = messagesEl.scrollHeight;
        } else if (event === "error") {
          throw new Error(data.error);
        }
      }
    }

    if (sources.length) {
      const s = document.createElement("div");
      s.className = "sources";
      s.innerHTML = "參考資料：" + sources.map((x) => `<span>${escapeHtml(x.name)}</span>`).join("");
      bubble.appendChild(s);
    }
    history.push({ role: "user", content: question }, { role: "assistant", content: answer });
    if (history.length > 20) history.splice(0, history.length - 20);
  } catch (err) {
    bubble.innerHTML = `<span class="error">${escapeHtml(err.message || "發生錯誤")}</span>`;
  } finally {
    bubble.classList.remove("typing");
    sendBtn.disabled = false;
    input.focus();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const q = input.value.trim();
  if (!q || sendBtn.disabled) return;
  input.value = "";
  ask(q);
});

document.getElementById("suggestions").addEventListener("click", (e) => {
  if (e.target instanceof HTMLButtonElement && !sendBtn.disabled) ask(e.target.textContent);
});

// ---------- 景點卡片 ----------
function renderCards(list) {
  if (!list.length) { cardsEl.innerHTML = '<p class="muted">沒有符合的景點</p>'; return; }
  cardsEl.innerHTML = list.map((d) => `
    <div class="card" data-name="${escapeHtml(d.name)}">
      <h3>${escapeHtml(d.name)}</h3>
      <div class="loc">${escapeHtml(d.country)}・${escapeHtml(d.city)}｜${escapeHtml(d.bestSeason)}</div>
      <div class="tags">${d.tags.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>
    </div>`).join("");
}

cardsEl.addEventListener("click", (e) => {
  const card = e.target.closest(".card");
  if (card && !sendBtn.disabled) ask(`介紹一下${card.dataset.name}，並給我行程建議`);
});

filterEl.addEventListener("input", () => {
  const q = filterEl.value.trim().toLowerCase();
  renderCards(destinations.filter((d) =>
    [d.name, d.country, d.city, ...d.tags].join(" ").toLowerCase().includes(q)));
});

fetch("/api/destinations")
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
  .then((list) => { destinations = list; renderCards(list); })
  .catch(() => { cardsEl.innerHTML = '<p class="error">無法載入景點（請確認 Firebase 設定並執行 npm run seed）</p>'; });
