import { session, json, saveUsers, findUser, setPassword, publicUser, MIN_PW } from "../../lib/auth.js";

async function admin(request, env) {
  const s = await session(request, env);
  if (!s) return [null, json({ error: "not signed in" }, 401)];
  if (s.user.role !== "admin") return [null, json({ error: "เฉพาะ Admin เท่านั้น" }, 403)];
  if (s.user.mustChange) return [null, json({ error: "กรุณาเปลี่ยนรหัสผ่านก่อน" }, 403)];
  return [s, null];
}
const list = (l) => l.map(publicUser);
const validName = (u) => /^[A-Za-z0-9._@-]{3,32}$/.test(u);

export async function onRequestGet({ request, env }) {
  const [s, err] = await admin(request, env); if (err) return err;
  return json({ users: list(s.list), me: s.user.u });
}

// { action: "add"|"update"|"reset"|"delete", ... }
export async function onRequestPost({ request, env }) {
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
