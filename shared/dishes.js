/**
 * 料理示意圖：餐廳大多沒有可用的授權照片，改用它的代表料理照片，並標示「示意圖」。
 * 值是 Wikimedia Commons 的檔名，每張都人工看過；不直接用維基百科條目的代表圖，
 * 因為常常不對（例如「雞肉飯」是秘魯料理、「甜點」是油畫）。新增時請先看過照片，不要用某家店的門面。
 * 前後端共用：後端查作者與授權，前端判斷餐廳的代表料理。
 */
export const DISHES = {
  "擔仔麵": "Tan Tsai Noodle of Tu Hsiao Yue 2015.jpg",
  "牛肉湯": "14-抵達台南時的晚餐牛肉湯配白飯 (29484619936).jpg",
  "虱目魚粥": "Milkfish Congee 虱目魚粥.jpg",
  "鍋燒意麵": "Taiwanese Nabeyaki egg noodles 20181103.jpg",
  "鱔魚意麵": "Food (27772132115).jpg",
  "棺材板": "Coffin sandwich, Dec 06.JPG",
  "碗粿": "Savory rice pudding in Tainan.jpg",
  "肉圓": "Bawan with sauce at table in a restaurant somewhere in Daxi.jpg",
  "蚵仔煎": "Billyfoodoysteromelette.jpg",
  "滷肉飯": "Lurou fan(Taiwanese cuisine).jpg",
  "火雞肉飯": "Bowl of Chiayi turkey rice 2006-10-07.jpg",
  "牛肉麵": "Taiwanese beef noodle soup, Taipei, May 2019.jpg",
  "小籠包": "Xiaolongbao Shanghai.jpg",
  "臭豆腐": "西镇臭豆腐.jpg",
  "珍珠奶茶": "Classic bubble tea.jpg",
  "豆花": "Douhua(豆花).jpg",
  "刨冰": "Baobing in Taipei 2023-09-01.jpg",
  "鹽酥雞": "TWBC Taiwanese fried chicken 20070303.jpg",
  "鵝肉": "É ròu goose6.jpg",
  "火鍋": "Hot Pot.jpg",
  "羊肉爐": "Food 羊肉爐, 小德張羊肉爐, 台北 (24252270025).jpg",
  "燒臘": "HK SYP Ming Sing 60402 16.jpg",
  "港式點心": "Chinese DimSum (9023590541).jpg",
  "拉麵": "Soy ramen.jpg",
  "壽司": "Sushi platter.jpg",
  "天婦羅": "Tempura 01.jpg",
  "鰻魚飯": "Tokyo Chikuyotei Unadon01s2100.jpg",
  "燒肉": "Yakiniku 002.jpg",
  "懷石料理": "Breakfast at Tamahan Ryokan, Kyoto.jpg",
  "烏龍麵": "Bowl of udon on green tray.jpg",
  "蕎麥麵": "Seiro soba at Takasho in Nezu, Tokyo.jpg",
  "炸豬排": "\"Amai-Yuwaku\" Special Loin Pork Cutlet1.jpg",
  "大阪燒": "Okonomiyaki 001.jpg",
  "章魚燒": "Takoyaki by yomi955.jpg",
  "壽喜燒": "Sukiyaki 01.jpg",
  "串燒": "Cooking yakitori.jpg",
  "生魚片": "SawachiDish Sashimi01.jpg",
  "牛丼": "Gyudon by jetalone in Higashi-Ginza, Tokyo.jpg",
  "海鮮丼": "Kaisendon.jpg",
  "親子丼": "Oyakodon 003.jpg",
  "和菓子": "Wagashi closeup 14.jpg",
  "湯咖哩": "Soupcurry-hareruya.jpg",
  "成吉思汗烤肉": "Zingisukannama.jpg",
  "關東煮": "Oden by Mori Chan.jpg",
  "韓國烤肉": "Korean barbeque-Galbi-02.jpg",
  "石鍋拌飯": "Korean.food-Bibimbap-02.jpg",
  "參雞湯": "Korean soup-Samgyetang-10.jpg",
  "韓式炸雞": "Korean.cuisine-Yangnyeom chicken-01.jpg",
  "冬蔭功": "Tom yum.jpg",
  "泰式炒河粉": "Phat Thai kung Chang Khien street stall.jpg",
  "越南河粉": "Bowl of Meatball pho.jpg",
  "海南雞飯": "Thai and hoi nan chicken in half.jpg",
  "肉骨茶": "Song Fa Bak Kut Teh, New Bridge Rd, Singapore (2023) 06.jpg",
  "叻沙": "Laksasingapore.jpg",
  "沙嗲": "Sate Ponorogo.jpg",
  "辣椒螃蟹": "Chilli crab-02.jpg",
  "北京烤鴨": "Peking Duck, 2014 (02).jpg",
  "麻辣火鍋": "九宫格火锅.jpg",
  "肉夾饃": "Roujiamo.jpg",
  "義大利麵": "Espaguetis carbonara.jpg",
  "披薩": "Pizza-3007395.jpg",
  "牛排": "Steak meal with fries and tater tots.JPG",
  "漢堡": "RedDot Burger.jpg",
  "西班牙燉飯": "01 Paella Valenciana original.jpg",
  "西班牙小菜": "TapasenBarcelona.JPG",
  "可頌": "Croissant-Petr Kratochvil.jpg",
  "起司火鍋": "Fondue dish.jpg",
  "維也納炸牛排": "Wiener-Schnitzel02.jpg",
  "炸魚薯條": "Fish and chips blackpool.jpg",
  "海鮮": "Mariscada.jpg",
  "甜點": "Tiramisu - Raffaele Diomede.jpg",
  "咖啡": "Latte and dark coffee.jpg",
};
export const isDish = (name) => Object.hasOwn(DISHES, name);

/** 店名與介紹中的其他寫法 */
const ALIASES = {
  担仔麵: "擔仔麵", 鹹酥雞: "鹽酥雞", 魯肉飯: "滷肉飯", 湯包: "小籠包", 剉冰: "刨冰", 飲茶: "港式點心", 茶樓: "港式點心",
  西班牙海鮮飯: "西班牙燉飯", 居酒屋: "串燒", 燒鳥: "串燒", 焼鳥: "串燒", 鰻: "鰻魚飯", うなぎ: "鰻魚飯", 焼肉: "燒肉", 寿司: "壽司", 鮨: "壽司",
  ラーメン: "拉麵", 蕎麦: "蕎麥麵", うどん: "烏龍麵", 天ぷら: "天婦羅", 天丼: "天婦羅", とんかつ: "炸豬排", 懷石: "懷石料理",
  烤鴨: "北京烤鴨", 義大利菜: "義大利麵", 咖啡廳: "咖啡", 咖啡館: "咖啡",
};
// 台灣的「燒肉飯／燒肉粽」不是日式燒肉
const NOT_DISH = /燒肉[飯粽]/g;
const WORDS = [...Object.keys(DISHES).map((d) => [d, d]), ...Object.entries(ALIASES)].sort((a, b) => b[0].length - a[0].length);
const match = (text) => {
  const t = String(text ?? "").replace(/臺/g, "台").replace(NOT_DISH, "");
  return WORDS.find(([w]) => t.includes(w))?.[1] ?? null;
};

/** 餐廳的代表料理：先看店名，再看 AI 填的 dish，最後看介紹；不是餐廳或看不出來時回傳 null */
export function dishOf(activity) {
  if (activity.kind !== "food") return null;
  return match(activity.name) ?? (isDish(activity.dish) ? activity.dish : null) ?? match(activity.description);
}
