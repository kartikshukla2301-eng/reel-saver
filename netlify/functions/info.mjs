// POST/GET /api/info?url=<reel link>  ->  { title, thumbnail, formats: [{label, url}] }

const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const UA_BOT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uagent.php)";

const FB_HOSTS = ["facebook.com", "fb.watch", "fb.com"];
const IG_HOSTS = ["instagram.com", "instagr.am"];

const hostMatches = (host, list) => list.some((h) => host === h || host.endsWith("." + h));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Decode JSON-style escapes found inside page source (\/ , \u0025, &amp; ...)
function unescapeStr(s) {
  try {
    s = JSON.parse('"' + s + '"');
  } catch {
    s = s.replace(/\\\//g, "/").replace(/\\u0025/g, "%");
  }
  return s.replace(/&amp;/g, "&");
}

function pick(html, regexes) {
  for (const re of regexes) {
    const m = html.match(re);
    if (m && m[1]) return unescapeStr(m[1]);
  }
  return null;
}

function meta(html, prop) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`,
    "i"
  );
  const m = html.match(re);
  return m ? m[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'") : null;
}

async function getHtml(url, ua) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      "user-agent": ua,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en-US,en;q=0.9",
    },
  });
  // After redirects, make sure we did not end up on a foreign host.
  const finalHost = new URL(res.url).hostname;
  if (!hostMatches(finalHost, [...FB_HOSTS, ...IG_HOSTS])) throw new Error("Bad redirect");
  return res.text();
}

async function facebook(url) {
  const html = await getHtml(url, UA_DESKTOP);
  const hd = pick(html, [
    /"browser_native_hd_url":"([^"]+)"/,
    /"playable_url_quality_hd":"([^"]+)"/,
    /"hd_src":"([^"]+)"/,
  ]);
  const sd = pick(html, [
    /"browser_native_sd_url":"([^"]+)"/,
    /"playable_url":"([^"]+)"/,
    /"sd_src":"([^"]+)"/,
  ]);
  const formats = [];
  if (hd) formats.push({ label: "HD", url: hd });
  if (sd && sd !== hd) formats.push({ label: "SD", url: sd });

  let thumbnail = meta(html, "og:image");
  let title = meta(html, "og:title");
  if (!formats.length) {
    // Fallback: bot UA often exposes og:video for public videos
    const bot = await getHtml(url, UA_BOT).catch(() => "");
    const ogv = meta(bot, "og:video:url") || meta(bot, "og:video");
    if (ogv) formats.push({ label: "Video", url: ogv });
    thumbnail = thumbnail || meta(bot, "og:image");
    title = title || meta(bot, "og:title");
  }
  return { title, thumbnail, formats };
}

async function instagram(url) {
  const m = url.match(/instagram\.com\/(?:[^/]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
  if (!m) throw new Error("Instagram reel link nahi lag raha");
  const code = m[2];

  const tries = [
    `https://www.instagram.com/p/${code}/embed/captioned/`,
    `https://www.instagram.com/reel/${code}/`,
  ];
  for (const u of tries) {
    const html = await getHtml(u, UA_DESKTOP).catch(() => "");
    const video = pick(html, [/"video_url":"([^"]+)"/, /"contentUrl":"([^"]+)"/]) ||
      meta(html, "og:video") || meta(html, "og:video:secure_url");
    if (video) {
      return {
        title: meta(html, "og:title") || "Instagram Reel",
        thumbnail:
          pick(html, [/"display_url":"([^"]+)"/, /"thumbnail_url":"([^"]+)"/]) ||
          meta(html, "og:image"),
        formats: [{ label: "Video", url: video }],
      };
    }
  }
  return { title: null, thumbnail: null, formats: [] };
}

export default async (req) => {
  const reqUrl = new URL(req.url);
  let link = reqUrl.searchParams.get("url");
  if (!link && req.method === "POST") {
    try {
      link = (await req.json()).url;
    } catch {}
  }
  if (!link) return json({ error: "Link daalo pehle" }, 400);

  // pull first URL out of pasted text
  const found = String(link).match(/https?:\/\/[^\s]+/);
  let parsed;
  try {
    parsed = new URL(found ? found[0] : link);
  } catch {
    return json({ error: "Ye valid link nahi hai" }, 400);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    return json({ error: "Ye valid link nahi hai" }, 400);

  const host = parsed.hostname.toLowerCase();
  try {
    let result;
    if (hostMatches(host, FB_HOSTS)) result = await facebook(parsed.href);
    else if (hostMatches(host, IG_HOSTS)) result = await instagram(parsed.href);
    else return json({ error: "Sirf Facebook ya Instagram ka link chalega" }, 400);

    if (!result.formats.length)
      return json(
        {
          error:
            "Video nahi mil paya. Ho sakta hai reel private ho ya Facebook/Instagram ne block kiya ho. Public reel ka link try karo.",
        },
        404
      );
    return json(result);
  } catch (e) {
    return json({ error: "Kuch gadbad ho gayi, thodi der baad try karo" }, 502);
  }
};

export const config = { path: "/api/info" };
