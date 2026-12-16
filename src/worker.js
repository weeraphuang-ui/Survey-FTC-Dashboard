// Survey Tracker – Cloudflare Worker (ไฟล์เดียว ไม่ต้องใช้ไฟล์อื่น)
// หน้าเว็บมาจากโฟลเดอร์ ./public (assets) ส่วน /api/* ทำงานในไฟล์นี้
// ต้องมี KV binding ชื่อ USERS_KV และตัวแปร APPS_SCRIPT_URL, APPS_SCRIPT_KEY

// ===== lib/auth.js =====
// Accounts + sessions for Cloudflare Pages Functions.
// Users live in a KV namespace bound as USERS_KV (key "users").
const enc = new TextEncoder();
const COOKIE = "st_session";
const SESSION_DAYS = 7;
const DEFAULT_ADMIN = { u: "Admin", password: "123456" }; // only works while no account exists yet
const MIN_PW = 8;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (s) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
const utf8b64 = (str) => b64(enc.encode(str));
const b64utf8 = (s) => new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

function kvMissing(env) {
  return env.USERS_KV ? null : json({ error: "ยังไม่ได้ผูก KV ชื่อ USERS_KV กับโปรเจกต์ (ดู README ขั้นที่ 4) แล้ว Redeploy" }, 500);
}

async function hashPassword(password, saltB64, iterations = 100000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64(bits);
}
async function setPassword(user, password) {
  user.salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  user.hash = await hashPassword(password, user.salt);
  user.ver = (user.ver || 0) + 1; // signs out other sessions of this user
  return user;
}
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const findUser = (list, u) => list.find((x) => x.u.toLowerCase() === String(u || "").trim().toLowerCase());
const publicUser = (x) => ({ u: x.u, name: x.name || x.u, role: x.role === "admin" ? "admin" : "viewer", mustChange: !!x.mustChange });

async function getUsers(env) {
  return (await env.USERS_KV.get("users", "json")) || [];
}
async function saveUsers(env, list) {
  await env.USERS_KV.put("users", JSON.stringify(list));
}
async function verifyPassword(user, password) {
  if (!user || !password) return false;
  return same(await hashPassword(password, user.salt), user.hash);
}

