import { session, json } from "../../lib/auth.js";
export async function onRequestGet({ request, env }) {
  const s = await session(request, env);
  return s ? json(s) : json({ error: "not signed in" }, 401);
}
