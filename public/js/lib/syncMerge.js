/**
 * 登入後載入雲端資料期間，使用者若在這台裝置做了變更，
 * 只把「這段期間的變更」套用到雲端資料上（三方合併），不會蓋掉雲端原有的資料。
 */

/** 取出要比較的資料並深拷貝 */
export const snapshot = (s, keys) => JSON.parse(JSON.stringify({ ...Object.fromEntries(keys.map((k) => [k, s[k]])), trips: s.trips }));

/**
 * @param {any} cloud  剛從雲端載入的資料
 * @param {any} before 開始載入時的本機資料
 * @param {any} during 載入完成時的本機資料
 * @param {string[]} keys 收藏、清單等狀態欄位
 */
export function applyLocalChanges(cloud, before, during, keys) {
  const out = snapshot(cloud, keys);
  const added = during.favorites.filter((id) => !before.favorites.includes(id));
  const removed = before.favorites.filter((id) => !during.favorites.includes(id));
  out.favorites = [...new Set([...out.favorites.filter((id) => !removed.includes(id)), ...added])];
  for (const k of keys) {
    if (k !== "favorites" && JSON.stringify(before[k]) !== JSON.stringify(during[k])) out[k] = during[k];
  }
  const beforeTrips = new Map(before.trips.map((t) => [t.id, t.updatedAt]));
  const trips = new Map(out.trips.map((t) => [t.id, t]));
  for (const t of during.trips) if (beforeTrips.get(t.id) !== t.updatedAt) trips.set(t.id, t);
  for (const id of beforeTrips.keys()) if (!during.trips.some((t) => t.id === id)) trips.delete(id);
  out.trips = [...trips.values()];
  return out;
}
