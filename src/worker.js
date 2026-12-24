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
  hst: ["Huawei Status"], sdet: ["Status Detail"], supd: ["Status Update"], resub: ["Resubmit Report Date"], rej: ["Reject Date"], rcnt: ["Reject Count", "Reject (ครั้ง)"],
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

// ===== LINE แจ้งเตือน (Messaging API) =====
// ตั้งค่าในเมนู ตั้งค่า > แจ้งเตือน LINE (Admin) เก็บใน KV คีย์ line_cfg
// ส่งตามเวลาด้วย Cron Trigger ทุก 15 นาที (wrangler.jsonc: "triggers": { "crons": ["*/15 * * * *"] })
const LINE_API = "https://api.line.me/v2/bot";
const ST_LABEL = {
  problem: "Site Problem ติดปัญหา", planned: "รอ Survey (ตามแผน)", late: "รอ Survey (เลยแผน)",
  surveyed: "Survey แล้ว รอส่ง report", photo: "Survey แล้ว รูปไม่ครบต้องไปเก็บใหม่", reject: "ส่ง Report แล้ว (Reject)",
  pm: "ส่ง Report แล้ว (รอตรวจจาก PM)", huawei: "ส่ง Report แล้ว (รอตรวจจาก Huawei)", done: "ส่ง Report แล้ว (Completed)",
};
const LINE_TYPES = {
  plan: { name: "แผน Survey วันถัดไปของแต่ละทีม", time: "17:30", on: true },
  reject: { name: "Report ถูก Reject (แจ้งทันที)", time: null, on: true },
  late: { name: "ไซต์ที่เข้าไม่ทันตามแผน", time: "19:00", on: true },
  due: { name: "Report ครบกำหนด / เลยกำหนดส่ง", time: "08:00", on: false },
  daily: { name: "สรุปผลงานประจำวัน", time: "19:00", on: false },
};
const TH_DAY = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const bkkNow = () => new Date(Date.now() + 7 * 3600e3); // ใช้ getUTC* = เวลาไทย
const dayKey = (d) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
const dmy = (d) => `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
const dm = (d) => `${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
const pdate = (s) => { const m = String(s || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? Date.UTC(+m[3], m[2] - 1, +m[1]) : null; };
const has = (t, ...w) => { t = String(t || "").toLowerCase(); return w.some((x) => t.includes(x.toLowerCase())); };
const nrm = (t) => String(t || "").toLowerCase().replace(/[\s()（）]/g, "");
const LBL = Object.fromEntries(Object.entries(ST_LABEL).map(([k, v]) => [nrm(v), k]));

// สถานะ 9 แบบ (ตรรกะเดียวกับหน้าเว็บ)
function siteStatus(o, today) {
  const fixed = LBL[nrm(o.sdet)];
  if (fixed && !["planned", "late", "surveyed"].includes(fixed)) return fixed;
  const rep = String(o.rep || "").trim().toLowerCase(), det = o.sdet || "", note = (o.rem || "") + " " + det, plan = pdate(o.plan);
  if (has(o.hst, "completed") || rep === "pass" || (has(det, "ผ่าน") && !has(det, "ไม่ผ่าน"))) return "done";
  if (has(note, "ติดปัญหา") || has(o.hst, "problem")) return "problem";
  if (o.asub || o.resub) {
    if (!o.resub && (has(det, "reject", "ไม่ผ่าน") || rep === "fail")) return "reject";
    if (has(o.hst, "huawei") || has(det, "huawei")) return "huawei";
    return "pm";
  }
  if (o.asv) return has(note, "เก็บรูป", "รูปไม่ครบ") ? "photo" : "surveyed";
  return plan !== null && plan < today ? "late" : "planned";
}
async function lineSites(env, ctx) {
  const data = await sheet(env, ctx);
  const values = data.values || [], head = (values[0] || []).map(norm), idx = {};
  for (const [k, names] of Object.entries(FIELDS)) {
    const i = names.map(norm).map((n) => head.indexOf(n)).find((i) => i >= 0);
    if (i !== undefined) idx[k] = i;
  }
  const now = bkkNow(), today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return values.slice(1).filter((r) => r[idx.du] || r[idx.site]).map((r) => {
    const o = Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, String(r[i] ?? "").trim()]));
    o.site = o.site || String(o.du || "").slice(0, 7); o.st = siteStatus(o, today); return o;
  });
}
const groupBy = (arr, f) => arr.reduce((m, x) => { const k = f(x) || "–"; (m[k] = m[k] || []).push(x); return m; }, {});
const sortTh = (a, b) => a.localeCompare(b, "th");

