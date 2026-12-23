/**
 * 管理後台：新增／編輯景點的對話框。
 * 座標與照片只能從 OpenStreetMap、Wikimedia Commons 取得，不能手動輸入：
 *  - 填好景點名稱、國家、城市後自動查詢；空的欄位直接填入，管理員設定過的只顯示預覽、不自動覆蓋
 *  - 查不到或結果不對時，展開「手動調整搜尋字串」自行查詢再套用
 */
import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { openModal } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, CONTINENTS } from "../../../shared/taxonomy.js";

const list = (s) => s.split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean);

/**
 * @param {{ item?: any, existingIds: Set<string>, existing?: { country: string, city: string }[], onSaved: (id: string) => void }} opts
 *   item 為 null 時是新增；existing 用來列出各國已有的城市供選擇
 */
export function openDestinationEditor({ item = null, existingIds, existing = [], onSaved }) {
  const isNew = !item;
  const d = item ?? { name: "", country: "", city: "", description: "", bestSeason: "", budget: "", tags: [], tips: [], foods: [], months: [], categories: [], audiences: [], days: null, location: null, image: null, lookup: {} };
  let location = d.location;
  let image = d.image;

  const field = (label, control, hint) => h("div", { class: "field" }, h("label", null, label), control, hint ? h("p", { class: "xs muted" }, hint) : null);
  const input = (name, value, attrs = {}) => h("input", { class: "input", name, value: value ?? "", ...attrs });

  const idInput = input("id", "", { placeholder: "例如 jp-kyoto", required: true, pattern: "[a-z0-9][a-z0-9-]{1,59}", autocomplete: "off" });
  const nameInput = input("name", d.name, { required: true, maxlength: 60 });
  const countrySel = h("select", { class: "select", name: "country", required: true },
    h("option", { value: "" }, "請選擇國家"),
    CONTINENTS.flatMap((c) => c.regions.map((r) => h("optgroup", { label: `${c.label}・${r.label}` }, r.countries.map((country) => h("option", { value: country, selected: country === d.country }, country))))),
  );
  // 城市：可從該國已有的城市挑選，也能輸入新的
  const cityListId = `admin-cities-${Date.now()}`;
  const cityList = h("datalist", { id: cityListId });
  const cityInput = input("city", d.city, { required: true, maxlength: 60, placeholder: "可從清單選擇或直接輸入", list: cityListId, autocomplete: "off" });
  const collator = new Intl.Collator("zh-Hant");
  function fillCities() {
    const cities = [...new Set(existing.filter((x) => x.country === countrySel.value).map((x) => x.city).filter(Boolean))].sort(collator.compare);
    mount(cityList, cities.map((c) => h("option", { value: c })));
    cityInput.placeholder = !countrySel.value ? "請先選擇國家" : cities.length ? `可從清單選擇（${cities.length} 個）或直接輸入` : "輸入城市或地區，例如 京都府";
  }
  fillCities();
  const descInput = h("textarea", { class: "textarea", name: "description", required: true, maxlength: 3000, rows: 5 }, d.description);
  const seasonInput = input("bestSeason", d.bestSeason, { maxlength: 60, placeholder: "例如 春季賞櫻、秋季賞楓" });
  const budgetSel = h("select", { class: "select", name: "budget" }, h("option", { value: "" }, "未設定"), BUDGET_LEVELS.map((b) => h("option", { value: b.id, selected: b.id === d.budget }, `${b.id}（${b.label}）`)));
  const daysMin = input("daysMin", d.days?.min ?? "", { type: "number", min: 1, max: 60, inputmode: "numeric", "aria-label": "最少天數" });
  const daysMax = input("daysMax", d.days?.max ?? "", { type: "number", min: 1, max: 60, inputmode: "numeric", "aria-label": "最多天數" });
  const tagsInput = input("tags", d.tags.join("、"), { placeholder: "用頓號或逗號分隔，例如 寺廟、賞楓" });
  const foodsInput = input("foods", d.foods.join("、"), { placeholder: "只填資料來源明確提到的美食" });
  const tipsInput = h("textarea", { class: "textarea", name: "tips", rows: 3, placeholder: "一行一則" }, d.tips.join("\n"));
  const checkGroup = (name, options, selected) =>
    h("div", { class: "admin-checks", role: "group", "aria-label": name }, options.map((o) =>
      h("label", { class: "checkbox" }, h("input", { type: "checkbox", name, value: String(o.id), checked: selected.includes(o.id) }), o.label)));
  const months = checkGroup("months", Array.from({ length: 12 }, (_, i) => ({ id: i + 1, label: `${i + 1} 月` })), d.months);
  const cats = checkGroup("categories", CATEGORIES, d.categories);
  const auds = checkGroup("audiences", AUDIENCES, d.audiences);

  // 座標與照片
  const geoInput = input("geoQuery", d.lookup?.geoQuery, { placeholder: "例如 清水寺, 京都府, 日本" });
  const wikiInput = input("wikiTitle", d.lookup?.wikiTitle, { placeholder: "中文維基條目，例如 清水寺" });
  const wikiEnInput = input("wikiTitleEn", d.lookup?.wikiTitleEn, { placeholder: "英文維基條目，例如 Kiyomizu-dera" });
  const sourceBox = h("div", { class: "admin-sources" });
  const statusBox = h("div", { class: "admin-auto-status", "aria-live": "polite" });
  const lookupBtn = h("button", { class: "btn btn-sm", type: "button", onClick: runLookup }, icon("search"), "用這些字串查詢");
  const autoBtn = h("button", { class: "btn btn-sm", type: "button", onClick: () => runAuto({ force: true }) }, icon("refresh-cw"), "重新自動查詢");
  const manualBox = h("details", { class: "admin-manual" },
    h("summary", null, "手動調整搜尋字串"),
    h("p", { class: "xs muted" }, "自動查詢找不到或結果不對時使用：改好字串後查詢，確認預覽再按「套用」。"),
    h("div", { class: "admin-grid" }, field("座標搜尋字串", geoInput), field("中文維基條目", wikiInput), field("英文維基條目（備用）", wikiEnInput)),
    lookupBtn,
  );
  /**
   * auto：目前的值是自動填入的，名稱等欄位改變時會跟著重新查詢、替換。
   * locked：管理員手動套用或移除過，自動查詢不再直接改動（只顯示預覽）。
   */
  const auto = { location: false, image: false };
  const locked = { location: false, image: false };
  const current = (k) => (k === "location" ? location : image);
  const canFill = (k) => !locked[k] && (auto[k] || !current(k));
  let lastPreview = null;
  drawSources();
  setStatus("idle");

  function drawSources(preview = null) {
    lastPreview = preview;
    const badge = (on) => (on ? h("span", { class: "tag" }, "自動填入") : null);
    const locCard = (loc, isPreview) => h("div", { class: "admin-source" },
      h("b", null, icon("map-pin"), isPreview ? " 查到的座標" : " 目前座標", !isPreview && loc ? badge(auto.location) : null),
      loc ? [h("span", { class: "small" }, `${loc.lat}, ${loc.lng}`), h("span", { class: "xs muted" }, loc.displayName ?? ""), h("a", { class: "xs", href: loc.sourceUrl, target: "_blank", rel: "noopener" }, `來源：${loc.source}`)] : h("span", { class: "xs muted" }, isPreview ? "找不到，請換個搜尋字串" : "尚無座標"),
      loc && isPreview ? h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: () => { location = loc; auto.location = false; locked.location = true; drawSources({ ...preview, location: undefined }); } }, "套用座標") : null,
      loc && !isPreview ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => { location = null; auto.location = false; locked.location = true; drawSources(lastPreview); } }, "移除") : null,
    );
    const imgCard = (im, isPreview) => h("div", { class: "admin-source" },
      h("b", null, icon("image"), isPreview ? " 查到的照片" : " 目前照片", !isPreview && im ? badge(auto.image) : null),
      im ? [h("div", { class: "admin-source-img" }, img({ src: im.url, alt: "" })), h("span", { class: "xs muted" }, `${im.credit}｜${im.license}`), h("a", { class: "xs", href: im.sourceUrl, target: "_blank", rel: "noopener" }, "來源：Wikimedia Commons")] : h("span", { class: "xs muted" }, isPreview ? "找不到，請換個條目名稱" : "尚無照片"),
      im && isPreview ? h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: () => { image = im; auto.image = false; locked.image = true; drawSources({ ...preview, image: undefined }); } }, "套用照片") : null,
      im && !isPreview ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => { image = null; auto.image = false; locked.image = true; drawSources(lastPreview); } }, "移除") : null,
    );
    mount(sourceBox,
      h("div", { class: "admin-source-row" }, locCard(location, false), imgCard(image, false)),
      preview && (preview.location !== undefined || preview.image !== undefined)
        ? h("div", { class: "admin-source-row preview" },
            preview.location !== undefined ? locCard(preview.location, true) : null,
            preview.image !== undefined ? imgCard(preview.image, true) : null)
        : null,
    );
  }

  /** @param {"idle"|"loading"|"done"|"error"} state @param {[boolean, string][]} lines */
  function setStatus(state, lines = []) {
    const body = state === "done"
      ? h("ul", { class: "admin-auto-list" }, lines.map(([ok, text]) => h("li", { class: ok ? "ok" : "warn" }, icon(ok ? "circle-check" : "triangle-alert"), h("span", null, text))))
      : h("p", { class: `admin-auto-line ${state}` },
          icon(state === "loading" ? "loader-circle" : state === "error" ? "circle-alert" : "info", state === "loading" ? "spin" : ""),
          h("span", null, state === "loading" ? "正在從 OpenStreetMap 與維基百科自動查詢…" : state === "error" ? lines[0] : "填好景點名稱、國家與城市後，會自動查詢座標和照片並填入。"));
    autoBtn.disabled = state === "loading";
    mount(statusBox, body, autoBtn);
  }

  let autoTimer = 0;
  let autoSeq = 0;
  let lastKey = "";
  const scheduleAuto = () => { clearTimeout(autoTimer); autoTimer = setTimeout(() => runAuto(), 300); };

  /**
   * 依名稱／城市／國家自動查詢。可填的欄位（空的或自動填入的）直接填入；
   * 管理員自己設定過的只顯示預覽，由管理員決定要不要套用。
   */
  async function runAuto({ force = false } = {}) {
    const name = nameInput.value.trim();
    const city = cityInput.value.trim();
    const country = countrySel.value;
    if (!name || !country) {
      if (force) toast("請先填寫景點名稱並選擇國家", { type: "info" });
      return;
    }
    const key = [name, city, country].join("|");
    if (!force && (key === lastKey || (!canFill("location") && !canFill("image")))) return;
    lastKey = key;
    const seq = ++autoSeq;
    setStatus("loading");
    try {
      const { geo, wiki } = await api.admin.autoLookup({ name, city, country });
      if (seq !== autoSeq) return;
      const preview = {};
      const lines = [];
      const place = (k, value) => {
        if (canFill(k)) {
          if (k === "location") location = value; else image = value;
          auto[k] = true;
          return false;
        }
        preview[k] = value;
        return true;
      };

      if (geo.location) {
        geoInput.value = geo.geoQuery;
        const asPreview = place("location", geo.location);
        lines.push(geo.approximate
          ? [false, `座標只找到城市「${geo.geoQuery}」的位置，不是景點本身。請確認，或展開下方「手動調整搜尋字串」`]
          : [true, `座標${asPreview ? "查到新結果，確認後按「套用座標」" : "已自動填入"}（搜尋：${geo.geoQuery}）`]);
      } else {
        if (auto.location) { location = null; auto.location = false; }
        lines.push([false, "找不到座標，請展開下方「手動調整搜尋字串」，例如改用英文名稱"]);
      }

      if (wiki.image) {
        wikiInput.value = wiki.wikiTitle;
        const asPreview = place("image", wiki.image);
        lines.push(wiki.approximate
          ? [false, `找不到景點本身的維基條目，照片暫用「${wiki.wikiTitle}」條目的代表圖，請確認是否合適`]
          : [true, `照片${asPreview ? "查到新結果，確認後按「套用照片」" : "已自動填入"}（維基條目：${wiki.wikiTitle}）`]);
      } else {
        if (auto.image) { image = null; auto.image = false; }
        lines.push([false, "找不到照片，可在下方填寫維基條目名稱（中文或英文）再查詢"]);
      }

      if (!geo.location || !wiki.image || geo.approximate || wiki.approximate) manualBox.open = true;
      drawSources(Object.keys(preview).length ? preview : null);
      setStatus("done", lines);
    } catch (err) {
      if (seq !== autoSeq) return;
      lastKey = "";
      setStatus("error", [`自動查詢失敗：${err.message}`]);
    }
  }

  nameInput.addEventListener("change", scheduleAuto);
  cityInput.addEventListener("change", scheduleAuto);
  countrySel.addEventListener("change", () => { fillCities(); scheduleAuto(); });

  async function runLookup() {
    const body = { geoQuery: geoInput.value.trim() || undefined, wikiTitle: wikiInput.value.trim() || undefined, wikiTitleEn: wikiEnInput.value.trim() || undefined };
    if (!body.geoQuery && !body.wikiTitle && !body.wikiTitleEn) return toast("請先填寫座標搜尋字串或維基條目", { type: "info" });
    lookupBtn.disabled = true;
    mount(lookupBtn, icon("loader-circle", "spin"), "查詢中…");
    try {
      const r = await api.admin.lookup(body);
      drawSources({ location: body.geoQuery ? r.location : undefined, image: body.wikiTitle || body.wikiTitleEn ? r.image : undefined });
    } catch (err) {
      toast(`查詢失敗：${err.message}`, { type: "error" });
    } finally {
      lookupBtn.disabled = false;
      mount(lookupBtn, icon("search"), "用這些字串查詢");
    }
  }

  const errorBox = h("div", { role: "alert" });
  const form = h("form", { class: "admin-form", novalidate: true, onSubmit: (e) => { e.preventDefault(); save(); } },
    h("fieldset", null, h("legend", null, "基本資料"),
      isNew ? field("代碼", idInput, "網址與資料庫使用的 id，建立後不能修改。小寫英文、數字與連字號，例如 jp-kyoto") : h("p", { class: "small muted" }, `代碼：${item.id}`),
      h("div", { class: "admin-grid" }, field("景點名稱", nameInput), field("國家", countrySel), field("城市／地區", h("div", null, cityInput, cityList))),
      field("介紹", descInput, "會顯示在景點頁，也是 AI 回答與檢索的資料來源"),
    ),
    h("fieldset", null, h("legend", null, "旅遊資訊"),
      h("div", { class: "admin-grid" }, field("最佳季節", seasonInput), field("預算等級", budgetSel), h("div", { class: "field" }, h("label", null, "建議天數"), h("div", { class: "admin-days" }, daysMin, h("span", null, "～"), daysMax, h("span", null, "天")))),
      field("適合月份", months),
      field("旅遊類型", cats),
      field("適合族群", auds),
      field("標籤", tagsInput),
      field("必吃美食", foodsInput),
      field("小提醒", tipsInput),
    ),
    h("fieldset", null, h("legend", null, "座標與照片"),
      h("p", { class: "xs muted" }, "座標來自 OpenStreetMap，照片來自 Wikimedia Commons（含作者與授權），不能手動輸入。儲存前請確認位置與照片正確。"),
      statusBox,
      sourceBox,
      manualBox,
    ),
    errorBox,
  );

  const saveBtn = h("button", { class: "btn btn-primary", type: "button", onClick: save }, icon("save"), isNew ? "建立景點" : "儲存變更");
  const { close } = openModal({
    title: isNew ? "新增景點" : `編輯：${d.name}`,
    wide: true,
    body: form,
    footer: (c) => [h("button", { class: "btn", type: "button", onClick: c }, "取消"), saveBtn],
  });

  if (!isNew && (!location || !image)) runAuto();

  function collect() {
    const checked = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => x.value);
    const min = Number(daysMin.value);
    const max = Number(daysMax.value);
    return {
      name: nameInput.value.trim(),
      country: countrySel.value,
      city: cityInput.value.trim(),
      description: descInput.value.trim(),
      bestSeason: seasonInput.value.trim(),
      budget: budgetSel.value,
      days: min && max ? { min, max } : null,
      months: checked("months").map(Number),
      categories: checked("categories"),
      audiences: checked("audiences"),
      tags: list(tagsInput.value),
      foods: list(foodsInput.value),
      tips: tipsInput.value.split("\n").map((x) => x.trim()).filter(Boolean),
      location,
      image,
    };
  }

  function showError(msg, el) {
    mount(errorBox, h("div", { class: "alert danger" }, icon("alert-circle"), h("span", null, msg)));
    el?.focus();
    errorBox.scrollIntoView({ block: "nearest" });
  }

  async function save() {
    const data = collect();
    const id = isNew ? idInput.value.trim() : item.id;
    if (isNew && !/^[a-z0-9][a-z0-9-]{1,59}$/.test(id)) return showError("代碼只能使用小寫英文、數字與連字號，例如 jp-kyoto", idInput);
    if (isNew && existingIds.has(id)) return showError(`代碼「${id}」已經有景點使用`, idInput);
    if (!data.name) return showError("請輸入景點名稱", nameInput);
    if (!data.country) return showError("請選擇國家", countrySel);
    if (!data.city) return showError("請輸入城市／地區", cityInput);
    if (!data.description) return showError("請輸入介紹", descInput);
    if ((daysMin.value || daysMax.value) && !data.days) return showError("建議天數請同時填寫最少與最多天數", daysMin);
    if (data.days && data.days.min > data.days.max) return showError("建議天數：最少天數不能大於最多天數", daysMin);
    const lookup = Object.fromEntries(Object.entries({ geoQuery: geoInput.value.trim(), wikiTitle: wikiInput.value.trim(), wikiTitleEn: wikiEnInput.value.trim(), wikidata: d.lookup?.wikidata }).filter(([, v]) => v));
    saveBtn.disabled = true;
    mount(saveBtn, icon("loader-circle", "spin"), "儲存中…");
    try {
      if (isNew) await api.admin.create({ id, data, lookup });
      else await api.admin.update(id, { data, lookup });
      toast(isNew ? `已新增「${data.name}」` : `已儲存「${data.name}」`);
      close();
      onSaved(id);
    } catch (err) {
      showError(err.message);
    } finally {
      saveBtn.disabled = false;
      mount(saveBtn, icon("save"), isNew ? "建立景點" : "儲存變更");
      refreshIcons(saveBtn);
    }
  }
}
