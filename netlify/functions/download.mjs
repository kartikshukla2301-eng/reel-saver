// GET /api/download?u=<cdn video url>&name=reel.mp4
// Streams the video from Facebook/Instagram CDN so the browser saves it as a file.

const ALLOWED = ["fbcdn.net", "cdninstagram.com", "facebook.com", "fbsbx.com"];
const allowed = (host) => ALLOWED.some((h) => host === h || host.endsWith("." + h));

export default async (req) => {
  const q = new URL(req.url).searchParams;
  let target;
  try {
    target = new URL(q.get("u") || "");
  } catch {
    return new Response("Bad url", { status: 400 });
  }
  if (target.protocol !== "https:" || !allowed(target.hostname.toLowerCase()))
    return new Response("Host not allowed", { status: 400 });

  const upstream = await fetch(target.href, {
    redirect: "manual",
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    },
  });
  if (!upstream.ok || !upstream.body) return new Response("Upstream error", { status: 502 });

  const safeName = (q.get("name") || "reel.mp4").replace(/[^\w.-]/g, "_").slice(0, 60);
  const headers = {
    "content-type": upstream.headers.get("content-type") || "video/mp4",
    "content-disposition": `attachment; filename="${safeName}"`,
    "cache-control": "no-store",
  };
  const len = upstream.headers.get("content-length");
  if (len) headers["content-length"] = len;

  return new Response(upstream.body, { headers });
};

export const config = { path: "/api/download" };
