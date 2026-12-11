import { json, kvMissing, getUsers, saveUsers, findUser, verifyPassword, setPassword, makeCookie, publicUser, DEFAULT_ADMIN } from "../../lib/auth.js";

export async function onRequestPost({ request, env }) {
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
