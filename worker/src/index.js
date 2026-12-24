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
function decodeRezkaStreams(encoded) {
  if (!encoded || typeof encoded !== "string") return {};
  try {
    let str = encoded.replace(/^#h/, "");
    const trash = ["@", "#", "!", "^", "$"];
    const patterns = [];
    for (let i = 2; i <= 3; i++) {
      const combos = (len, prefix = "") => {
        if (prefix.length === len) return patterns.push(btoa(prefix));
        for (const ch of trash) combos(len, prefix + ch);
      };
      combos(i);
    }
    for (const p of patterns) {
      str = str.replaceAll(`//_//${p}`, "");
    }
    const decoded = atob(str.replaceAll("//_//", ""));
    const qualities = {};
    for (const part of decoded.split(",")) {
      const m = part.match(/^\[([^\]]+)\](.+)$/);
      if (!m) continue;
      const [, quality, urls] = m;
      // Premium-only qualities play a short promo clip on free accounts.
      if (quality.includes("pjs-prem")) continue;
      const [hlsOrFirst, mp4Fallback] = urls.split(" or ").map((u) => u.trim());
      qualities[quality] = mp4Fallback || hlsOrFirst;
    }
    return qualities;
  } catch {
    return {};
  }
}

function parsePagePlayerInfo(html) {
  const idMatch =
    html.match(/sof\.tv\.initCDN(?:Movies|Series)Events\(\s*(\d+)\s*,\s*(\d+)/i) ||
    html.match(/data-id="(\d+)"/i);

  const isSeries = /initCDNSeriesEvents/i.test(html);
  const postId = idMatch ? idMatch[1] : null;
  const translatorId = idMatch && idMatch[2] ? idMatch[2] : "1";

  return { postId, translatorId, isSeries };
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
    if (request.method === "POST" && url.pathname === "/api/stream") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body." }, 400, origin);
      }

      const { domain, username, password, accessKey, sourceUrl, season = 1, episode = 1 } = body || {};
      if (!sourceUrl) {
        return jsonResponse({ ok: false, error: "sourceUrl is required." }, 400, origin);
      }
      if (env.ACCESS_KEY && accessKey !== env.ACCESS_KEY) {
        return jsonResponse({ ok: false, error: "Invalid access key." }, 401, origin);
      }

      let baseUrl, pageUrl;
      try {
        baseUrl = new URL(domain || sourceUrl).origin;
        pageUrl = new URL(sourceUrl, baseUrl).toString();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid domain or sourceUrl." }, 400, origin);
      }
      // Credentials and session cookies only ever go to an allowed provider.
      if (!ALLOWED_PROVIDERS.includes(baseUrl) || !ALLOWED_PROVIDERS.includes(new URL(pageUrl).origin)) {
        return jsonResponse({ ok: false, error: "This provider domain is not allowed." }, 400, origin);
      }

      try {
        const jar = new Map();
        if (username && password) {
          const loginForm = new URLSearchParams({
            login_name: username,
            login_password: password,
            login_not_save: "0",
          });
          const loginRes = await fetch(`${baseUrl}/ajax/login/`, {
            method: "POST",
            redirect: "manual",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
              "X-Requested-With": "XMLHttpRequest",
              Referer: `${baseUrl}/`,
              Origin: baseUrl,
              "User-Agent": userAgent,
            },
            body: loginForm.toString(),
          });
          const loginData = await loginRes.json().catch(() => null);
          if (loginData?.success !== true) {
            return jsonResponse({ ok: false, error: "HDRezka login failed. Check your username and password." }, 502, origin);
          }
          for (const line of loginRes.headers.getSetCookie?.() || []) {
            const pair = line.split(";")[0];
            const eq = pair.indexOf("=");
            const value = pair.slice(eq + 1).trim();
            if (eq > 0 && value && value !== "deleted") jar.set(pair.slice(0, eq).trim(), value);
          }
        }

        const cookieHeader = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
        const commonHeaders = {
          "User-Agent": userAgent,
          Referer: pageUrl,
          Origin: baseUrl,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        };

        // Same headers as /api/discover, which loads signed-in pages: no Origin or Referer on a page GET.
        const pageRes = await fetch(pageUrl, {
          redirect: "manual",
          headers: {
            "User-Agent": userAgent,
            Accept: "text/html,application/xhtml+xml",
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          },
        });
        if (!pageRes.ok) {
          const text = await pageRes.text();
          console.log("stream page failed", JSON.stringify({
            url: pageUrl,
            status: pageRes.status,
            headers: ["server", "content-type", "content-length", "location", "cf-ray"].map((h) => [h, pageRes.headers.get(h)]),
            cookieNames: [...jar.keys()],
            body: text.slice(0, 1500),
          }));
          const title = decodeHtmlEntities((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "none");
          return jsonResponse(
            { ok: false, error: `Page returned HTTP ${pageRes.status} for ${new URL(pageUrl).pathname} (page title: ${title.slice(0, 80)}).` },
            502,
            origin
          );
        }
        const html = await pageRes.text();
        const { postId, translatorId, isSeries } = parsePagePlayerInfo(html);
        if (!postId) {
          const title = decodeHtmlEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "none");
          return jsonResponse(
            { ok: false, error: `Could not find player ID on page (page title: ${title.slice(0, 80)}).` },
            502,
            origin
          );
        }

        const form = new URLSearchParams({
          id: postId,
          translator_id: translatorId,
          action: isSeries ? "get_stream" : "get_movie",
        });
        if (isSeries) {
          form.set("season", String(season));
          form.set("episode", String(episode));
        }

        // A film's page usually carries its own stream list; only ask for it when it does not.
        const embedded = !isSeries && html.match(/"streams"\s*:\s*("(?:[^"\\]|\\.)+")/)?.[1];
        const cdnRes = embedded ? Response.json({ success: true, url: JSON.parse(embedded) }) : await fetch(`${baseUrl}/ajax/get_cdn_series/?t=${Date.now()}`, {
          method: "POST",
          redirect: "manual",
          headers: {
            ...commonHeaders,
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "X-Requested-With": "XMLHttpRequest",
          },
          body: form.toString(),
        });

        const cdnData = await cdnRes.json().catch(() => null);
        if (!cdnData?.success || !cdnData?.url) {
          return jsonResponse(
            { ok: false, error: cdnData?.message || "Provider did not return a stream URL." },
            502,
            origin
          );
        }

        const streams = decodeRezkaStreams(cdnData.url);
        const qualities = Object.keys(streams);
        if (!qualities.length) {
          return jsonResponse({ ok: false, error: "Failed to decode stream URLs." }, 502, origin);
        }

        return jsonResponse(
          {
            ok: true,
            type: isSeries ? "series" : "movie",
            postId,
            translatorId,
            streams,
            subtitles: cdnData.subtitle || false,
          },
          200,
          origin
        );
      } catch {
        return jsonResponse({ ok: false, error: "Failed to retrieve stream." }, 502, origin);
      }
    }
    return jsonResponse({ ok: false, error: "Not found" }, 404, origin);
  }
};
