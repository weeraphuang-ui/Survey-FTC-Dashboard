// Survey Tracker – Cloudflare Worker (single file: login, accounts, data API)
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// functions/api/login.js
var login_exports = {};
__export(login_exports, {
  onRequestPost: () => onRequestPost
});

// lib/auth.js
var enc = new TextEncoder();
var COOKIE = "st_session";
var SESSION_DAYS = 7;
var DEFAULT_ADMIN = { u: "Admin", password: "123456" };
var MIN_PW = 8;
var b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
var b64url = (s) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
var unb64url = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
var utf8b64 = (str) => b64(enc.encode(str));
var b64utf8 = (s) => new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
var json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
function kvMissing(env) {
  return env.USERS_KV ? null : json({ error: "\u0E22\u0E31\u0E07\u0E44\u0E21\u0E48\u0E44\u0E14\u0E49\u0E1C\u0E39\u0E01 KV \u0E0A\u0E37\u0E48\u0E2D USERS_KV \u0E01\u0E31\u0E1A\u0E42\u0E1B\u0E23\u0E40\u0E08\u0E01\u0E15\u0E4C (\u0E14\u0E39 README \u0E02\u0E31\u0E49\u0E19\u0E17\u0E35\u0E48 4) \u0E41\u0E25\u0E49\u0E27 Redeploy" }, 500);
}
async function hashPassword(password, saltB64, iterations = 1e5) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64(bits);
}
async function setPassword(user, password) {
  user.salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  user.hash = await hashPassword(password, user.salt);
  user.ver = (user.ver || 0) + 1;
  return user;
}
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length)
    return false;
  let d = 0;
  for (let i = 0; i < a.length; i++)
    d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
var findUser = (list2, u) => list2.find((x) => x.u.toLowerCase() === String(u || "").trim().toLowerCase());
var publicUser = (x) => ({ u: x.u, name: x.name || x.u, role: x.role === "admin" ? "admin" : "viewer", mustChange: !!x.mustChange });
async function getUsers(env) {
  return await env.USERS_KV.get("users", "json") || [];
}
async function saveUsers(env, list2) {
  await env.USERS_KV.put("users", JSON.stringify(list2));
}
async function verifyPassword(user, password) {
  if (!user || !password)
    return false;
  return same(await hashPassword(password, user.salt), user.hash);
}
async function secret(env) {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32)
    return env.SESSION_SECRET;
  let s = await env.USERS_KV.get("session_secret");
  if (!s) {
    s = b64(crypto.getRandomValues(new Uint8Array(48)));
    await env.USERS_KV.put("session_secret", s);
  }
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
var clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
async function session(request, env) {
  if (!env.USERS_KV)
    return null;
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m)
    return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig || !same(sig, await hmac(env, payload)))
    return null;
  try {
    const s = JSON.parse(b64utf8(unb64url(payload)));
    if (!s.exp || s.exp < Date.now())
      return null;
    const list2 = await getUsers(env);
    const user = list2.find((x) => x.u === s.u);
    if (!user || (user.ver || 0) !== s.v)
      return null;
    return { user, list: list2 };
  } catch {
    return null;
  }
}

// functions/api/login.js
async function onRequestPost({ request, env }) {
  const miss = kvMissing(env);
  if (miss)
    return miss;
  let body = {};
  try {
    body = await request.json();
  } catch {
  }
  let list2 = await getUsers(env);
  if (!list2.length && String(body.username || "").trim().toLowerCase() === DEFAULT_ADMIN.u.toLowerCase() && body.password === DEFAULT_ADMIN.password) {
    const admin2 = await setPassword({ u: DEFAULT_ADMIN.u, name: "Admin", role: "admin", mustChange: true, ver: 0 }, DEFAULT_ADMIN.password);
    list2 = [admin2];
    await saveUsers(env, list2);
  }
  const user = findUser(list2, body.username);
  if (!await verifyPassword(user, body.password)) {
    await new Promise((r) => setTimeout(r, 600));
    return json({ error: "\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E2B\u0E23\u0E37\u0E2D\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07" }, 401);
  }
  return json({ ok: true, ...publicUser(user) }, 200, { "Set-Cookie": await makeCookie(env, user) });
}

// functions/api/logout.js
var logout_exports = {};
__export(logout_exports, {
  onRequestPost: () => onRequestPost2
});
var onRequestPost2 = () => json({ ok: true }, 200, { "Set-Cookie": clearCookie() });

// functions/api/me.js
var me_exports = {};
__export(me_exports, {
  onRequestGet: () => onRequestGet
});
async function onRequestGet({ request, env }) {
  const s = await session(request, env);
  return s ? json(publicUser(s.user)) : json({ error: "not signed in" }, 401);
}