// ข้อความแต่ละประเภท (คืนค่า null ถ้าไม่มีอะไรต้องแจ้ง)
function buildMsg(type, S, extra = {}) {
  const now = bkkNow(), today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const D = (t) => new Date(t), tmr = today + 864e5;
  if (type === "plan") {
    const g = S.filter((s) => !s.asv && pdate(s.plan) === tmr);
    if (!g.length) return `📋 แผน Survey พรุ่งนี้ ${TH_DAY[D(tmr).getUTCDay()]} ${dmy(D(tmr))}\nไม่มีไซต์ตามแผน`;
    const teams = groupBy(g, (s) => s.team);
    return `📋 แผน Survey พรุ่งนี้ ${TH_DAY[D(tmr).getUTCDay()]} ${dmy(D(tmr))} (${g.length} ไซต์)\n` +
      Object.keys(teams).sort().map((t) => `\n🚩 ทีม ${t} (${teams[t].length})\n` +
        teams[t].sort((a, b) => sortTh(a.adm || "", b.adm || "") || a.site.localeCompare(b.site)).map((s) => `• ${s.site} – ${s.adm || "ไม่มี Admin"}`).join("\n")).join("\n");
  }
  if (type === "reject") {
    const g = extra.sites || S.filter((s) => s.st === "reject");
    if (!g.length) return null;
    return `⚠️ Report ถูก Reject (${g.length} ไซต์)\n` + g.map((s) => `• ${s.site} – Admin ${s.adm || "–"} (${s.lot || ""})`).join("\n") + `\nกรุณาแก้ไขและส่ง Report ใหม่`;
  }
  if (type === "late") {
    const g = S.filter((s) => !s.asv && s.st !== "problem" && pdate(s.plan) !== null && pdate(s.plan) <= today);
    const p = S.filter((s) => s.st === "problem");
    if (!g.length && !p.length) return null;
    let t = `⏰ ไซต์ที่ยังไม่ได้เข้าตามแผน (ณ ${dm(D(today))} ${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")})`;
    if (g.length) { const teams = groupBy(g, (s) => s.team);
      t += ` – ${g.length} ไซต์\n` + Object.keys(teams).sort().map((k) => `\n🚩 ทีม ${k}\n` + teams[k].sort((a, b) => pdate(a.plan) - pdate(b.plan)).map((s) => `• ${s.site} – แผน ${dm(D(pdate(s.plan)))} (${s.adm || "–"})`).join("\n")).join("\n"); }
    if (p.length) t += `\n\n🐝 Site Issue (${p.length})\n` + p.map((s) => `• ${s.site} – ${s.rem || s.sdet || "ติดปัญหา"}`).join("\n");
    t += `\n\nกรุณาอัปเดตแผนใหม่หรือวันที่ Survey จริงในชีต`;
    return t;
  }
  if (type === "due") {
    const g = S.filter((s) => (s.st === "surveyed" || s.st === "photo") && pdate(s.psub) !== null && pdate(s.psub) <= tmr);
    if (!g.length) return null;
    const ad = groupBy(g, (s) => s.adm);
    return `📝 Report ครบกำหนด / เลยกำหนดส่ง (${g.length} ไซต์)\n` + Object.keys(ad).sort(sortTh).map((a) => `\n👤 ${a}\n` + ad[a].sort((x, y) => pdate(x.psub) - pdate(y.psub)).map((s) => {
      const d = pdate(s.psub); return `• ${s.site} – กำหนด ${dm(D(d))} ${d < today ? "🔴 เลยกำหนด" : d === today ? "🟠 วันนี้" : "🟡 พรุ่งนี้"}`; }).join("\n")).join("\n");
  }
  if (type === "daily") {
    const sv = S.filter((s) => pdate(s.asv) === today), nd = extra.newDone || [];
    const c = (k) => S.filter((s) => s.st === k).length;
    let t = `📊 สรุปผลงานวันที่ ${dmy(D(today))}\n`;
    const teams = groupBy(sv, (s) => s.team);
    t += sv.length ? `\n✅ Survey วันนี้ ${sv.length} ไซต์\n` + Object.keys(teams).sort().map((k) => `ทีม ${k}: ${teams[k].map((s) => s.site).join(", ")}`).join("\n") : `\nวันนี้ยังไม่มีการลง Survey`;
    if (nd.length) t += `\n\n🎉 Completed ใหม่ ${nd.length} ไซต์\n${nd.join(", ")}`;
    t += `\n\nภาพรวม ${S.length} ไซต์: Completed ${c("done")} · รอ Huawei ${c("huawei")} · รอ PM ${c("pm")} · Reject ${c("reject")} · รอส่ง Report ${c("surveyed") + c("photo")} · รอ Survey ${c("planned") + c("late")}`;
    return t;
  }
  return null;
}
async function linePush(cfg, text) {
  const r = await fetch(`${LINE_API}/message/push`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify({ to: cfg.groupId, messages: [{ type: "text", text: text.slice(0, 4900) }] }),
  });
  if (!r.ok) { const e = await r.text(); throw new Error(`LINE ${r.status}: ${e.slice(0, 200)}`); }
  return true;
}
async function lineGet(cfg, path) { const r = await fetch(LINE_API + path, { headers: { Authorization: `Bearer ${cfg.token}` } }); return r.ok ? r.json() : null; }
async function getLineCfg(env) {
  const c = (await env.USERS_KV.get("line_cfg", "json")) || {};
  c.types = Object.fromEntries(Object.entries(LINE_TYPES).map(([k, d]) => [k, { on: c.types?.[k]?.on ?? d.on, time: c.types?.[k]?.time ?? d.time }]));
  return c;
}
const mask = (t) => (t ? "••••••" + t.slice(-4) : "");
async function lineLog(env, entry) {
  const l = (await env.USERS_KV.get("line_log", "json")) || [];
  l.unshift({ at: bkkNow().toISOString().slice(0, 16).replace("T", " "), ...entry });
  await env.USERS_KV.put("line_log", JSON.stringify(l.slice(0, 15)));
}

