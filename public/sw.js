import { session, json, publicUser } from "../../lib/auth.js";

// Sheet header -> field name. Matching ignores case and extra spaces.
const FIELDS = {
  du: ["DU Name"], site: ["Site"], lat: ["Lat"], lon: ["Long"], lot: ["Flage", "Flag", "Lot"],
  rec: ["Date recive", "Date receive"], team: ["Team"], plan: ["Plan Date"], rem: ["Remark"],
  rep: ["Report Status"], adm: ["Admin Name"], psub: ["Plan Submit Report"],
  asv: ["Actual Survey Date"], asub: ["Actual Submit Report"],
  hst: ["Huawei Status"], sdet: ["Status Detail"], supd: ["Status Update"], resub: ["Resubmit Report Date"],
  // payment fields: sent to admin accounts only
  price: ["Price (THB)"], p1: ["1st Pay 70% (THB)"], p1d: ["1st Pay Date"], p2: ["2nd Pay 30% (THB)"],
  p2d: ["2nd Pay Date"], paid: ["Paid Total (THB)"], out: ["Outstanding (THB)"],
  wht1: ["WHT 3% 1st (THB)"], net1: ["Net 1st Pay (THB)"], wht2: ["WHT 3% 2nd (THB)"], net2: ["Net 2nd Pay (THB)"],
};
const MONEY = ["price", "p1", "p1d", "p2", "p2d", "paid", "out", "wht1", "net1", "wht2", "net2"];
const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();

async function sheet(env, ctx) {
  if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_KEY) throw new Error("APPS_SCRIPT_URL / APPS_SCRIPT_KEY not set");
  const url = env.APPS_SCRIPT_URL + (env.APPS_SCRIPT_URL.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(env.APPS_SCRIPT_KEY);
  const cacheKey = new Request("https://cache.internal/sheet-v2");
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit.json();
  const r = await fetch(url, { redirect: "follow" });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("Apps Script did not return JSON (check deployment access = Anyone)"); }
  if (data.error) throw new Error("Apps Script: " + data.error);
  const ttl = Math.max(15, parseInt(env.CACHE_SECONDS || "60", 10));
  ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { "Cache-Control": `max-age=${ttl}` } })));
  return data;
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const ss = await session(request, env);
  if (!ss) return json({ error: "not signed in" }, 401);
  const s = publicUser(ss.user);
  if (s.mustChange) return json({ error: "must change password", mustChange: true }, 403);
  let data;
  try { data = await sheet(env, ctx); } catch (e) { return json({ error: String(e.message || e) }, 502); }
  const values = data.values || [];
  const head = (values[0] || []).map(norm);
  const idx = {};
  for (const [k, names] of Object.entries(FIELDS)) {
    if (s.role !== "admin" && MONEY.includes(k)) continue;
    const i = names.map(norm).map((n) => head.indexOf(n)).find((i) => i >= 0);
    if (i !== undefined) idx[k] = i;
  }
  const sites = values.slice(1)
    .filter((r) => r[idx.du] || r[idx.site])
    .map((r) => Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, String(r[i] ?? "").trim()])));
  return json({ role: s.role, name: s.name, at: data.at || null, sites });
}
