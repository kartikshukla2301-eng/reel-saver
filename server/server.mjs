// Small yt-dlp backend (no npm dependencies). Run in Docker, see Dockerfile.
// GET /api/info?url=...                 -> { title, thumbnail, duration, formats:[{id,label}] }
// GET /api/download?url=...&f=<id>      -> streams the video (f=best merges video+audio via ffmpeg)
import http from "node:http";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = process.env.PORT || 8080;
const ORIGIN = process.env.ALLOWED_ORIGIN || "*"; // set to your netlify URL
const MAX_JOBS = Number(process.env.MAX_JOBS || 3);
const YTDLP = process.env.YTDLP || "yt-dlp";

const HOSTS = [
  "facebook.com", "fb.watch", "fb.com", "instagram.com", "youtube.com", "youtu.be",
  "tiktok.com", "twitter.com", "x.com", "vimeo.com", "dailymotion.com", "reddit.com", "redd.it",
];
const okHost = (h) => HOSTS.some((x) => h === x || h.endsWith("." + x));

let jobs = 0;

function cors(res) {
  res.setHeader("access-control-allow-origin", ORIGIN);
  res.setHeader("access-control-allow-headers", "content-type");
}
function send(res, status, obj) {
  cors(res);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

function cleanUrl(raw) {
  const m = String(raw || "").match(/https?:\/\/[^\s]+/);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    if (!/^https?:$/.test(u.protocol) || !okHost(u.hostname.toLowerCase())) return null;
    return u.href;
  } catch {
    return null;
  }
}

function runJson(url) {
  return new Promise((resolve, reject) => {
    const p = spawn(YTDLP, ["-J", "--no-playlist", "--no-warnings", "--", url]);
    let out = "", err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), 60000);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(err.slice(-300) || "yt-dlp failed"));
      try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
    });
  });
}

async function info(url, res) {
  let d;
  try {
    d = await runJson(url);
  } catch (e) {
    const login = /login|sign in|private|cookies|rate-limit|not available/i.test(String(e.message));
    return send(res, 404, {
      error: login
        ? "Ye video private hai ya site ne login maanga. Public video ka link try karo."
        : "Video nahi mil paya. Link check karo ya thodi der baad try karo.",
    });
  }
  // progressive formats (video+audio in one file) can be streamed directly
  const byHeight = new Map();
  for (const f of d.formats || []) {
    if (!f.format_id || f.vcodec === "none" || f.acodec === "none" || !f.height) continue;
    const prev = byHeight.get(f.height);
    if (!prev || (f.ext === "mp4" && prev.ext !== "mp4") || (f.tbr || 0) > (prev.tbr || 0) && f.ext === prev.ext)
      byHeight.set(f.height, f);
  }
  const formats = [...byHeight.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([h, f]) => ({ id: f.format_id, label: `${h}p` }));
  formats.push({ id: "best", label: "Best quality (thoda time lagega)" });
  send(res, 200, { title: d.title, thumbnail: d.thumbnail, duration: d.duration, formats });
}

function startJob(res) {
  if (jobs >= MAX_JOBS) {
    send(res, 429, { error: "Server busy hai, thodi der baad try karo" });
    return false;
  }
  jobs++;
  let done = false;
  return () => { if (!done) { done = true; jobs--; } };
}

async function download(url, f, res) {
  const release = startJob(res);
  if (!release) return;
  const name = `video-${Date.now()}.mp4`;

  if (f === "best") {
    // merge separate video+audio into a temp mp4, then stream it
    const dir = await mkdtemp(join(tmpdir(), "dl-"));
    const p = spawn(YTDLP, [
      "--no-playlist", "--no-warnings", "-f", "bv*+ba/b", "--merge-output-format", "mp4",
      "-o", join(dir, "v.%(ext)s"), "--", url,
    ]);
    res.on("close", () => p.kill("SIGKILL"));
    p.on("close", async (code) => {
      try {
        const file = (await readdir(dir)).find((x) => x.startsWith("v."));
        if (code !== 0 || !file) {
          if (!res.headersSent) send(res, 502, { error: "Download fail ho gaya" });
          return;
        }
        cors(res);
        res.writeHead(200, {
          "content-type": "video/mp4",
          "content-disposition": `attachment; filename="${name}"`,
          "cache-control": "no-store",
        });
        const s = createReadStream(join(dir, file));
        s.pipe(res);
        s.on("close", () => rm(dir, { recursive: true, force: true }));
      } finally {
        release();
      }
    });
    res.on("close", () => { rm(dir, { recursive: true, force: true }).catch(() => {}); release(); });
    return;
  }

  const p = spawn(YTDLP, ["--no-playlist", "--no-warnings", "-f", f, "-o", "-", "--", url], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let started = false;
  p.stdout.once("data", () => {
    started = true;
  });
  cors(res);
  res.writeHead(200, {
    "content-type": "video/mp4",
    "content-disposition": `attachment; filename="${name}"`,
    "cache-control": "no-store",
  });
  p.stdout.pipe(res);
  p.on("close", () => { release(); res.end(); });
  res.on("close", () => { p.kill("SIGKILL"); release(); });
}

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    if (req.method === "OPTIONS") { cors(res); res.writeHead(204); return res.end(); }
    if (u.pathname === "/") return send(res, 200, { ok: true });
    if (u.pathname !== "/api/info" && u.pathname !== "/api/download") return send(res, 404, { error: "Not found" });

    const url = cleanUrl(u.searchParams.get("url"));
    if (!url) return send(res, 400, { error: "Facebook, Instagram, YouTube jaise sites ka sahi link daalo" });

    try {
      if (u.pathname === "/api/info") return await info(url, res);
      const f = u.searchParams.get("f") || "best";
      if (!/^[\w.+-]+$/.test(f)) return send(res, 400, { error: "Bad format" });
      return await download(url, f, res);
    } catch {
      if (!res.headersSent) send(res, 500, { error: "Server error" });
    }
  })
  .listen(PORT, () => console.log("listening on", PORT));
