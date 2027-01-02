import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";
import sharp from "sharp";
import { chromium } from "playwright-core";

const OUT = "e2e/out"; fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); if (!ok) failed++; };
const near = (a, b, e) => Math.abs(a - b) <= e;

// --- pictures whose every pixel says where it is (red = x, green = y), with a grid to look at
async function coded(W, H) {
  const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; raw[i] = (x / W) * 255; raw[i + 1] = (y / H) * 255; raw[i + 2] = 128; }
  return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 97, chromaSubsampling: "4:4:4" }).toBuffer();
}
const pics = { land: await coded(6000, 4000), port: await coded(3000, 4500), small: await coded(1000, 800) };
// stored on its side with an EXIF note; the DB holds the unrotated size
pics.exif = await sharp(await sharp(pics.land).rotate(-90).toBuffer()).withMetadata({ orientation: 6 }).jpeg({ quality: 97 }).toBuffer();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const work = (n, title, url, width, height, museum = "met") => ({
  id: uuid(n), museum, external_id: String(n), title, artist: "Test Artist", year: "1889", original_url: url, thumbnail_url: null, width, height,
  license: "CC0", credit_line: null, source_url: "https://example.com", wallpapers: [],
});
const L = "http://127.0.0.1:4000/img/";
const works = [
  work(1, "Landscape", L + "land", 6000, 4000), work(2, "Portrait", L + "port", 3000, 4500), work(3, "Small", L + "small", 1000, 800),
  work(4, "Unknown size", L + "land", null, null), work(5, "Turned", L + "exif", 4000, 6000),
];
const ua = { headers: { "User-Agent": "museum-on-screen/0.1" } };
const real = [];
try {
  const o = await (await fetch("https://collectionapi.metmuseum.org/public/collection/v1/objects/436535", ua)).json();
  real.push(["met", o.title, o.primaryImage]);
} catch (e) { console.log("met api", e.message); }
try {
  const { data } = await (await fetch("https://openaccess-api.clevelandart.org/api/artworks/?cc0=1&has_image=1&limit=1&type=Painting&q=monet", ua)).json();
  real.push(["cleveland", data[0].title, data[0].images.print?.url ?? data[0].images.web.url]);
} catch (e) { console.log("cma api", e.message); }
for (const [museum, title, url] of real) {
  try {
    const r = await fetch(url, ua); const buf = Buffer.from(await r.arrayBuffer());
    const m = await sharp(buf).metadata();
    console.log("real", museum, title, r.status, m.width, m.height, url);
    works.push({ ...work(works.length + 1, title, url, m.width, m.height, museum), _buf: buf });
  } catch (e) { console.log("real failed", museum, url, e.message); }
}
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname.startsWith("/img/")) { res.setHeader("content-type", "image/jpeg"); return res.end(pics[u.pathname.slice(5)]); }
  const id = u.searchParams.get("id")?.replace("eq.", "");
  const rows = works.filter((w) => !id || w.id === id).map(({ _buf, ...w }) => w);
  res.setHeader("content-type", "application/json"); res.setHeader("content-range", `0-${rows.length}/${rows.length}`);
  res.end(JSON.stringify(rows));
}).listen(4000);

const srv = spawn("npx", ["next", "start", "-p", "3000"], { env: { ...process.env, SUPABASE_URL: "http://127.0.0.1:4000", SUPABASE_ANON_KEY: "x" }, stdio: "inherit", detached: true });
const BASE = "http://127.0.0.1:3000";
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + "/about")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }

const browser = await chromium.launch({ channel: "chrome" });
async function open(ctxOpts, n) {
  const ctx = await browser.newContext({ acceptDownloads: true, ...ctxOpts });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => check("no page error", false, e.message));
  page.on("console", (m) => { if (m.type() === "error") console.log("console:", m.text().slice(0, 300)); });
  // Next won't fetch pictures from a private address, so play its part for the made-up ones.
  await page.route("**/_next/image*", async (route) => {
    const q = new URL(route.request().url()).searchParams, src = q.get("url");
    if (!src.startsWith(L)) return route.continue();
    route.fulfill({ contentType: "image/jpeg", body: await sharp(pics[src.slice(L.length)]).rotate().resize(Number(q.get("w")), null, { withoutEnlargement: true }).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer() });
  });
  await page.goto(`${BASE}/artworks/${uuid(n)}`);
  return { ctx, page };
}
const cropOn = async (page) => { await page.getByRole("button", { name: "직접 자르기" }).click(); await page.locator("[role=group][tabindex='0']").waitFor(); };
const geo = (page) => page.evaluate(() => {
  const b = document.querySelector("[role=group][tabindex='0']").getBoundingClientRect(), s = document.querySelector("[role=group][tabindex='0']").parentElement.getBoundingClientRect();
  return { s: { x: s.x, y: s.y, w: s.width, h: s.height }, b: { x: b.x, y: b.y, w: b.width, h: b.height }, f: { x: (b.x - s.x) / s.width, y: (b.y - s.y) / s.height, w: b.width / s.width, h: b.height / s.height } };
});
const readout = (page) => page.getByText(/^고른 부분 .*px/).first().innerText();
async function mouse(page, from, to, steps = 8) { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps }); await page.mouse.up(); }
async function save(page, name, button = /다운로드/) {
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.getByRole("link", { name: button }).click()]);
  const p = `${OUT}/${name}_${d.suggestedFilename()}`; await d.saveAs(p); return p;
}
const pixel = async (input, x, y) => { const { data, info } = await sharp(input).raw().toBuffer({ resolveWithObject: true }); const i = (Math.round(y * (info.height - 1)) * info.width + Math.round(x * (info.width - 1))) * info.channels; return [data[i] / 255, data[i + 1] / 255]; };
/** Saved file against (1) the box on screen and (2) the colours actually painted on screen inside the box. */
async function same(page, name, file, size) {
  const g = await geo(page), m = await sharp(file).metadata();
  if (size) check(`${name}: size`, m.width === size[0] && m.height === size[1], `${m.width}x${m.height}`);
  const buf = fs.readFileSync(file), shot = await page.screenshot(), dpr = (await sharp(shot).metadata()).width / page.viewportSize().width;
  const raw = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
  let worst = 0, worstPaint = 0;
  for (const [u, v] of [[0.01, 0.01], [0.99, 0.01], [0.01, 0.99], [0.99, 0.99], [0.5, 0.5], [0.2, 0.8]]) {
    const [r, gr] = await pixel(buf, u, v);
    worst = Math.max(worst, Math.abs(r - (g.f.x + u * g.f.w)), Math.abs(gr - (g.f.y + v * g.f.h)));
    if (u > 0.1 && u < 0.9) {
      const X = Math.round((g.b.x + u * g.b.w) * dpr), Y = Math.round((g.b.y + v * g.b.h) * dpr);
      if (Y < raw.info.height && Y >= 0) { const i = (Y * raw.info.width + X) * raw.info.channels; worstPaint = Math.max(worstPaint, Math.abs(raw.data[i] / 255 - r), Math.abs(raw.data[i + 1] / 255 - gr)); }
    }
  }
  check(`${name}: saved area = box`, worst < 0.012, `worst ${(worst * 100).toFixed(2)}%`);
  check(`${name}: saved colours = painted colours`, worstPaint < 0.03, `worst ${(worstPaint * 100).toFixed(2)}%`);
}