async function secret(env) {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32) return env.SESSION_SECRET;
  let s = await env.USERS_KV.get("session_secret");
  if (!s) { s = b64(crypto.getRandomValues(new Uint8Array(48))); await env.USERS_KV.put("session_secret", s); }
  return s;
}
async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(await secret(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(b64(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}
async function makeCookie(env, user) {
  const payload = b64url(utf8b64(JSON.stringify({ u: user.u, v: user.ver || 0, exp: Date.now() + SESSION_DAYS * 864e5 })));
  return `${COOKIE}=${payload}.${await hmac(env, payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// Returns { user (stored record), list } or null
async function session(request, env) {
  if (!env.USERS_KV) return null;
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig || !same(sig, await hmac(env, payload))) return null;
  try {
    const s = JSON.parse(b64utf8(unb64url(payload)));
    if (!s.exp || s.exp < Date.now()) return null;
    const list = await getUsers(env);
    const user = list.find((x) => x.u === s.u);
    if (!user || (user.ver || 0) !== s.v) return null; // deleted, or password changed/reset
    return { user, list };
  } catch { return null; }
}

// ===== functions/api/data.js =====

// Sheet header -> field name. Matching ignores case and extra spaces.
const FIELDS = {
  du: ["DU Name"], site: ["Site"], lat: ["Lat"], lon: ["Long"], lot: ["Flage", "Flag", "Lot"],
  rec: ["Date recive", "Date receive"], team: ["Team"], plan: ["Plan Date"], rem: ["Remark"],
  rep: ["Report Status"], adm: ["Admin Name"], psub: ["Plan Submit Report"],
  asv: ["Actual Survey Date"], asub: ["Actual Submit Report"],
  hst: ["Huawei Status"], sdet: ["Status Detail"], supd: ["Status Update"], resub: ["Resubmit Report Date"],
  th: ["Height (m)", "Height", "Tower Height"], tt: ["Tower Type"],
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

async function data_GET(ctx) {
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

// ===== functions/api/login.js =====

async function login_POST({ request, env }) {
  const miss = kvMissing(env); if (miss) return miss;
  let body = {};
  try { body = await request.json(); } catch {}
  let list = await getUsers(env);

  // First run: no accounts yet -> Admin / 123456 creates the first admin, who must change password.
  if (!list.length && String(body.username || "").trim().toLowerCase() === DEFAULT_ADMIN.u.toLowerCase() && body.password === DEFAULT_ADMIN.password) {
    const admin = await setPassword({ u: DEFAULT_ADMIN.u, name: "Admin", role: "admin", mustChange: true, ver: 0 }, DEFAULT_ADMIN.password);
    list = [admin];
    await saveUsers(env, list);
  }

  const user = findUser(list, body.username);
  if (!(await verifyPassword(user, body.password))) {
    await new Promise((r) => setTimeout(r, 600));
    return json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, 401);
  }
  return json({ ok: true, ...publicUser(user) }, 200, { "Set-Cookie": await makeCookie(env, user) });
}

// ===== functions/api/logout.js =====

const logout_POST = () => json({ ok: true }, 200, { "Set-Cookie": clearCookie() });

// ===== functions/api/me.js =====

async function me_GET({ request, env }) {
  const s = await session(request, env);
  return s ? json(publicUser(s.user)) : json({ error: "not signed in" }, 401);
}

// ===== functions/api/password.js =====

// Change own password: { current, password }
async function password_POST({ request, env }) {
  const s = await session(request, env);
  if (!s) return json({ error: "not signed in" }, 401);
  let b = {};
  try { b = await request.json(); } catch {}
  if (!(await verifyPassword(s.user, b.current))) return json({ error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" }, 400);
  const pw = String(b.password || "");
  if (pw.length < MIN_PW) return json({ error: `รหัสผ่านใหม่ต้องยาวอย่างน้อย ${MIN_PW} ตัวอักษร` }, 400);
  if (pw === b.current || pw === DEFAULT_ADMIN.password) return json({ error: "รหัสผ่านใหม่ต้องไม่ซ้ำรหัสเดิม" }, 400);
  await setPassword(s.user, pw);
  s.user.mustChange = false;
  await saveUsers(env, s.list);
  return json({ ok: true, ...publicUser(s.user) }, 200, { "Set-Cookie": await makeCookie(env, s.user) });
}

// ===== functions/api/users.js =====

async function admin(request, env) {
  const s = await session(request, env);
  if (!s) return [null, json({ error: "not signed in" }, 401)];
  if (s.user.role !== "admin") return [null, json({ error: "เฉพาะ Admin เท่านั้น" }, 403)];
  if (s.user.mustChange) return [null, json({ error: "กรุณาเปลี่ยนรหัสผ่านก่อน" }, 403)];
  return [s, null];
}
const list = (l) => l.map(publicUser);
const validName = (u) => /^[A-Za-z0-9._@-]{3,32}$/.test(u);

async function users_GET({ request, env }) {
  const [s, err] = await admin(request, env); if (err) return err;
  return json({ users: list(s.list), me: s.user.u });
}

// { action: "add"|"update"|"reset"|"delete", ... }
async function users_POST({ request, env }) {
  const [s, err] = await admin(request, env); if (err) return err;
  let b = {};
  try { b = await request.json(); } catch {}
  const L = s.list;
  const role = b.role === "admin" ? "admin" : "viewer";
  const admins = () => L.filter((x) => x.role === "admin").length;

  if (b.action === "add") {
    const u = String(b.u || "").trim();
    if (!validName(u)) return json({ error: "ชื่อผู้ใช้ใช้ได้เฉพาะ a-z, 0-9, . _ - @ ยาว 3–32 ตัว" }, 400);
    if (findUser(L, u)) return json({ error: "มีชื่อผู้ใช้นี้แล้ว" }, 400);
    if (String(b.password || "").length < MIN_PW) return json({ error: `รหัสผ่านชั่วคราวต้องยาวอย่างน้อย ${MIN_PW} ตัว` }, 400);
    L.push(await setPassword({ u, name: String(b.name || u).trim().slice(0, 60), role, mustChange: true, ver: 0 }, b.password));
  } else {
    const t = findUser(L, b.u);
    if (!t) return json({ error: "ไม่พบผู้ใช้" }, 404);
    const self = t.u === s.user.u;
    if (b.action === "update") {
      if (t.role === "admin" && role !== "admin" && admins() <= 1) return json({ error: "ต้องมี Admin อย่างน้อย 1 คน" }, 400);
      t.name = String(b.name || t.name || t.u).trim().slice(0, 60);
      t.role = role;
    } else if (b.action === "reset") {
      if (self) return json({ error: "เปลี่ยนรหัสของตัวเองที่ส่วน บัญชีของฉัน" }, 400);
      if (String(b.password || "").length < MIN_PW) return json({ error: `รหัสผ่านชั่วคราวต้องยาวอย่างน้อย ${MIN_PW} ตัว` }, 400);
      await setPassword(t, b.password);
      t.mustChange = true;
    } else if (b.action === "delete") {
      if (self) return json({ error: "ลบบัญชีของตัวเองไม่ได้" }, 400);
      if (t.role === "admin" && admins() <= 1) return json({ error: "ต้องมี Admin อย่างน้อย 1 คน" }, 400);
      L.splice(L.indexOf(t), 1);
    } else return json({ error: "unknown action" }, 400);
  }
  await saveUsers(env, L);
  return json({ ok: true, users: list(L), me: s.user.u });
}

// ===== router =====
const ROUTES = {
  "/api/login": { POST: login_POST }, "/api/logout": { POST: logout_POST }, "/api/me": { GET: me_GET },
  "/api/password": { POST: password_POST }, "/api/users": { GET: users_GET, POST: users_POST }, "/api/data": { GET: data_GET },
};
export default {
  async fetch(request, env, c) {
    const url = new URL(request.url);
    const r = ROUTES[url.pathname.replace(/\/$/, "")];
    if (r) {
      const fn = r[request.method];
      if (!fn) return new Response("Method not allowed", { status: 405 });
      return fn({ request, env, waitUntil: c.waitUntil.bind(c) });
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
