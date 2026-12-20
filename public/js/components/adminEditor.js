/**
 * 管理後台：新增／編輯景點的對話框。
 * 座標與照片只能透過「查詢」從 OpenStreetMap、Wikimedia Commons 取得，預覽確認後才套用，不能手動輸入。
 */
import { h, icon, img, mount, refreshIcons } from "../core/dom.js";
import { api } from "../core/api.js";
import { openModal } from "../core/modal.js";
import { toast } from "../core/toast.js";
import { AUDIENCES, BUDGET_LEVELS, CATEGORIES, CONTINENTS } from "../../../shared/taxonomy.js";

const list = (s) => s.split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean);

/**
 * @param {{ item?: any, existingIds: Set<string>, onSaved: (id: string) => void }} opts
 *   item 為 null 時是新增
 */
export function openDestinationEditor({ item = null, existingIds, onSaved }) {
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
  const cityInput = input("city", d.city, { required: true, maxlength: 60, placeholder: "例如 京都府" });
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
  const geoInput = input("geoQuery", d.lookup?.geoQuery, { placeholder: "例如 Kyoto, Japan（OpenStreetMap 搜尋字串）" });
  const wikiInput = input("wikiTitle", d.lookup?.wikiTitle, { placeholder: "中文維基條目，例如 京都市" });
  const wikiEnInput = input("wikiTitleEn", d.lookup?.wikiTitleEn, { placeholder: "英文維基條目，例如 Kyoto" });
  const sourceBox = h("div", { class: "admin-sources" });
  const lookupBtn = h("button", { class: "btn btn-sm", type: "button", onClick: runLookup }, icon("search"), "查詢座標與照片");
  drawSources();

  function drawSources(preview = null) {
    const locCard = (loc, isPreview) => h("div", { class: "admin-source" },
      h("b", null, icon("map-pin"), isPreview ? " 查到的座標" : " 目前座標"),
      loc ? [h("span", { class: "small" }, `${loc.lat}, ${loc.lng}`), h("span", { class: "xs muted" }, loc.displayName ?? ""), h("a", { class: "xs", href: loc.sourceUrl, target: "_blank", rel: "noopener" }, `來源：${loc.source}`)] : h("span", { class: "xs muted" }, isPreview ? "找不到，請換個搜尋字串" : "尚無座標"),
      loc && isPreview ? h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: () => { location = loc; drawSources({ ...preview, location: undefined }); } }, "套用座標") : null,
      loc && !isPreview ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => { location = null; drawSources(preview); } }, "移除") : null,
    );
    const imgCard = (im, isPreview) => h("div", { class: "admin-source" },
      h("b", null, icon("image"), isPreview ? " 查到的照片" : " 目前照片"),
      im ? [h("div", { class: "admin-source-img" }, img({ src: im.url, alt: "" })), h("span", { class: "xs muted" }, `${im.credit}｜${im.license}`), h("a", { class: "xs", href: im.sourceUrl, target: "_blank", rel: "noopener" }, "來源：Wikimedia Commons")] : h("span", { class: "xs muted" }, isPreview ? "找不到，請換個條目名稱" : "尚無照片"),
      im && isPreview ? h("button", { class: "btn btn-sm btn-primary", type: "button", onClick: () => { image = im; drawSources({ ...preview, image: undefined }); } }, "套用照片") : null,
      im && !isPreview ? h("button", { class: "btn btn-sm btn-ghost", type: "button", onClick: () => { image = null; drawSources(preview); } }, "移除") : null,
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
      mount(lookupBtn, icon("search"), "查詢座標與照片");
    }
  }

  const errorBox = h("div", { role: "alert" });
  const form = h("form", { class: "admin-form", novalidate: true, onSubmit: (e) => { e.preventDefault(); save(); } },
    h("fieldset", null, h("legend", null, "基本資料"),
      isNew ? field("代碼", idInput, "網址與資料庫使用的 id，建立後不能修改。小寫英文、數字與連字號，例如 jp-kyoto") : h("p", { class: "small muted" }, `代碼：${item.id}`),
      h("div", { class: "admin-grid" }, field("景點名稱", nameInput), field("國家", countrySel), field("城市／地區", cityInput)),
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
      h("p", { class: "xs muted" }, "座標來自 OpenStreetMap，照片來自 Wikimedia Commons（含作者與授權）。查詢後確認無誤再套用，不能手動輸入。"),
      h("div", { class: "admin-grid" }, field("座標搜尋字串", geoInput), field("中文維基條目", wikiInput), field("英文維基條目（備用）", wikiEnInput)),
      lookupBtn,
      sourceBox,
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
    const lookup = Object.fromEntries(Object.entries({ geoQuery: geoInput.value.trim(), wikiTitle: wikiInput.value.trim(), wikiTitleEn: wikiEnInput.value.trim() }).filter(([, v]) => v));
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