// functions/api/password.js
var password_exports = {};
__export(password_exports, {
  onRequestPost: () => onRequestPost3
});
async function onRequestPost3({ request, env }) {
  const s = await session(request, env);
  if (!s)
    return json({ error: "not signed in" }, 401);
  let b = {};
  try {
    b = await request.json();
  } catch {
  }
  if (!await verifyPassword(s.user, b.current))
    return json({ error: "\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E1B\u0E31\u0E08\u0E08\u0E38\u0E1A\u0E31\u0E19\u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07" }, 400);
  const pw = String(b.password || "");
  if (pw.length < MIN_PW)
    return json({ error: `\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E43\u0E2B\u0E21\u0E48\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 ${MIN_PW} \u0E15\u0E31\u0E27\u0E2D\u0E31\u0E01\u0E29\u0E23` }, 400);
  if (pw === b.current || pw === DEFAULT_ADMIN.password)
    return json({ error: "\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E43\u0E2B\u0E21\u0E48\u0E15\u0E49\u0E2D\u0E07\u0E44\u0E21\u0E48\u0E0B\u0E49\u0E33\u0E23\u0E2B\u0E31\u0E2A\u0E40\u0E14\u0E34\u0E21" }, 400);
  await setPassword(s.user, pw);
  s.user.mustChange = false;
  await saveUsers(env, s.list);
  return json({ ok: true, ...publicUser(s.user) }, 200, { "Set-Cookie": await makeCookie(env, s.user) });
}

// functions/api/users.js
var users_exports = {};
__export(users_exports, {
  onRequestGet: () => onRequestGet2,
  onRequestPost: () => onRequestPost4
});
async function admin(request, env) {
  const s = await session(request, env);
  if (!s)
    return [null, json({ error: "not signed in" }, 401)];
  if (s.user.role !== "admin")
    return [null, json({ error: "\u0E40\u0E09\u0E1E\u0E32\u0E30 Admin \u0E40\u0E17\u0E48\u0E32\u0E19\u0E31\u0E49\u0E19" }, 403)];
  if (s.user.mustChange)
    return [null, json({ error: "\u0E01\u0E23\u0E38\u0E13\u0E32\u0E40\u0E1B\u0E25\u0E35\u0E48\u0E22\u0E19\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E01\u0E48\u0E2D\u0E19" }, 403)];
  return [s, null];
}
var list = (l) => l.map(publicUser);
var validName = (u) => /^[A-Za-z0-9._@-]{3,32}$/.test(u);
async function onRequestGet2({ request, env }) {
  const [s, err] = await admin(request, env);
  if (err)
    return err;
  return json({ users: list(s.list), me: s.user.u });
}
async function onRequestPost4({ request, env }) {
  const [s, err] = await admin(request, env);
  if (err)
    return err;
  let b = {};
  try {
    b = await request.json();
  } catch {
  }
  const L = s.list;
  const role = b.role === "admin" ? "admin" : "viewer";
  const admins = () => L.filter((x) => x.role === "admin").length;
  if (b.action === "add") {
    const u = String(b.u || "").trim();
    if (!validName(u))
      return json({ error: "\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E43\u0E0A\u0E49\u0E44\u0E14\u0E49\u0E40\u0E09\u0E1E\u0E32\u0E30 a-z, 0-9, . _ - @ \u0E22\u0E32\u0E27 3\u201332 \u0E15\u0E31\u0E27" }, 400);
    if (findUser(L, u))
      return json({ error: "\u0E21\u0E35\u0E0A\u0E37\u0E48\u0E2D\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49\u0E19\u0E35\u0E49\u0E41\u0E25\u0E49\u0E27" }, 400);
    if (String(b.password || "").length < MIN_PW)
      return json({ error: `\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E0A\u0E31\u0E48\u0E27\u0E04\u0E23\u0E32\u0E27\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 ${MIN_PW} \u0E15\u0E31\u0E27` }, 400);
    L.push(await setPassword({ u, name: String(b.name || u).trim().slice(0, 60), role, mustChange: true, ver: 0 }, b.password));
  } else {
    const t = findUser(L, b.u);
    if (!t)
      return json({ error: "\u0E44\u0E21\u0E48\u0E1E\u0E1A\u0E1C\u0E39\u0E49\u0E43\u0E0A\u0E49" }, 404);
    const self = t.u === s.user.u;
    if (b.action === "update") {
      if (t.role === "admin" && role !== "admin" && admins() <= 1)
        return json({ error: "\u0E15\u0E49\u0E2D\u0E07\u0E21\u0E35 Admin \u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 1 \u0E04\u0E19" }, 400);
      t.name = String(b.name || t.name || t.u).trim().slice(0, 60);
      t.role = role;
    } else if (b.action === "reset") {
      if (self)
        return json({ error: "\u0E40\u0E1B\u0E25\u0E35\u0E48\u0E22\u0E19\u0E23\u0E2B\u0E31\u0E2A\u0E02\u0E2D\u0E07\u0E15\u0E31\u0E27\u0E40\u0E2D\u0E07\u0E17\u0E35\u0E48\u0E2A\u0E48\u0E27\u0E19 \u0E1A\u0E31\u0E0D\u0E0A\u0E35\u0E02\u0E2D\u0E07\u0E09\u0E31\u0E19" }, 400);
      if (String(b.password || "").length < MIN_PW)
        return json({ error: `\u0E23\u0E2B\u0E31\u0E2A\u0E1C\u0E48\u0E32\u0E19\u0E0A\u0E31\u0E48\u0E27\u0E04\u0E23\u0E32\u0E27\u0E15\u0E49\u0E2D\u0E07\u0E22\u0E32\u0E27\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 ${MIN_PW} \u0E15\u0E31\u0E27` }, 400);
      await setPassword(t, b.password);
      t.mustChange = true;
    } else if (b.action === "delete") {
      if (self)
        return json({ error: "\u0E25\u0E1A\u0E1A\u0E31\u0E0D\u0E0A\u0E35\u0E02\u0E2D\u0E07\u0E15\u0E31\u0E27\u0E40\u0E2D\u0E07\u0E44\u0E21\u0E48\u0E44\u0E14\u0E49" }, 400);
      if (t.role === "admin" && admins() <= 1)
        return json({ error: "\u0E15\u0E49\u0E2D\u0E07\u0E21\u0E35 Admin \u0E2D\u0E22\u0E48\u0E32\u0E07\u0E19\u0E49\u0E2D\u0E22 1 \u0E04\u0E19" }, 400);
      L.splice(L.indexOf(t), 1);
    } else
      return json({ error: "unknown action" }, 400);
  }
  await saveUsers(env, L);
  return json({ ok: true, users: list(L), me: s.user.u });
}

