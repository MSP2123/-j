import page from "./page.html";
var ALLOWED_ORIGINS = ["https://reelbox-cjf.pages.dev"];
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQUESTS = 30;
var MAX_HTML_BYTES = 2 * 1024 * 1024;
var ipRequestMap = new Map();
var ALLOWED_PROVIDERS = ["https://rzk.sh", "https://rezka.fi"];
function corsHeaders(origin) {
  const allowOrigin = ALLOWED_ORIGINS.includes("*") || ALLOWED_ORIGINS.includes(origin) ? origin || "*" : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400"
  };
}
function jsonResponse(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(origin)
    }
  });
}
function checkRateLimit(ip) {
  const now = Date.now();
  const entry = ipRequestMap.get(ip);
  if (!entry || now > entry.resetAt) {
    ipRequestMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return { allowed: false, retryAfter: Math.ceil((entry.resetAt - now) / 1e3) };
  }
  entry.count += 1;
  return { allowed: true };
}
function decodeHtmlEntities(str = "") {
  return str.replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec))).trim();
}
function getMetaContent(html, attrName, attrValue) {
  const patterns = [
    new RegExp(
      `<meta[^>]*${attrName}\\s*=\\s*["']${attrValue}["'][^>]*content\\s*=\\s*["']([^"']*)["'][^>]*>`,
      "i"
    ),
    new RegExp(
      `<meta[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attrName}\\s*=\\s*["']${attrValue}["'][^>]*>`,
      "i"
    )
  ];
  for (const regex of patterns) {
    const match = html.match(regex);
    if (match && match[1]) {
      return decodeHtmlEntities(match[1]);
    }
  }
  return null;
}
function extractJsonLd(html) {
  const results = [];
  const regex = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) {
        results.push(...parsed);
      } else if (parsed && typeof parsed === "object") {
        results.push(parsed);
      }
    } catch {
    }
  }
  return results;
}
function resolveUrl(possibleUrl, baseUrl) {
  if (!possibleUrl) return null;
  try {
    return new URL(possibleUrl, baseUrl).toString();
  } catch {
    return null;
  }
}
function extractYear(value) {
  if (!value) return null;
  const match = String(value).match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}
