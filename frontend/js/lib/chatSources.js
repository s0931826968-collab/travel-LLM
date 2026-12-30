// Keep RAG source IDs and stored names intact. Only the display label changes.
import { locale, translateMessage } from "../core/i18n.js";
import { h } from "../core/dom.js";

export function renderChatSources(sources, language = locale) {
  if (!sources?.length) return null;
  return h("div", { class: "chat-sources" },
    h("span", { class: "src db" }, translateMessage(language, "資料庫")),
    sources.map((source) => h("a", { href: `#/destination/${encodeURIComponent(source.id)}` },
      translateMessage(language, source.name))),
  );
}

// Also resolve English catalog names in the AI's inline 【destination】 links.
export function resolveChatDestination(name, destinations) {
  const exact = destinations.find((d) => d.name === name || d.city === name);
  const found = exact ?? destinations.find((d) => translateMessage("en", d.name) === name || translateMessage("en", d.city) === name);
  return found ? `#/destination/${encodeURIComponent(found.id)}` : null;
}