// functions/api/data.js
var data_exports = {};
__export(data_exports, {
  onRequestGet: () => onRequestGet3
});
var FIELDS = {
  du: ["DU Name"],
  site: ["Site"],
  lat: ["Lat"],
  lon: ["Long"],
  lot: ["Flage", "Flag", "Lot"],
  rec: ["Date recive", "Date receive"],
  team: ["Team"],
  plan: ["Plan Date"],
  rem: ["Remark"],
  rep: ["Report Status"],
  adm: ["Admin Name"],
  psub: ["Plan Submit Report"],
  asv: ["Actual Survey Date"],
  asub: ["Actual Submit Report"],
  // payment fields: sent to admin accounts only
  price: ["Price (THB)"],
  p1: ["1st Pay 70% (THB)"],
  p1d: ["1st Pay Date"],
  p2: ["2nd Pay 30% (THB)"],
  p2d: ["2nd Pay Date"],
  paid: ["Paid Total (THB)"],
  out: ["Outstanding (THB)"]
};
var MONEY = ["price", "p1", "p1d", "p2", "p2d", "paid", "out"];
var norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
async function sheet(env, ctx) {
  if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_KEY)
    throw new Error("APPS_SCRIPT_URL / APPS_SCRIPT_KEY not set");
  const url = env.APPS_SCRIPT_URL + (env.APPS_SCRIPT_URL.includes("?") ? "&" : "?") + "key=" + encodeURIComponent(env.APPS_SCRIPT_KEY);
  const cacheKey = new Request("https://cache.internal/sheet-v1");
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit)
    return hit.json();
  const r = await fetch(url, { redirect: "follow" });
  const text = await r.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Apps Script did not return JSON (check deployment access = Anyone)");
  }
  if (data.error)
    throw new Error("Apps Script: " + data.error);
  const ttl = Math.max(15, parseInt(env.CACHE_SECONDS || "60", 10));
  ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { "Cache-Control": `max-age=${ttl}` } })));
  return data;
}
async function onRequestGet3(ctx) {
  const { request, env } = ctx;
  const ss = await session(request, env);
  if (!ss)
    return json({ error: "not signed in" }, 401);
  const s = publicUser(ss.user);
  if (s.mustChange)
    return json({ error: "must change password", mustChange: true }, 403);
  let data;
  try {
    data = await sheet(env, ctx);
  } catch (e) {
    return json({ error: String(e.message || e) }, 502);
  }
  const values = data.values || [];
  const head = (values[0] || []).map(norm);
  const idx = {};
  for (const [k, names] of Object.entries(FIELDS)) {
    if (s.role !== "admin" && MONEY.includes(k))
      continue;
    const i = names.map(norm).map((n) => head.indexOf(n)).find((i2) => i2 >= 0);
    if (i !== void 0)
      idx[k] = i;
  }
  const sites = values.slice(1).filter((r) => r[idx.du] || r[idx.site]).map((r) => Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, String(r[i] ?? "").trim()])));
  return json({ role: s.role, name: s.name, at: data.at || null, sites });
}

// src/worker.js
var ROUTES = { "/api/login": login_exports, "/api/logout": logout_exports, "/api/me": me_exports, "/api/password": password_exports, "/api/users": users_exports, "/api/data": data_exports };
var worker_default = {
  async fetch(request, env, c) {
    const url = new URL(request.url);
    const mod = ROUTES[url.pathname.replace(/\/$/, "")];
    if (mod) {
      const fn = request.method === "GET" ? mod.onRequestGet : request.method === "POST" ? mod.onRequestPost : null;
      if (!fn)
        return new Response("Method not allowed", { status: 405 });
      return fn({ request, env, waitUntil: c.waitUntil.bind(c) });
    }
    if (url.pathname.startsWith("/api/"))
      return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  }
};
export {
  worker_default as default
};
