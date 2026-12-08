const $ = (id) => document.getElementById(id);
const API = (window.API_BASE || "").replace(/\/$/, "");
const urlInput = $("url"), goBtn = $("go"), msg = $("msg"), result = $("result");

function show(text, isErr) {
  msg.textContent = text;
  msg.className = "msg" + (isErr ? " err" : "");
  msg.hidden = !text;
}

function firstUrl(text) {
  const m = (text || "").match(/https?:\/\/[^\s]+/);
  return m ? m[0] : "";
}

async function fetchInfo() {
  const link = firstUrl(urlInput.value) || urlInput.value.trim();
  if (!link) return show("Pehle link paste karo", true);
  result.hidden = true;
  goBtn.disabled = true;
  show("Dhoond rahe hain...");
  try {
    const res = await fetch(API + "/api/info?url=" + encodeURIComponent(link));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Server se jawab nahi aaya, thodi der baad try karo");
    $("thumb").src = data.thumbnail || "";
    $("title").textContent = data.title || "";
    const box = $("formats");
    box.innerHTML = "";
    data.formats.forEach((f, i) => {
      const a = document.createElement("a");
      a.className = "dl";
      a.textContent = "⬇️ Download " + f.label;
      // yt-dlp server returns {id,label}; Netlify fallback returns {url,label}
      a.href = f.id
        ? API + "/api/download?url=" + encodeURIComponent(link) + "&f=" + encodeURIComponent(f.id)
        : "/api/download?u=" + encodeURIComponent(f.url) + "&name=reel-" + Date.now() + "-" + (i + 1) + ".mp4";
      a.setAttribute("download", "");
      box.appendChild(a);
    });
    result.hidden = false;
    show("");
  } catch (e) {
    show(e.message, true);
  } finally {
    goBtn.disabled = false;
  }
}

goBtn.addEventListener("click", fetchInfo);
urlInput.addEventListener("keydown", (e) => e.key === "Enter" && fetchInfo());

$("paste").addEventListener("click", async () => {
  try {
    urlInput.value = await navigator.clipboard.readText();
    fetchInfo();
  } catch {
    show("Paste allow nahi hua, box me long-press karke paste karo", true);
  }
});

// Opened via the phone's Share menu (share_target) or with ?url=
const params = new URLSearchParams(location.search);
const shared = firstUrl(params.get("url") || params.get("text") || "");
if (shared) {
  urlInput.value = shared;
  history.replaceState(null, "", "/");
  fetchInfo();
}

// Install button
let deferred;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e;
  $("install").hidden = false;
});
$("install").addEventListener("click", async () => {
  if (!deferred) return;
  deferred.prompt();
  await deferred.userChoice;
  deferred = null;
  $("install").hidden = true;
});
window.addEventListener("appinstalled", () => ($("install").hidden = true));

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
