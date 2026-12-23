/**
 * 管理後台：一鍵匯入景點。
 * 選國家 → 後端從 Wikidata／維基百科找出資料庫裡還沒有的熱門景點（草稿）→ 管理員勾選 → 逐筆新增。
 * 新增走一般的 POST /api/admin/destinations，驗證與 AI 檢索資料都和手動新增相同。
 */
import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { toast } from "../core/toast.js";
import { emptyState } from "../components/states.js";
import { CONTINENTS, labelOf, CATEGORIES } from "../../../shared/taxonomy.js";

/** @param {{ onImported: () => void }} opts */
export function ImportPanel({ onImported }) {
  const el = h("div", { class: "admin-import" });
  let country = "台灣";
  let count = 10;
  let rows = []; // { draft, selected, status: "new"|"saving"|"added"|"error", error }
  let shown = []; // 本次已列出過的 Wikidata 項目，「再找一批」時略過
  let meta = null; // { duplicates, partial, exhausted }
  let searching = false;
  let saving = false;
  let error = null;

  const countrySel = h("select", { class: "select", "aria-label": "國家", onChange: (e) => { country = e.target.value; reset(); } },
    CONTINENTS.flatMap((c) => c.regions.map((r) => h("optgroup", { label: `${c.label}・${r.label}` },
      r.countries.map((x) => h("option", { value: x, selected: x === country }, x))))));
  const countSel = h("select", { class: "select", "aria-label": "數量", onChange: (e) => { count = Number(e.target.value); draw(); } },
    [5, 10, 15, 20].map((n) => h("option", { value: n, selected: n === count }, `${n} 個`)));

  function reset() {
    rows = [];
    shown = [];
    meta = null;
    error = null;
    draw();
  }

  async function search(more = false) {
    if (searching || saving) return;
    searching = true;
    error = null;
    if (!more) { rows = []; shown = []; meta = null; }
    draw();
    try {
      const r = await api.admin.importPreview({ country, count, exclude: shown });
      meta = r;
      shown.push(...r.drafts.map((d) => d.qid));
      rows.push(...r.drafts.map((draft) => ({ draft, selected: true, status: "new", error: "" })));
      if (!r.drafts.length) toast(more ? "沒有更多可以匯入的景點了" : "沒有找到資料庫裡還沒有的景點");
    } catch (err) {
      error = err;
    } finally {
      searching = false;
      draw();
    }
  }

  async function addSelected() {
    const todo = rows.filter((r) => r.selected && r.status !== "added");
    if (!todo.length || saving) return;
    saving = true;
    let ok = 0;
    for (const [i, r] of todo.entries()) {
      r.status = "saving";
      draw(`新增中 ${i + 1}／${todo.length}…`);
      try {
        await api.admin.create({ id: r.draft.id, data: r.draft.data, lookup: r.draft.lookup });
        r.status = "added";
        r.selected = false;
        ok++;
      } catch (err) {
        r.status = "error";
        r.error = err.message;
      }
    }
    saving = false;
    draw();
    const failed = todo.length - ok;
    toast(failed ? `已新增 ${ok} 個，${failed} 個失敗` : `已新增 ${ok} 個景點`, { type: failed ? "error" : "success" });
    if (ok) onImported();
  }

  function draw(progress = "") {
    const pending = rows.filter((r) => r.status !== "added");
    const selected = pending.filter((r) => r.selected).length;
    const busy = searching || saving;

    const head = h("section", { class: "card card-pad" },
      h("p", { class: "small muted", style: { marginBottom: "12px" } },
        "從 Wikidata 與維基百科找出該國熱門、而且資料庫裡還沒有的景點。名稱、介紹、座標、照片都來自這些公開資料並註明出處；最佳季節、預算、美食、小提醒等沒有可靠來源的欄位會留空，新增後可在「景點管理」補上。"),
      h("div", { class: "admin-toolbar" },
        h("label", { class: "small admin-inline" }, "國家", countrySel),
        h("label", { class: "small admin-inline" }, "數量", countSel),
        h("button", { class: "btn btn-primary", type: "button", disabled: busy, onClick: () => search(false) },
          searching && !rows.length ? [icon("loader-circle", "spin"), "搜尋中…"] : [icon("sparkles"), `搜尋 ${count} 個景點`])),
    );
    countrySel.disabled = busy;
    countSel.disabled = busy;

    let body = null;
    if (searching && !rows.length) {
      body = h("section", { class: "card card-pad admin-import-wait" }, icon("loader-circle", "spin"),
        h("div", null, h("b", null, `正在搜尋${country}的景點…`), h("p", { class: "small muted" }, "需要查詢 Wikidata、維基百科與 OpenStreetMap，大約 20–40 秒；同一個國家 6 小時內再搜尋會快很多。")));
    } else if (error) {
      body = h("div", { class: "alert danger" }, icon("alert-triangle"), h("span", null, `搜尋失敗：${error.message}`));
    } else if (rows.length) {
      body = h("section", { class: "card card-pad" },
        h("div", { class: "admin-toolbar" },
          h("span", { class: "small" }, `找到 ${rows.length} 個資料庫裡還沒有的景點`, meta?.duplicates ? h("span", { class: "muted" }, `（已排除 ${meta.duplicates} 個重複）`) : null),
          meta?.partial ? h("span", { class: "tag warn" }, "部分類型查詢失敗，結果可能不完整") : null,
          h("button", { class: "btn btn-sm", type: "button", disabled: busy || !pending.length, onClick: () => { const all = pending.every((r) => r.selected); pending.forEach((r) => { r.selected = !all; }); draw(); } },
            pending.length && pending.every((r) => r.selected) ? "全不選" : "全選"),
        ),
        h("ul", { class: "admin-import-list" }, rows.map(item)),
        h("div", { class: "admin-save-bar" },
          progress ? h("span", { class: "small" }, progress) : h("span", { class: "small muted" }, `已勾選 ${selected} 個`),
          h("button", { class: "btn", type: "button", disabled: busy || meta?.exhausted, onClick: () => search(true) },
            searching ? [icon("loader-circle", "spin"), "搜尋中…"] : [icon("plus"), `再找 ${count} 個`]),
          h("button", { class: "btn btn-primary", type: "button", disabled: busy || !selected, onClick: addSelected },
            saving ? [icon("loader-circle", "spin"), "新增中…"] : [icon("download"), `新增勾選的 ${selected} 個`]),
        ),
      );
    } else if (meta) {
      body = h("section", { class: "card card-pad" }, emptyState({ iconName: "check-circle", title: "沒有新的景點", text: `${country}的熱門景點都已經在資料庫裡了。` }));
    }
    mount(el, head, body);
    refreshIcons(el);
  }

  function item(r) {
    const d = r.draft.data;
    const status = {
      added: h("span", { class: "tag ok" }, icon("check"), "已新增"),
      saving: h("span", { class: "tag" }, icon("loader-circle", "spin"), "新增中"),
      error: h("span", { class: "tag warn", title: r.error }, `失敗：${r.error}`),
    }[r.status];
    return h("li", { class: ["admin-import-item", r.status === "added" && "done"] },
      h("label", { class: "checkbox admin-import-check" },
        h("input", { type: "checkbox", checked: r.selected, disabled: r.status === "added" || saving, "aria-label": `選取 ${d.name}`, onChange: (e) => { r.selected = e.target.checked; draw(); } })),
      h("div", { class: "admin-import-thumb" }, img({ src: d.image?.url, alt: "", fallbackIcon: "image-off" })),
      h("div", { class: "admin-import-main" },
        h("div", { class: "admin-import-title" }, h("b", null, d.name), h("span", { class: "small muted" }, `${d.country}・${d.city}`), status),
        h("p", { class: "small admin-import-desc" }, d.description),
        h("div", { class: "admin-import-meta xs muted" },
          [...d.tags.map((t) => h("span", { class: "tag" }, t)), ...d.categories.map((c) => h("span", { class: "tag" }, labelOf(CATEGORIES, c)))],
          h("span", null, `代碼 ${r.draft.id}`),
          h("a", { href: r.draft.sources.wikipedia, target: "_blank", rel: "noopener" }, "維基百科"),
          h("a", { href: r.draft.sources.wikidata, target: "_blank", rel: "noopener" }, "Wikidata（座標）"),
          d.image ? h("a", { href: d.image.sourceUrl, target: "_blank", rel: "noopener" }, `照片：${d.image.credit}／${d.image.license || "授權見來源"}`) : h("span", { class: "tag warn" }, "缺照片"),
        ),
      ),
    );
  }

  draw();
  return el;
}
