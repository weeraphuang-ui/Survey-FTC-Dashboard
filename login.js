import { checkLogin, makeCookie, json } from "../../lib/auth.js";

export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch {}
  const user = await checkLogin(env, body.username, body.password);
  if (!user) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return json({ error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, 401);
  }
  return json({ ok: true, name: user.name, role: user.role }, 200, { "Set-Cookie": await makeCookie(env, user) });
}