function generateId(title, sourceUrl) {
  const base = (sourceUrl || title || "reelbox-item").toLowerCase();
  let hash = 0;
  for (let i = 0; i < base.length; i++) {
    hash = hash * 31 + base.charCodeAt(i) | 0;
  }
  const slug = (title || "title").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
  return `${slug || "item"}-${Math.abs(hash).toString(36)}`;
}
function parseMetadata(html, pageUrl) {
  const jsonLdItems = extractJsonLd(html);
  const mediaLd = jsonLdItems.find(
    (item) => ["Movie", "TVSeries", "VideoObject", "CreativeWork"].includes(item["@type"])
  ) || jsonLdItems[0] || null;
  const ogTitle = getMetaContent(html, "property", "og:title") || getMetaContent(html, "name", "twitter:title");
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const htmlTitle = titleTagMatch ? decodeHtmlEntities(titleTagMatch[1]) : null;
  const title = mediaLd && (mediaLd.name || mediaLd.headline) || ogTitle || htmlTitle || "Untitled";
  const description = mediaLd && mediaLd.description || getMetaContent(html, "property", "og:description") || getMetaContent(html, "name", "description") || "";
  const rawPoster = mediaLd && (typeof mediaLd.image === "string" ? mediaLd.image : Array.isArray(mediaLd.image) ? mediaLd.image[0] : mediaLd.image?.url) || getMetaContent(html, "property", "og:image") || getMetaContent(html, "name", "twitter:image");
  const poster = resolveUrl(rawPoster, pageUrl);
  const backdrop = poster;
  let genres = [];
  if (mediaLd && mediaLd.genre) {
    genres = Array.isArray(mediaLd.genre) ? mediaLd.genre.map((g) => String(g).trim()).filter(Boolean) : String(mediaLd.genre).split(",").map((g) => g.trim()).filter(Boolean);
  }
  const year = extractYear(mediaLd?.datePublished) || extractYear(mediaLd?.releaseDate) || extractYear(getMetaContent(html, "property", "video:release_date")) || extractYear(title) || null;
  const ogType = getMetaContent(html, "property", "og:type") || "";
  const isSeries = mediaLd?.["@type"] === "TVSeries" || /tv|series|episode/i.test(ogType);
  const rawRating = mediaLd?.aggregateRating?.ratingValue;
  const rating = rawRating ? Number(rawRating) : null;
  let sourceHost = "Imported";
  try {
    sourceHost = new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
  }
  return {
    id: generateId(title, pageUrl),
    title: decodeHtmlEntities(String(title)),
    description: decodeHtmlEntities(String(description)),
    poster,
    backdrop,
    genres: [...new Set(genres)],
    year,
    rating: Number.isFinite(rating) ? rating : null,
    type: isSeries ? "series" : "movie",
    source: sourceHost,
    sourceUrl: pageUrl || "",
    raw: {
      hasJsonLd: Boolean(mediaLd),
      ogTitle
    }
  };
}
function parseCatalog(html, baseUrl) {
  const items = [];
  const starts = [...html.matchAll(/<div\b[^>]*class="b-content__inline_item"[^>]*>/gi)];
  for (let i = 0; i < starts.length && items.length < 36; i++) {
    const tag = starts[i][0];
    const block = html.slice(starts[i].index, starts[i + 1]?.index ?? starts[i].index + 4e3);
    const id = tag.match(/data-id="(\d+)"/)?.[1];
    const link = block.match(/b-content__inline_item-link[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:\s*<div[^>]*>([\s\S]*?)<\/div>)?/i);
    if (!id || !link) continue;
    const sourceUrl = resolveUrl(tag.match(/data-url="([^"]+)"/)?.[1] || link[1], baseUrl);
    const meta = decodeHtmlEntities((link[3] || "").replace(/<[^>]*>/g, ""));
    const parts = meta.split(",").map((x) => x.trim()).filter(Boolean);
    const poster = resolveUrl(block.match(/<img[^>]*\ssrc="([^"]+)"/i)?.[1], baseUrl);
    items.push({
      id: `rzka-${id}`,
      title: decodeHtmlEntities(link[2].replace(/<[^>]*>/g, "")),
      description: meta || "Imported from HDRezka",
      poster,
      backdrop: poster,
      genres: parts.length > 2 ? [parts[parts.length - 1]] : [],
      year: extractYear(meta),
      rating: null,
      type: /class="cat series"/.test(block) || /\/series\//.test(sourceUrl || "") ? "series" : "movie",
      source: "HDRezka",
      sourceUrl: sourceUrl || "",
      order: items.length
    });
  }
  return items;
}
// One Durable Object per play request holds the job's reply for an hour.
export class Play {
  constructor(ctx) {
    this.storage = ctx.storage;
  }
  async fetch(request) {
    const msg = await request.json();
    const row = await this.storage.get("row");
    if (msg.op === "start") {
      await this.storage.put("row", { token: msg.token, url: null, error: null });
      await this.storage.setAlarm(Date.now() + 36e5);
      return Response.json(true);
    }
    if (msg.op === "get") return Response.json(row ? { url: row.url, error: row.error, meta: row.meta } : null);
    const accepted = Boolean(row && row.token === msg.token && !row.url && !row.error);
    if (accepted) await this.storage.put("row", { ...row, url: msg.url, error: msg.error, meta: msg.meta });
    return Response.json(accepted);
  }
  async alarm() {
    await this.storage.deleteAll();
  }
}
async function play(env, id, message) {
  const stub = env.PLAYS.get(env.PLAYS.idFromName(id));
  const res = await stub.fetch("https://play/", { method: "POST", body: JSON.stringify(message) });
  return res.json();
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "*";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    // Ask the provider as the browser that is actually asking us.
    const userAgent = request.headers.get("User-Agent") || "REELBOX-Personal-Client/1.0";
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
    const limit = checkRateLimit(clientIp);
    if (!limit.allowed) {
      return jsonResponse(
        { ok: false, error: "Rate limit exceeded. Try again shortly." },
        429,
        origin
      );
    }
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse(
        {
          ok: true,
          service: "reelbox-metadata-parser",
          timestamp: (new Date()).toISOString()
        },
        200,
        origin
      );
    }
    if (request.method === "POST" && url.pathname === "/api/parse") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON request body." }, 400, origin);
      }
      const { html, pageUrl } = body || {};
      if (typeof html !== "string" || !html.trim()) {
        return jsonResponse(
          { ok: false, error: "Field 'html' is required and must be a non-empty string." },
          400,
          origin
        );
      }
      if (html.length > MAX_HTML_BYTES) {
        return jsonResponse(
          { ok: false, error: "HTML payload exceeds maximum allowed size (2 MB)." },
          413,
          origin
        );
      }
      if (pageUrl && typeof pageUrl === "string") {
        try {
          new URL(pageUrl);
        } catch {
          return jsonResponse(
            { ok: false, error: "Field 'pageUrl' must be a valid URL." },
            400,
            origin
          );
        }
      }
      const parsed = parseMetadata(html, pageUrl || "");
      return jsonResponse({ ok: true, data: parsed }, 200, origin);
    }
    if (request.method === "POST" && url.pathname === "/api/auth/login") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400, origin);
      }
      const { domain, username, password, accessKey } = body || {};
      if (!env.ACCESS_KEY || accessKey !== env.ACCESS_KEY) {
        return jsonResponse({ ok: false, error: "Wrong or missing access key." }, 403, origin);
      }
      if (!domain || !username || !password) {
        return jsonResponse(
          { ok: false, error: "Domain, username, and password are required." },
          400,
          origin
        );
      }
      let baseUrl;
      try {
        baseUrl = new URL(domain).origin;
      } catch {
        return jsonResponse({ ok: false, error: "Invalid provider domain URL." }, 400, origin);
      }
      if (!ALLOWED_PROVIDERS.includes(baseUrl)) {
        return jsonResponse({ ok: false, error: "This provider domain is not allowed." }, 400, origin);
      }
      try {
        const formData = new URLSearchParams();
        formData.set("login_name", username);
        formData.set("login_password", password);
        formData.set("login_not_save", "0");
        const upstream = await fetch(`${baseUrl}/ajax/login/`, {
          method: "POST",
          redirect: "manual",
          // never resend the password to another host
          headers: {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": `${baseUrl}/`,
            "Origin": baseUrl,
            "User-Agent": "REELBOX-Personal-Client/1.0"
          },
          body: formData.toString()
        });
        const result = await upstream.json().catch(() => null);
        const hasSession = result?.success === true;
        if (!hasSession) {
          return jsonResponse(
            {
              ok: false,
              error: Object.values(Object(result?.message)).join(" ") && typeof result.message === "object" ? Object.values(result.message).join(" ") : typeof result?.message === "string" && result.message || "Login failed. Check credentials or provider domain."
            },
            401,
            origin
          );
        }
        return jsonResponse(
          {
            ok: true,
            connected: true,
            domain: baseUrl,
            username,
            message: "Connected to HDRezka."
          },
          200,
          origin
        );
      } catch {
        return jsonResponse(
          {
            ok: false,
            error: "Could not reach provider domain. It may block Worker requests or be offline."
          },
          502,
          origin
        );
      }
    }
    if (request.method === "POST" && url.pathname === "/api/auth/logout") {
      return jsonResponse({ ok: true, connected: false }, 200, origin);
    }
    if (request.method === "POST" && url.pathname === "/api/discover") {
      const body = await request.json().catch(() => null) || {};
      const { username, password, accessKey } = body;
      const fail = (error, status) => jsonResponse({ ok: false, error }, status, origin);
      if (!env.ACCESS_KEY || accessKey !== env.ACCESS_KEY) return fail("Wrong or missing access key.", 403);
      if (!username || !password) return fail("Username and password are required.", 400);
      let baseUrl;
      try {
        baseUrl = new URL(body.domain || "https://rezka.fi").origin;
      } catch {
        return fail("Invalid domain URL.", 400);
      }
      if (!ALLOWED_PROVIDERS.includes(baseUrl)) return fail("This provider domain is not allowed.", 400);
      try {
        const login = await fetch(`${baseUrl}/ajax/login/`, {
          method: "POST",
          redirect: "manual",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": `${baseUrl}/`,
            "Origin": baseUrl,
            "User-Agent": userAgent
          },
          body: new URLSearchParams({ login_name: username, login_password: password, login_not_save: "0" }).toString()
        });
        const result = await login.json().catch(() => null);
        if (result?.success !== true) {
          const message = typeof result?.message === "object" ? Object.values(result.message || {}).join(" ") : result?.message;
          return fail(message || `Login failed (HTTP ${login.status}).`, 401);
        }
        const jar = new Map();
        for (const line of login.headers.getSetCookie()) {
          const pair = line.split(";")[0];
          const eq = pair.indexOf("=");
          const name = pair.slice(0, eq).trim();
          const value = pair.slice(eq + 1).trim();
          if (eq > 0 && value && value !== "deleted") jar.set(name, value);
        }
        const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
        const path = query ? `/search/?${new URLSearchParams({ do: "search", subaction: "search", q: query })}` : "/";
        const res = await fetch(`${baseUrl}${path}`, {
          redirect: "manual",
          // never send the session to another host
          headers: {
            "User-Agent": userAgent,
            "Accept": "text/html,application/xhtml+xml",
            "Cookie": [...jar].map(([k, v]) => `${k}=${v}`).join("; ")
          }
        });
        if (!res.ok) return fail(`Signed in, but the page returned HTTP ${res.status}.`, 502);
        const html = await res.text();
        const items = parseCatalog(html, baseUrl);
        if (!items.length && !query) {
          const title = decodeHtmlEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "none");
          return fail(`Signed in, but found no titles on the page (page title: ${title.slice(0, 80)}).`, 502);
        }
        return jsonResponse({ ok: true, items }, 200, origin);
      } catch {
        return fail("Failed to reach provider domain.", 502);
      }
    }
    // Playback: a GitHub Actions job in the drive-queue repo resolves the video
    // link (HDRezka refuses film pages to Workers) and posts it back here.
    if (request.method === "POST" && url.pathname === "/api/stream") {
      const body = await request.json().catch(() => null) || {};
      const fail = (error, status) => jsonResponse({ ok: false, error }, status, origin);
      if (!env.ACCESS_KEY || body.accessKey !== env.ACCESS_KEY) return fail("Wrong or missing access key.", 401);
      let source;
      try {
        source = new URL(body.sourceUrl);
      } catch {
        return fail("Invalid sourceUrl.", 400);
      }
      if (!ALLOWED_PROVIDERS.includes(source.origin)) return fail("This provider domain is not allowed.", 400);
      if (!env.GH_TOKEN) return fail("GH_TOKEN is not set on the Worker yet.", 500);

      const quality = ["360", "480", "720", "1080", "2160"].includes(body.quality) ? body.quality : "1080";
      const translator = /^\d{1,6}$/.test(body.voice || "") ? body.voice : "";
      const number = (v) => /^\d{1,5}$/.test(v || "") ? v : "";
      const season = number(body.season);
      const episode = number(body.episode);
      const id = crypto.randomUUID();
      const token = crypto.randomUUID();
      await play(env, id, { op: "start", token });
      const res = await fetch("https://api.github.com/repos/MSP2123/drive-queue/actions/workflows/play.yml/dispatches", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${env.GH_TOKEN}`,
          "Accept": "application/vnd.github+json",
          "User-Agent": "reelbox-worker"
        },
        body: JSON.stringify({ ref: "main", inputs: { url: source.href, id, token, quality, translator, season, episode } })
      });
      if (!res.ok) return fail(`GitHub did not start the job (HTTP ${res.status}). Check GH_TOKEN.`, 502);
      return jsonResponse({ ok: true, id }, 202, origin);
    }
    if (request.method === "POST" && url.pathname === "/api/stream/status") {
      const body = await request.json().catch(() => null) || {};
      if (!env.ACCESS_KEY || body.accessKey !== env.ACCESS_KEY) {
        return jsonResponse({ ok: false, error: "Wrong or missing access key." }, 401, origin);
      }
      const row = await play(env, String(body.id || ""), { op: "get" });
      if (!row) return jsonResponse({ ok: false, error: "Unknown request." }, 404, origin);
      if (row.error) return jsonResponse({ ok: false, error: row.error }, 502, origin);
      return jsonResponse({ ok: true, url: row.url || null, ...row.meta }, 200, origin);
    }
    if (request.method === "POST" && url.pathname === "/api/stream/result") {
      const body = await request.json().catch(() => null) || {};
      const link = typeof body.url === "string" && /^https:\/\//.test(body.url) ? body.url : null;
      const error = link ? null : String(body.error || "No link found.").slice(0, 300);
      // The per-request token is the proof that this comes from the job we started.
      const meta = {
        voices: (Array.isArray(body.voices) ? body.voices : []).slice(0, 100)
          .map((v) => ({ id: String(v?.id || "").slice(0, 6), name: String(v?.name || "").slice(0, 80) })),
        voice: String(body.voice || "").slice(0, 6),
        quality: String(body.quality || "").slice(0, 20),
        season: String(body.season || "").slice(0, 5),
        episode: String(body.episode || "").slice(0, 5),
        seasons: Object.fromEntries(Object.entries(body.seasons || {}).slice(0, 100).map(
          ([s, list]) => [s.slice(0, 5), (Array.isArray(list) ? list : []).slice(0, 2000).map((e) => String(e).slice(0, 5))]))
      };
      const done = await play(env, String(body.id || ""), { op: "finish", token: String(body.token || ""), url: link, error, meta });
      return jsonResponse({ ok: done }, done ? 200 : 403, origin);
    }
    return jsonResponse({ ok: false, error: "Not found" }, 404, origin);
  }
};
