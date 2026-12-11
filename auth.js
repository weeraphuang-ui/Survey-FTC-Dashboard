// Accounts + sessions for Cloudflare Pages Functions.
// Users live in a KV namespace bound as USERS_KV (key "users").
const enc = new TextEncoder();
export const COOKIE = "st_session";
const SESSION_DAYS = 7;
export const DEFAULT_ADMIN = { u: "Admin", password: "123456" }; // only works while no account exists yet
export const MIN_PW = 8;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (s) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
const utf8b64 = (str) => b64(enc.encode(str));
const b64utf8 = (s) => new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });

export function kvMissing(env) {
  return env.USERS_KV ? null : json({ error: "ยังไม่ได้ผูก KV ชื่อ USERS_KV กับโปรเจกต์ (ดู README ขั้นที่ 4) แล้ว Redeploy" }, 500);
}

export async function hashPassword(password, saltB64, iterations = 100000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64(bits);
}
export async function setPassword(user, password) {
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
export const findUser = (list, u) => list.find((x) => x.u.toLowerCase() === String(u || "").trim().toLowerCase());
export const publicUser = (x) => ({ u: x.u, name: x.name || x.u, role: x.role === "admin" ? "admin" : "viewer", mustChange: !!x.mustChange });

export async function getUsers(env) {
  return (await env.USERS_KV.get("users", "json")) || [];
}
export async function saveUsers(env, list) {
  await env.USERS_KV.put("users", JSON.stringify(list));
}
export async function verifyPassword(user, password) {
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
export async function makeCookie(env, user) {
  const payload = b64url(utf8b64(JSON.stringify({ u: user.u, v: user.ver || 0, exp: Date.now() + SESSION_DAYS * 864e5 })));
  return `${COOKIE}=${payload}.${await hmac(env, payload)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// Returns { user (stored record), list } or null
export async function session(request, env) {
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
