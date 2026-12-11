/**
 * Rash Plugin server
 * - hosts the plugin repo (manifest.json, /dist, /assets) exactly like the Vega providers repo
 * - runs every provider on the server side (your own network) and exposes a small JSON API
 * - serves the Rash Plugin web UI from /public
 * - /proxy streams video (with headers + Range + m3u8 rewriting) so every server can play in the browser
 *
 * Start:  npm install && npm start      ->  http://localhost:3001
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const axios = require("axios");
const cheerio = require("cheerio");
const { headers: commonHeaders } = require("./dist/headers.js");

const PORT = Number(process.env.PORT) || 3001;
// 127.0.0.1 = only this computer. Use HOST=0.0.0.0 to open it on your Wi-Fi (phone testing).
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = __dirname;
const DIST = path.join(ROOT, "dist");
const PUBLIC = path.join(ROOT, "public");
const ASSETS = path.join(ROOT, "assets");
const DATA_DIR = path.join(ROOT, "data");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const REPO_CDN = "https://cdn.jsdelivr.net/gh/anikhasanjihad22/Rash-Plugin@main";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
};

/* ---------------- per-provider settings (kvStore) ---------------- */
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
} catch (_) {
  settings = {};
}
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
function saveSettings() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}
function scopedKv(id) {
  return {
    get: async (k) => clone(settings[id] && settings[id][k]),
    set: async (k, v) => {
      settings[id] = settings[id] || {};
      if (v === undefined) delete settings[id][k];
      else settings[id][k] = clone(v);
      saveSettings();
    },
    delete: async (k) => {
      const had = !!(settings[id] && k in settings[id]);
      if (had) {
        delete settings[id][k];
        saveSettings();
      }
      return had;
    },
    keys: async () => Object.keys(settings[id] || {}),
    clear: async () => {
      delete settings[id];
      saveSettings();
    },
  };
}
function contextFor(id) {
  return {
    axios,
    cheerio,
    commonHeaders,
    // Browser challenge (WAF) dialogs only exist in the mobile app.
    openWebView: (url) =>
      Promise.resolve({ success: false, data: "", cookies: "", cookieMap: {}, userAgent: "", url }),
    kvStore: scopedKv(id),
  };
}

/* ---------------- provider loading ---------------- */
const moduleCache = new Map(); // file -> {mtime, mod}
function loadModule(id, name) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw httpError(400, "Bad provider id");
  const file = path.join(DIST, id, name + ".js");
  if (!fs.existsSync(file)) return null;
  const mtime = fs.statSync(file).mtimeMs;
  const hit = moduleCache.get(file);
  if (hit && hit.mtime === mtime) return hit.mod;
  delete require.cache[require.resolve(file)];
  const mod = require(file);
  moduleCache.set(file, { mtime, mod });
  return mod;
}
function readManifest() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
}
function getProvider(id) {
  const entry = readManifest().find((p) => p.value === id && !p.disabled);
  if (!entry) throw httpError(404, "Provider not found: " + id);
  return entry;
}
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/* ---------------- helpers ---------------- */
function origin(req) {
  return "http://" + (req.headers.host || `localhost:${PORT}`);
}
function sendJson(req, res, status, data) {
  // images in provider output that point at the repo CDN are served from this server instead
  const body = JSON.stringify(data).split(REPO_CDN).join(origin(req));
  res.writeHead(status, {
    "Content-Type": MIME[".json"],
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e6) reject(httpError(413, "Body too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(httpError(400, "Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}
function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": MIME[".json"] });
      return res.end(JSON.stringify({ error: "Not found" }));
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Length": st.size,
      "Access-Control-Allow-Origin": "*",
    });
    fs.createReadStream(file).pipe(res);
  });
}
function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, decodeURIComponent(rel)));
  return p.startsWith(base) ? p : null;
}

/* ---------------- provider API ---------------- */
async function callProvider(req, res, id, action, q, body) {
  const entry = getProvider(id);
  const ctx = contextFor(id);
  const signal = new AbortController().signal;

  if (action === "catalog") {
    const mod = loadModule(id, "catalog");
    if (!mod) throw httpError(404, "No catalog");
    const resolve = async (v) =>
      typeof v === "function" ? await v({ signal, providerContext: ctx }) : v || [];
    return { catalog: await resolve(mod.catalog), genres: await resolve(mod.genres) };
  }
  if (action === "posts") {
    const mod = loadModule(id, "posts");
    const page = Number(q.get("page")) || 1;
    const search = q.get("q");
    if (search) {
      if (!mod || !mod.getSearchPosts) return [];
      return mod.getSearchPosts({ searchQuery: search, page, providerValue: id, signal, providerContext: ctx });
    }
    return mod.getPosts({ filter: q.get("filter") || "", page, providerValue: id, signal, providerContext: ctx });
  }
  if (action === "meta") {
    const mod = loadModule(id, "meta");
    return mod.getMeta({ link: q.get("link"), provider: id, providerContext: ctx });
  }
  if (action === "episodes") {
    const mod = loadModule(id, "episodes");
    if (!mod || !mod.getEpisodes) return [];
    return mod.getEpisodes({ url: q.get("url"), providerContext: ctx });
  }
  if (action === "stream") {
    const mod = loadModule(id, "stream");
    const list = await mod.getStream({
      link: q.get("link"),
      type: q.get("type") || "movie",
      signal,
      providerContext: ctx,
      isDownload: false,
    });
    return Array.isArray(list) ? list : [];
  }
  if (action === "settings") {
    const mod = loadModule(id, "settings");
    if (!mod || !mod.getSettingsSchema) return { schema: [], values: {} };
    const schema = await mod.getSettingsSchema({ providerContext: ctx });
    if (body) {
      for (const f of schema) {
        if (!(f.key in body)) continue;
        let v = body[f.key];
        if (f.type === "number") v = v === "" || v === null ? undefined : Number(v);
        if (f.type === "toggle") v = !!v;
        await ctx.kvStore.set(f.key, v);
      }
    }
    const values = {};
    for (const f of schema) {
      const v = await ctx.kvStore.get(f.key);
      values[f.key] = v !== undefined ? v : f.defaultValue;
    }
    return { schema, values };
  }
  throw httpError(404, "Unknown action " + action + " for " + entry.value);
}

