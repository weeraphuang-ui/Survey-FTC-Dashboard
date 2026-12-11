import { session, json, saveUsers, verifyPassword, setPassword, makeCookie, publicUser, MIN_PW, DEFAULT_ADMIN } from "../../lib/auth.js";

// Change own password: { current, password }
export async function onRequestPost({ request, env }) {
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