try {
  // ---------- desktop, mouse
  {
    const { ctx, page } = await open({ viewport: { width: 1440, height: 900 } }, 1);
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/d0-before.png` });
    const fill = await save(page, "fill"); let m = await sharp(fill).metadata();
    check("Fill as before", m.width === 2560 && m.height === 1440);
    { const [r, g] = await pixel(fs.readFileSync(fill), 0, 0); check("Fill is the centre", near(r, 0, 0.01) && near(g, (1 - 6000 / (16 / 9) / 4000) / 2, 0.01), `${r} ${g}`); }
    await cropOn(page); await page.waitForTimeout(600);
    let g = await geo(page); check("first box is Fill's area", near(g.f.w, 1, 0.003) && near(g.f.x, 0, 0.003), JSON.stringify(g.f));
    // shrink by the bottom right corner, then move
    await mouse(page, [g.b.x + g.b.w, g.b.y + g.b.h], [g.b.x + g.b.w * 0.6, g.b.y + g.b.h * 0.6]);
    let n = await geo(page);
    check("corner: opposite corner stays", near(n.b.x, g.b.x, 1) && near(n.b.y, g.b.y, 1)); check("corner: follows the mouse", near(n.b.w, g.b.w * 0.6, 2), `${n.b.w} ${g.b.w * 0.6}`);
    check("shape stays 16:9", near(n.b.w / n.b.h, 16 / 9, 0.01));
    await mouse(page, [n.b.x + n.b.w / 2, n.b.y + n.b.h / 2], [n.b.x + n.b.w / 2 + 120, n.b.y + n.b.h / 2 + 60]);
    let k = await geo(page); check("move follows the mouse", near(k.b.x, n.b.x + 120, 1.5) && near(k.b.y, n.b.y + 60, 1.5)); check("move keeps the size", near(k.b.w, n.b.w, 0.5));
    await page.mouse.move(5, 5); await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/d1-desktop.png` }); console.log(await readout(page));
    await same(page, "desktop", await save(page, "desktop"), [2560, 1440]);
    // can't go below the screen's pixels
    k = await geo(page); await mouse(page, [k.b.x + k.b.w, k.b.y + k.b.h], [k.b.x + 5, k.b.y + 5]);
    n = await geo(page); check("stops at the screen's own pixels", near(n.f.w, 2560 / 6000, 0.003), String(n.f.w)); console.log(await readout(page));
    await same(page, "desktop smallest", await save(page, "min"), [2560, 1440]);
    // far outside
    await mouse(page, [n.b.x + n.b.w / 2, n.b.y + n.b.h / 2], [1400, 880]); n = await geo(page);
    check("stays inside the picture", n.f.x + n.f.w < 1.002 && n.f.y + n.f.h < 1.002);
    await same(page, "desktop at the far corner", await save(page, "far"), [2560, 1440]);
    const kept = await geo(page);
    // phone shape
    await page.getByRole("button", { name: "Mobile", exact: true }).click(); await page.waitForTimeout(500);
    n = await geo(page); check("phone shape", near(n.b.w / n.b.h, 1290 / 2796, 0.01));
    await mouse(page, [n.b.x + n.b.w / 2, n.b.y + n.b.h / 2], [n.b.x - 50, n.b.y + n.b.h / 2]);
    await page.mouse.move(5, 5); await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/d2-phone.png` });
    await same(page, "phone", await save(page, "phone"), [1290, 2796]);
    await page.getByRole("button", { name: "Desktop", exact: true }).click(); await page.waitForTimeout(400);
    n = await geo(page); check("area is kept per device", near(n.f.x, kept.f.x, 0.002) && near(n.f.w, kept.f.w, 0.002));
    // keyboard
    await page.getByRole("button", { name: "처음 위치로" }).click(); n = await geo(page); check("reset", near(n.f.w, 1, 0.003));
    await page.locator("[role=group][tabindex='0']").focus(); await page.waitForTimeout(1000); // the page scrolls smoothly to what was clicked or focused
    const sy = await page.evaluate(() => scrollY);
    for (let i = 0; i < 10; i++) await page.keyboard.press("Shift+ArrowLeft"); k = await geo(page); check("Shift+arrow shrinks", near(k.f.w, 0.8, 0.005), String(k.f.w));
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight"); for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    n = await geo(page); check("arrows move", near(n.f.x, k.f.x + 0.05, 0.003) && near(n.f.y, k.f.y + 0.05, 0.003)); check("arrows don't scroll", (await page.evaluate(() => scrollY)) === sy);
    await page.screenshot({ path: `${OUT}/d3-keyboard.png` });
    // grabbing a handle off its centre must not make the corner jump
    await page.getByRole("button", { name: "처음 위치로" }).click(); g = await geo(page);
    await mouse(page, [g.b.x + g.b.w - 12, g.b.y + g.b.h - 12], [g.b.x + g.b.w - 112, g.b.y + g.b.h - 12 - 100 * 9 / 16]);
    n = await geo(page); check("off-centre grab: corner moves as far as the mouse", near(n.b.w, g.b.w - 100, 2), `${g.b.w - n.b.w} instead of 100`);
    await page.mouse.move(n.b.x + n.b.w / 2, n.b.y + n.b.h / 2); await page.mouse.down(); await page.mouse.up(); await page.keyboard.press("ArrowDown");
    k = await geo(page); check("keys work right after a click on the box", near(k.f.y, n.f.y + 0.01, 0.003), `${k.f.y - n.f.y}`);
    // free shape on the original, drawn from scratch
    await page.getByRole("button", { name: "원본", exact: true }).click(); await page.waitForTimeout(300); await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); await page.waitForTimeout(500);
    n = await geo(page); check("free shape starts at 80%", near(n.f.w, 0.8, 0.003));
    await mouse(page, [n.s.x + 3, n.s.y + 3], [n.s.x + 4, n.s.y + 4], 1); k = await geo(page); check("a mere click changes nothing", near(k.f.w, 0.8, 0.003));
    await mouse(page, [n.s.x + n.s.w * 0.05, n.s.y + n.s.h * 0.03], [n.s.x + n.s.w * 0.5, n.s.y + n.s.h * 0.4]);
    k = await geo(page); check("drawn box", near(k.f.x, 0.05, 0.004) && near(k.f.w, 0.45, 0.004) && near(k.f.h, 0.37, 0.004), JSON.stringify(k.f));
    await mouse(page, [k.b.x + k.b.w, k.b.y + k.b.h / 2], [k.b.x + k.b.w + 100, k.b.y + k.b.h / 2 + 50]);
    n = await geo(page); check("side moves one edge only", near(n.b.w, k.b.w + 100, 1.5) && near(n.b.h, k.b.h, 0.5));
    k = await geo(page); await mouse(page, [k.b.x + k.b.w / 2, k.b.y + k.b.h - 9], [k.b.x + k.b.w / 2 + 30, k.b.y + k.b.h + 31]); n = await geo(page);
    check("off-centre grab: side moves as far as the mouse", near(n.b.h, k.b.h + 40, 1.5) && near(n.b.w, k.b.w, 0.5), `${n.b.h - k.b.h} instead of 40`);
    await page.mouse.move(5, 5); await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/d4-free.png` });
    await page.locator("[role=group][tabindex='0']").focus(); await page.waitForTimeout(600); g = await geo(page); await page.keyboard.press("Shift+ArrowDown"); k = await geo(page);
    check("Shift+Down makes it taller", k.f.h > g.f.h, `${g.f.h} -> ${k.f.h}`);
    const t = await readout(page); const [w, h] = t.match(/[\d,]+/g).map((x) => Number(x.replace(/,/g, ""))); console.log(t);
    await same(page, "free", await save(page, "free"), [w, h]);
    // leaving crop
    await page.getByRole("button", { name: "전체" }).click(); check("original is back", (await page.locator("[role=group][tabindex='0']").count()) === 0 && (await page.getByRole("link", { name: "다운로드 · 원본" }).count()) === 1);
    const o = await fetch(`${BASE}/api/artworks/${uuid(1)}/original`); check("original file untouched", Buffer.from(await o.arrayBuffer()).equals(pics.land));
    await page.getByRole("button", { name: "Desktop", exact: true }).click(); await page.getByRole("button", { name: "Fit" }).click();
    m = await sharp(await save(page, "fit")).metadata(); check("Fit as before", m.width === 2560 && m.height === 1440);
    await ctx.close();
  }
  // ---------- works with limits
  {
    let { ctx, page } = await open({ viewport: { width: 1440, height: 900 } }, 3);
    await cropOn(page); await page.waitForTimeout(400); await same(page, "small original", await save(page, "small")); check("small: no screens", await page.getByRole("button", { name: "Desktop", exact: true }).isDisabled()); await ctx.close();
    ({ ctx, page } = await open({ viewport: { width: 1440, height: 900 } }, 4)); check("unknown size: crop is off", await page.getByRole("button", { name: "직접 자르기" }).isDisabled()); await page.screenshot({ path: `${OUT}/d5-unknown.png` }); await ctx.close();
    ({ ctx, page } = await open({ viewport: { width: 1440, height: 900 } }, 5)); await page.getByRole("button", { name: "Desktop", exact: true }).click().catch(() => {}); await cropOn(page); await page.waitForTimeout(600);
    let g = await geo(page); check("turned file: stage has the shown shape", near(g.s.w / g.s.h, 1.5, 0.02), `${g.s.w / g.s.h}`); await same(page, "turned file", await save(page, "turned")); await ctx.close();
  }
  // ---------- phone, touch
  {
    const { ctx, page } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, 2);
    const cdp = await ctx.newCDPSession(page);
    const touch = async (from, to) => {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1] }] });
      for (let i = 1; i <= 10; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from[0] + ((to[0] - from[0]) * i) / 10, y: from[1] + ((to[1] - from[1]) * i) / 10 }] }); await page.waitForTimeout(16); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(300);
    };
    await cropOn(page); await page.waitForTimeout(600);
    await page.locator("[role=group][tabindex='0']").evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" })); await page.waitForTimeout(300);
    const width = await page.evaluate(() => document.documentElement.scrollWidth); check("phone: no sideways scroll", width <= 390, String(width));
    let g = await geo(page), sy = await page.evaluate(() => scrollY);
    await touch([g.b.x + g.b.w, g.b.y + g.b.h], [g.b.x + g.b.w * 0.75, g.b.y + g.b.h * 0.75]);
    let n = await geo(page); check("touch: corner", near(n.b.w, g.b.w * 0.75, 3), `${n.b.w / g.b.w}`);
    await touch([n.b.x + n.b.w / 2, n.b.y + n.b.h / 2], [n.b.x + n.b.w / 2 + 30, n.b.y + n.b.h / 2 + 60]);
    let k = await geo(page); check("touch: move", near(k.b.x, n.b.x + 30, 2) && near(k.b.y, n.b.y + 60, 2), JSON.stringify([n.b, k.b])); check("touch: page stays put", (await page.evaluate(() => scrollY)) === sy);
    await page.screenshot({ path: `${OUT}/m1-phone.png` });
    await same(page, "touch", await save(page, "touch"), [1290, 2796]);
    // two fingers on the box: the second one must not take over or shake it
    g = await geo(page); { const a = [g.b.x + g.b.w / 2, g.b.y + g.b.h / 2 - 50], b = [a[0], a[1] + 100]; const tp = (i) => [{ x: a[0] + i, y: a[1], id: 0 }, { x: b[0] - i, y: b[1], id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [tp(0)[0]] }); await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: tp(0) });
      let far = 0; for (let i = 1; i <= 10; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: tp(i * 2) }); await page.waitForTimeout(16); const q = await geo(page); far = Math.max(far, Math.abs(q.b.y - g.b.y), g.b.x - q.b.x); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(200); check("two fingers: the box follows the first only", far < 3, `strayed ${far}px`); }
    g = await geo(page); await touch([g.s.x + 8, g.s.y + 250], [g.s.x + 8, g.s.y + 100]);
    n = await geo(page); check("touch outside the box scrolls", (await page.evaluate(() => scrollY)) > sy + 50 && near(n.f.x, g.f.x, 0.002), `${sy} -> ${await page.evaluate(() => scrollY)}`);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); await page.screenshot({ path: `${OUT}/m2-phone-full.png`, fullPage: true });
    await ctx.close();
  }
  // ---------- dark mode
  { const { ctx, page } = await open({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" }, 1); await cropOn(page); await page.waitForTimeout(1000); await page.screenshot({ path: `${OUT}/d6-dark.png` }); await ctx.close(); }
  // ---------- the API on its own
  const api = async (q, n = 1) => { const r = await fetch(`${BASE}/api/artworks/${uuid(n)}/crop?${q}`); return [r.status, r.headers.get("content-type"), r.ok ? null : await r.text()]; };
  for (const [q, n, want] of [["", 1, 400], ["x=0&y=0&w=2&h=1", 1, 400], ["device=tv&x=0&y=0&w=1&h=1", 1, 400], ["x=0&y=0&w=1&h=1", 99, 404], ["device=desktop&x=0&y=0&w=0.2&h=0.2", 1, 422]]) { const r = await api(q, n); check(`api ${q || "(empty)"} -> ${want}`, r[0] === want, JSON.stringify(r)); }
  // ---------- real museum servers
  for (let i = 5; i < works.length; i++) {
    const w = works[i], { ctx, page } = await open({ viewport: { width: 1440, height: 900 } }, i + 1);
    try {
      await cropOn(page); await page.waitForTimeout(1500);
      let g = await geo(page); await mouse(page, [g.b.x + g.b.w, g.b.y + g.b.h], [g.b.x + g.b.w * 0.7, g.b.y + g.b.h * 0.7]);
      g = await geo(page); await mouse(page, [g.b.x + g.b.w / 2, g.b.y + g.b.h / 2], [g.b.x + g.b.w / 2 + 90, g.b.y + g.b.h / 2 + 30]);
      await page.mouse.move(5, 5); await page.waitForTimeout(1200); await page.screenshot({ path: `${OUT}/r-${w.museum}.png` });
      const f = await save(page, `real-${w.museum}`); g = await geo(page); const m = await sharp(f).metadata();
      const size = { width: w.width, height: w.height };
      const ref = await sharp(w._buf).extract({ left: Math.round(g.f.x * size.width), top: Math.round(g.f.y * size.height), width: Math.min(Math.floor(g.f.w * size.width), size.width - Math.round(g.f.x * size.width)), height: Math.min(Math.floor(g.f.h * size.height), size.height - Math.round(g.f.y * size.height)) }).resize(200, 120, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
      const got = await sharp(f).resize(200, 120, { fit: "fill" }).raw().toBuffer(); let sum = 0; for (let j = 0; j < ref.length; j++) sum += Math.abs(ref[j] - got[j]);
      check(`real ${w.museum} ${w.title}`, sum / ref.length < 6, `${m.width}x${m.height}, mean difference ${(sum / ref.length).toFixed(2)} of 255`);
    } catch (e) { check(`real ${w.museum}`, false, e.message.slice(0, 300)); await page.screenshot({ path: `${OUT}/r-${w.museum}-error.png` }); }
    await ctx.close();
  }
} catch (e) { console.error(e); failed++; }
await browser.close();
try { process.kill(-srv.pid); } catch {}
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
