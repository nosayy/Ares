export const STARTER_GAME_TEMPLATES = [
  {
    id: "space-dodge",
    title: "Vesmírny vyhýbač (2D Canvas)",
    code: `<!doctype html>
<html lang="sk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #090d14; color: #eef3f9; font-family: system-ui, sans-serif; touch-action: none; }
    canvas { display: block; width: 100%; height: 100%; }
    .hud { position: fixed; top: 12px; left: 12px; right: 12px; display: flex; justify-content: space-between; pointer-events: none; font-weight: 700; font-size: 14px; }
  </style>
</head>
<body>
  <div class="hud"><span id="score">Skóre: 0</span><span id="hint">Posúvaj prstom loď</span></div>
  <canvas id="game"></canvas>
  <script>
    const canvas = document.getElementById("game");
    const ctx = canvas.getContext("2d");
    const scoreEl = document.getElementById("score");
    let w = 0, h = 0, playerX = 0, score = 0, over = false, last = performance.now();
    const rocks = [];
    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
      if (!playerX) playerX = w / 2;
    }
    window.addEventListener("resize", resize);
    resize();
    function movePointer(e) {
      const x = e.touches ? e.touches[0].clientX : e.clientX;
      playerX = Math.max(20, Math.min(w - 20, x));
      if (over) { rocks.length = 0; score = 0; over = false; }
    }
    canvas.addEventListener("pointermove", movePointer);
    canvas.addEventListener("pointerdown", movePointer);
    function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.fillStyle = "#090d14";
      ctx.fillRect(0, 0, w, h);
      if (!over) {
        if (Math.random() < dt * 3.2) {
          rocks.push({ x: 16 + Math.random() * (w - 32), y: -20, r: 10 + Math.random() * 14, v: 160 + Math.random() * 140 });
        }
        score += dt * 10;
        scoreEl.textContent = "Skóre: " + Math.floor(score);
      }
      const py = h - 54;
      ctx.fillStyle = "#a78bfa";
      ctx.beginPath();
      ctx.moveTo(playerX, py - 18);
      ctx.lineTo(playerX - 15, py + 12);
      ctx.lineTo(playerX + 15, py + 12);
      ctx.closePath();
      ctx.fill();
      for (let i = rocks.length - 1; i >= 0; i--) {
        const rock = rocks[i];
        if (!over) rock.y += rock.v * dt;
        ctx.fillStyle = "#f87171";
        ctx.beginPath();
        ctx.arc(rock.x, rock.y, rock.r, 0, Math.PI * 2);
        ctx.fill();
        if (Math.hypot(rock.x - playerX, rock.y - py) < rock.r + 12) over = true;
        if (rock.y > h + 30) rocks.splice(i, 1);
      }
      if (over) {
        ctx.fillStyle = "#eef3f9";
        ctx.textAlign = "center";
        ctx.font = "bold 20px system-ui";
        ctx.fillText("Koniec hry · Ťukni pre reštart", w / 2, h / 2);
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  </script>
</body>
</html>`
  },
  {
    id: "tap-jumper",
    title: "Skákačka (Delta-Time Fyzika)",
    code: `<!doctype html>
<html lang="sk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #0d1520; color: #eef3f9; font-family: system-ui, sans-serif; touch-action: manipulation; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <script>
    const c = document.getElementById("game"), ctx = c.getContext("2d");
    let w = c.width = window.innerWidth, h = c.height = window.innerHeight;
    window.addEventListener("resize", () => { w = c.width = innerWidth; h = c.height = innerHeight; });
    let y = 0, vy = 0, score = 0, dead = false, obs = [], last = performance.now();
    const ground = () => h - 64;
    function jump() {
      if (dead) { dead = false; obs = []; score = 0; y = 0; vy = 0; return; }
      if (y <= 1) vy = 560;
    }
    window.addEventListener("pointerdown", jump);
    window.addEventListener("keydown", (e) => { if (e.code === "Space") jump(); });
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.fillStyle = "#0d1520";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#233246";
      ctx.fillRect(0, ground(), w, 64);
      if (!dead) {
        vy -= 1450 * dt;
        y = Math.max(0, y + vy * dt);
        if (y === 0 && vy < 0) vy = 0;
        if (obs.length === 0 || w - obs[obs.length - 1].x > 210 + Math.random() * 140) {
          obs.push({ x: w + 30, w: 22, h: 28 + Math.random() * 26 });
        }
        score += dt * 8;
      }
      const px = 64, py = ground() - 32 - y;
      ctx.fillStyle = "#34d399";
      ctx.fillRect(px, py, 28, 32);
      for (let i = obs.length - 1; i >= 0; i--) {
        const o = obs[i];
        if (!dead) o.x -= 240 * dt;
        ctx.fillStyle = "#f5b95f";
        ctx.fillRect(o.x, ground() - o.h, o.w, o.h);
        if (px + 26 > o.x && px < o.x + o.w && py + 30 > ground() - o.h) dead = true;
        if (o.x + o.w < 0) obs.splice(i, 1);
      }
      ctx.fillStyle = "#eef3f9";
      ctx.font = "bold 15px system-ui";
      ctx.fillText("Skóre: " + Math.floor(score) + " · Ťukni pre skok", 14, 28);
      if (dead) {
        ctx.textAlign = "center";
        ctx.fillText("Náraz! Ťukni pre reštart", w / 2, h / 2);
        ctx.textAlign = "start";
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  </script>
</body>
</html>`
  }
];