async function line_GET({ request, env }) {
  const [, err] = await admin(request, env); if (err) return err;
  const c = await getLineCfg(env);
  const out = { token: mask(c.token), hasToken: !!c.token, groupId: c.groupId || "", types: c.types, defs: LINE_TYPES,
    seen: (await env.USERS_KV.get("line_seen", "json")) || [], log: (await env.USERS_KV.get("line_log", "json")) || [],
    webhook: new URL(request.url).origin + "/api/line/webhook" };
  if (c.token) {
    const [q, u, bot] = await Promise.all([lineGet(c, "/message/quota"), lineGet(c, "/message/quota/consumption"), lineGet(c, "/info")]);
    out.quota = q ? { type: q.type, limit: q.value ?? null, used: u?.totalUsage ?? null } : null;
    out.bot = bot ? { name: bot.displayName, id: bot.basicId } : null;
    if (c.groupId) { const m = await lineGet(c, `/group/${c.groupId}/members/count`); out.members = m?.count ?? null; }
  }
  return json(out);
}
async function line_POST({ request, env }) {
  const [, err] = await admin(request, env); if (err) return err;
  const b = await request.json().catch(() => ({}));
  const c = await getLineCfg(env);
  if (typeof b.token === "string" && b.token.trim()) c.token = b.token.trim();
  if (b.clearToken) delete c.token;
  if (typeof b.groupId === "string") c.groupId = b.groupId.trim();
  if (b.types) for (const k of Object.keys(LINE_TYPES)) if (b.types[k]) {
    c.types[k].on = !!b.types[k].on;
    if (LINE_TYPES[k].time && /^\d{2}:\d{2}$/.test(b.types[k].time || "")) c.types[k].time = b.types[k].time;
  }
  await env.USERS_KV.put("line_cfg", JSON.stringify(c));
  return json({ ok: true });
}
async function linePreview(env, ctx, type) {
  const S = await lineSites(env, ctx);
  return buildMsg(type, S) || `(ตอนนี้ไม่มีรายการสำหรับ "${LINE_TYPES[type].name}" จึงจะไม่ส่งข้อความ)`;
}
async function line_test_POST(ctx) {
  const { request, env } = ctx;
  const [, err] = await admin(request, env); if (err) return err;
  const b = await request.json().catch(() => ({}));
  const c = await getLineCfg(env);
  try {
    const text = b.type && LINE_TYPES[b.type] ? await linePreview(env, ctx, b.type) : "✅ ทดสอบแจ้งเตือนจาก Survey Tracker Team Atthapon\nการเชื่อมต่อ LINE ใช้งานได้";
    if (b.preview) return json({ text });
    if (!c.token || !c.groupId) return json({ error: "กรุณาใส่ Channel Access Token และ Group ID ก่อน" }, 400);
    await linePush(c, text); await lineLog(env, { type: b.type || "test", ok: true, manual: true });
    return json({ ok: true, text });
  } catch (e) { return json({ error: String(e.message || e) }, 502); }
}
// LINE จะส่ง event มาที่นี่เมื่อ Bot ถูกเชิญเข้ากลุ่ม / มีข้อความในกลุ่ม -> เก็บ Group ID ไว้ให้ Admin เลือก
async function line_webhook_POST({ request, env }) {
  const b = await request.json().catch(() => ({}));
  const seen = (await env.USERS_KV.get("line_seen", "json")) || [];
  for (const ev of b.events || []) {
    const id = ev.source?.groupId || ev.source?.roomId;
    if (id && /^[CR][0-9a-f]{32}$/.test(id) && !seen.some((x) => x.id === id)) seen.unshift({ id, type: ev.type, at: bkkNow().toISOString().slice(0, 16).replace("T", " ") });
  }
  await env.USERS_KV.put("line_seen", JSON.stringify(seen.slice(0, 5)));
  return json({ ok: true });
}