/* ---------------- video proxy ---------------- */
function encodeProxy(origin_, url, hdrs) {
  let u = `${origin_}/proxy?url=${encodeURIComponent(url)}`;
  if (hdrs && Object.keys(hdrs).length) {
    u += "&h=" + Buffer.from(JSON.stringify(hdrs)).toString("base64url");
  }
  return u;
}
function rewriteM3u8(text, baseUrl, origin_, hdrs) {
  const abs = (u) => {
    try {
      return new URL(u, baseUrl).toString();
    } catch (_) {
      return u;
    }
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${encodeProxy(origin_, abs(u), hdrs)}"`);
      }
      return encodeProxy(origin_, abs(t), hdrs);
    })
    .join("\n");
}
async function proxy(req, res, q) {
  const target = q.get("url");
  if (!target || !/^https?:\/\//i.test(target)) throw httpError(400, "Bad url");
  let hdrs = {};
  if (q.get("h")) {
    try {
      hdrs = JSON.parse(Buffer.from(q.get("h"), "base64url").toString("utf8"));
    } catch (_) {}
  }
  const out = { "User-Agent": commonHeaders["User-Agent"], ...hdrs };
  if (req.headers.range) out.Range = req.headers.range;

  const ac = new AbortController();
  res.on("close", () => ac.abort());
  let up;
  try {
    up = await fetch(target, { headers: out, redirect: "follow", signal: ac.signal });
  } catch (e) {
    throw httpError(502, "Upstream failed: " + e.message);
  }
  const ctype = up.headers.get("content-type") || "";
  const isM3u8 = /mpegurl/i.test(ctype) || /\.m3u8(\?|$)/i.test(up.url || target);
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "*" };

  if (isM3u8) {
    const text = await up.text();
    if (text.trimStart().startsWith("#EXTM3U")) {
      res.writeHead(up.status, {
        ...cors,
        "Content-Type": "application/vnd.apple.mpegurl",
        "Cache-Control": "no-store",
      });
      return res.end(rewriteM3u8(text, up.url || target, origin(req), hdrs));
    }
    res.writeHead(up.status, { ...cors, "Content-Type": ctype || "text/plain" });
    return res.end(text);
  }

  const h = { ...cors };
  for (const k of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]) {
    const v = up.headers.get(k);
    if (v) h[k] = v;
  }
  res.writeHead(up.status, h);
  if (!up.body) return res.end();
  Readable.fromWeb(up.body).on("error", () => res.destroy()).pipe(res);
}

/* ---------------- router ---------------- */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const q = url.searchParams;
  console.log(`${new Date().toISOString()} ${req.method} ${req.url.slice(0, 140)}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Range",
    });
    return res.end();
  }

  try {
    if (p === "/health") return sendJson(req, res, 200, { status: "healthy", name: "Rash Plugin" });

    if (p === "/manifest.json") return sendJson(req, res, 200, readManifest());

    if (p === "/api/providers") {
      return sendJson(
        req,
        res,
        200,
        readManifest().filter((x) => !x.disabled),
      );
    }

    let m = p.match(/^\/api\/p\/([^/]+)\/(catalog|posts|meta|episodes|stream|settings)$/);
    if (m) {
      const body = req.method === "POST" ? await readBody(req) : null;
      const data = await callProvider(req, res, m[1], m[2], q, body);
      return sendJson(req, res, 200, data);
    }

    if (p === "/proxy") return await proxy(req, res, q);

    if (p.startsWith("/dist/")) {
      const f = safeJoin(DIST, p.slice(6));
      return f ? serveFile(res, f) : sendJson(req, res, 400, { error: "Bad path" });
    }
    if (p.startsWith("/assets/")) {
      const f = safeJoin(ASSETS, p.slice(8));
      return f ? serveFile(res, f) : sendJson(req, res, 400, { error: "Bad path" });
    }

    // web UI
    const rel = p === "/" ? "index.html" : p.slice(1);
    const f = safeJoin(PUBLIC, rel);
    if (!f) return sendJson(req, res, 400, { error: "Bad path" });
    return serveFile(res, f);
  } catch (e) {
    const status = e.status || 500;
    if (!res.headersSent) sendJson(req, res, status, { error: e.message || String(e) });
    else res.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`
Rash Plugin is running

  Website : http://localhost:${PORT}
  Plugins : http://localhost:${PORT}/manifest.json   (use this URL as the plugin repo)
  Bind    : ${HOST}${HOST === "127.0.0.1" ? "   (set HOST=0.0.0.0 to open it on your Wi-Fi)" : ""}
`);
});
