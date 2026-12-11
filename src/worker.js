// Cloudflare Worker entry: static files come from ./public (assets),
// requests to /api/* are handled here with the same code as functions/api/*.
import * as login from "../functions/api/login.js";
import * as logout from "../functions/api/logout.js";
import * as me from "../functions/api/me.js";
import * as password from "../functions/api/password.js";
import * as users from "../functions/api/users.js";
import * as data from "../functions/api/data.js";

const ROUTES = { "/api/login": login, "/api/logout": logout, "/api/me": me, "/api/password": password, "/api/users": users, "/api/data": data };

export default {
  async fetch(request, env, c) {
    const url = new URL(request.url);
    const mod = ROUTES[url.pathname.replace(/\/$/, "")];
    if (mod) {
      const fn = request.method === "GET" ? mod.onRequestGet : request.method === "POST" ? mod.onRequestPost : null;
      if (!fn) return new Response("Method not allowed", { status: 405 });
      return fn({ request, env, waitUntil: c.waitUntil.bind(c) });
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
