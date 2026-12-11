import { session, json, publicUser } from "../../lib/auth.js";
export async function onRequestGet({ request, env }) {
  const s = await session(request, env);
  return s ? json(publicUser(s.user)) : json({ error: "not signed in" }, 401);
}