// เรียกทุก 15 นาทีจาก Cron Trigger
async function lineCron(env, ctx) {
  const c = await getLineCfg(env);
  if (!c.token || !c.groupId) return;
  const now = bkkNow(), today = dayKey(now), mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const sent = (await env.USERS_KV.get("line_sent", "json")) || {};
  let S; try { S = await lineSites(env, ctx); } catch (e) { await lineLog(env, { type: "cron", ok: false, error: String(e.message || e) }); return; }
  const parts = [], fired = [];
  // แจ้ง Reject ใหม่ + เก็บ Completed ใหม่ไว้สรุปรายวัน (เทียบกับรอบก่อน)
  const prev = await env.USERS_KV.get("line_snap", "json");
  const snap = Object.fromEntries(S.map((s) => [s.site, s.st]));
  let nd = (await env.USERS_KV.get("line_newdone", "json")) || { day: today, sites: [] };
  if (nd.day !== today) nd = { day: today, sites: [] };
  if (prev) {
    const newRej = S.filter((s) => s.st === "reject" && prev[s.site] && prev[s.site] !== "reject");
    if (c.types.reject.on && newRej.length) { parts.push(buildMsg("reject", S, { sites: newRej })); fired.push("reject"); }
    S.filter((s) => s.st === "done" && prev[s.site] && prev[s.site] !== "done").forEach((s) => { if (!nd.sites.includes(s.site)) nd.sites.push(s.site); });
  }
  await env.USERS_KV.put("line_snap", JSON.stringify(snap));
  await env.USERS_KV.put("line_newdone", JSON.stringify(nd));
  // ประเภทที่ส่งตามเวลา: ถึงเวลาแล้ว (ภายใน 2 ชม.) และวันนี้ยังไม่ได้ส่ง -> รวมเป็นข้อความเดียว
  for (const k of ["due", "plan", "late", "daily"]) {
    const t = c.types[k]; if (!t.on || !t.time) continue;
    const [hh, mm] = t.time.split(":").map(Number), at = hh * 60 + mm;
    if (mins >= at && mins < at + 120 && sent[k] !== today) {
      const m = buildMsg(k, S, { newDone: nd.sites }); sent[k] = today;
      if (m) { parts.push(m); fired.push(k); }
    }
  }
  await env.USERS_KV.put("line_sent", JSON.stringify(sent));
  if (!parts.length) return;
  try { await linePush(c, parts.join("\n\n━━━━━━━━━━\n\n")); await lineLog(env, { type: fired.join("+"), ok: true }); }
  catch (e) { await lineLog(env, { type: fired.join("+"), ok: false, error: String(e.message || e) }); }
}

// ===== router =====
const ROUTES = {
  "/api/login": { POST: login_POST }, "/api/logout": { POST: logout_POST }, "/api/me": { GET: me_GET },
  "/api/password": { POST: password_POST }, "/api/users": { GET: users_GET, POST: users_POST }, "/api/data": { GET: data_GET },
  "/api/line": { GET: line_GET, POST: line_POST }, "/api/line/test": { POST: line_test_POST }, "/api/line/webhook": { POST: line_webhook_POST },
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
  // Cron Trigger (ทุก 15 นาที) -> แจ้งเตือน LINE
  async scheduled(event, env, c) {
    c.waitUntil(lineCron(env, { waitUntil: c.waitUntil.bind(c) }));
  },
};