const SANDBOX_BRIDGE_SCRIPT = `<script>
(function () {
  function send(level, msg) {
    try {
      window.parent.postMessage({ source: "ares-sandbox", level: level, message: String(msg || "").slice(0, 800) }, "*");
    } catch (_) {}
  }
  window.addEventListener("error", function (event) {
    var loc = event.lineno ? " (riadok " + event.lineno + ")" : "";
    send("error", (event.message || "Chyba skriptu") + loc);
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason && event.reason.message ? event.reason.message : String(event.reason || "Unhandled rejection");
    send("error", reason);
  });
  var origError = console.error;
  console.error = function () {
    send("error", Array.prototype.slice.call(arguments).map(String).join(" "));
    if (origError) origError.apply(console, arguments);
  };
  var origLog = console.log;
  console.log = function () {
    send("log", Array.prototype.slice.call(arguments).map(String).join(" "));
    if (origLog) origLog.apply(console, arguments);
  };
})();
<\/script>`;

export function buildSandboxSrcdoc(rawCode) {
  const code = String(rawCode || "").trim();
  const isHtmlDoc = /<!doctype|<html|<body|<canvas/i.test(code);
  if (isHtmlDoc) {
    if (/<head[^>]*>/i.test(code)) {
      return code.replace(/<head([^>]*)>/i, `<head$1>${SANDBOX_BRIDGE_SCRIPT}`);
    }
    if (/<html[^>]*>/i.test(code)) {
      return code.replace(/<html([^>]*)>/i, `<html$1><head>${SANDBOX_BRIDGE_SCRIPT}</head>`);
    }
    return `<!doctype html><html lang="sk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${SANDBOX_BRIDGE_SCRIPT}</head><body>${code}</body></html>`;
  }

  return `<!doctype html>
<html lang="sk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
  ${SANDBOX_BRIDGE_SCRIPT}
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #090d14; color: #eef3f9; font-family: system-ui, sans-serif; touch-action: none; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <canvas id="game"></canvas>
  <script>
${code}
  <\/script>
</body>
</html>`;
}

export function extractRunnableSnippet(text) {
  const source = String(text || "");
  const htmlMatch = source.match(/```html\s*\n([\s\S]*?)```/i);
  if (htmlMatch?.[1]?.trim()) return htmlMatch[1].trim();
  const jsMatch = source.match(/```(?:javascript|js)\s*\n([\s\S]*?)```/i);
  if (jsMatch?.[1]?.trim() && /canvas|requestAnimationFrame|document\.|ctx|ctx\./i.test(jsMatch[1])) {
    return jsMatch[1].trim();
  }
  return null;
}

function resolveRelativeRepoAssetPath(baseFilePath, assetRef) {
  const cleanRef = String(assetRef || "").split(/[?#]/)[0].trim();
  if (!cleanRef || cleanRef.startsWith("/") || cleanRef.includes("\0") || /^(?:[a-z]+:|\/\/)/i.test(cleanRef)) {
    return null;
  }
  const baseDir = String(baseFilePath || "").includes("/")
    ? String(baseFilePath).slice(0, String(baseFilePath).lastIndexOf("/"))
    : "";
  const combined = baseDir ? `${baseDir}/${cleanRef}` : cleanRef;
  const segments = [];
  for (const part of combined.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!segments.length) return null;
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return segments.length ? segments.join("/") : null;
}

export async function bundleGitHubHtmlGame(htmlCode, htmlPath, readRepoFileFn) {
  let bundled = String(htmlCode || "");
  if (typeof readRepoFileFn !== "function") return bundled;

  const linkMatches = [...bundled.matchAll(/<link\b[^>]*>/gi)];
  for (const match of linkMatches) {
    const tag = match[0];
    if (!/\brel\s*=\s*["']?stylesheet["']?/i.test(tag)) continue;
    const hrefMatch = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch?.[1]) continue;
    const resolvedPath = resolveRelativeRepoAssetPath(htmlPath, hrefMatch[1]);
    if (!resolvedPath) continue;
    try {
      const css = await readRepoFileFn(resolvedPath);
      if (typeof css === "string") {
        const safeCss = css.replace(/<\/style/gi, "<\\/style");
        const replacement = `<style>\n/* ${resolvedPath} */\n${safeCss}\n</style>`;
        bundled = bundled.replace(tag, () => replacement);
      }
    } catch {
      // Ignore missing stylesheet so partial/offline previews still attempt to run
    }
  }

  const scriptMatches = [...bundled.matchAll(/<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi)];
  for (const match of scriptMatches) {
    const fullTag = match[0];
    const attrs = `${match[1] || ""} ${match[3] || ""}`;
    const src = match[2];
    const resolvedPath = resolveRelativeRepoAssetPath(htmlPath, src);
    if (!resolvedPath) continue;
    try {
      const js = await readRepoFileFn(resolvedPath);
      if (typeof js === "string") {
        const safeJs = js.replace(/<\/script/gi, "<\\/script");
        const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
        const openTag = isModule ? '<script type="module">' : "<script>";
        const replacement = `${openTag}\n/* ${resolvedPath} */\n${safeJs}\n<\/script>`;
        bundled = bundled.replace(fullTag, () => replacement);
      }
    } catch {
      // Keep original tag if sibling script could not be fetched
    }
  }

  return bundled;
}

