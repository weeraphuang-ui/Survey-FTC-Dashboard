// Shared helpers for login sessions (Cloudflare Pages Functions)
const enc = new TextEncoder();
export const COOKIE = "st_session";
const SESSION_DAYS = 7;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (s) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));

export async function hashPassword(password, saltB64, iterations = 100000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64(bits);
}

function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function users(env) {
  try { return JSON.parse(env.USERS || "[]"); } catch { return []; }
}

export async function checkLogin(env, username, password) {
  const u = users(env).find((x) => x.u.toLowerCase() === String(username || "").trim().toLowerCase());
  if (!u || !password) return null;
  const h = await hashPassword(password, u.salt, u.iter || 100000);
  return same(h, u.hash) ? { u: u.u, name: u.name || u.u, role: u.role === "admin" ? "admin" : "viewer" } : null;
}

async function hmac(env, data) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET missing or shorter than 32 characters");
  const key = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(b64(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

export async function makeCookie(env, user) {
  const payload = b64url(btoa(unescape(encodeURIComponent(JSON.stringify({ ...user, exp: Date.now() + SESSION_DAYS * 864e5 })))));
  const token = payload + "." + (await hmac(env, payload));
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function session(request, env) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig || !same(sig, await hmac(env, payload))) return null;
  try {
    const s = JSON.parse(decodeURIComponent(escape(unb64url(payload))));
    if (!s.exp || s.exp < Date.now()) return null;
    // the user must still exist in USERS (removing a user signs them out)
    const u = users(env).find((x) => x.u === s.u);
    if (!u) return null;
    return { u: s.u, name: u.name || s.u, role: u.role === "admin" ? "admin" : "viewer" };
  } catch { return null; }
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
