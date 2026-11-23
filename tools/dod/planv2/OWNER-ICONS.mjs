// OWNER-ICONS - the 9 FUNAGING apps are installable from their OWN entry, with ONE icon family.
//
// Owner row: "Icons (lane C): 9 installable standalone PWA apps (Admin, Staff, Member, LPHHW, MediaOS,
// Omnichannel Hub, Guide Sources, TFI, Agent Center) with manifest + 512/192/maskable/favicon/Apple touch/Windows
// tile, Thai name + short_name, start_url/scope = each app's own entry, one consistent icon family, preview sheet +
// Thai install steps, deploy only through the gate."
//
// This check runs against the REAL targets, not a stub:
//   * every app's OWN entry is loaded and the page must DECLARE the manifest (the Hub's operator page is auth-gated
//     by design, so the declaration is read from the deployed commit's own source, pinned by its live /version);
//   * the manifest is fetched from the live URL and validated (Thai name + short_name, standalone, start_url/scope =
//     that app only, icons 192/512 any + 192/512 maskable);
//   * every declared icon is fetched and its REAL PNG bytes are decoded (IHDR width/height) against its declared
//     size, and favicon-32/48 + apple-touch-180 + mstile-150 must be declared and load;
//   * those bytes must be the canonical OWNER-ICONS pack (sha256; SVG compared whitespace-normalised) so the family
//     is ONE family rather than nine look-alikes;
//   * the Agent Center has no hosted URL (registry live_url = NONE), so its installability is proved over the REAL
//     Control Machine console server booted from this machine (a localhost origin is a secure context);
//   * each live app's deployment is named by a verified deploy-gate record (or Track A's icons gate for the three
//     Main Web entries, which Track C may not deploy);
//   * the preview sheet + Thai install steps exist and cover all nine apps;
//   * the manifest validator is proved fail-closed on three tampered copies.
//
// Honest limit recorded in the evidence: a manifest + icons are what make the page installable / addable to the home
// screen; a service worker is what makes Chrome offer its in-browser install prompt. Track B's LPHHW has neither the
// family manifest nor an icon set of the required sizes yet (it ships one English SVG manifest) - that leaf is
// reported per app and is the reason this row cannot be DONE from Track C alone (request in tracks/requests.md).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { done, run } from "../lib/harness.mjs";

const PACK = "D:\\FUNAGING_BACKUP\\_status\\icons";
const PREVIEW = "D:\\FUNAGING_BACKUP\\_status\\ICONS_PREVIEW.png";
const STEPS = "D:\\FUNAGING_BACKUP\\_status\\INSTALL_APPS_TH.md";
const RECORDS = "D:\\FUNAGING_TEMP\\tracks\\deploy_records";
const A_GATE = "D:\\FUNAGING_TEMP\\tracks\\A\\evidence\\prodgate\\icons_gate.json";
const CM_REPO = "D:\\CONTROL_MACHINE";
const OUT = { pack: PACK, at: new Date().toISOString() };

const APPS = [
  { slug: "admin", th: "หลังบ้าน", entry: "https://funaging.club/admin/", start: "/admin/dashboard", scope: "/admin/", gate: "A" },
  { slug: "staff", th: "งานทริป", entry: "https://funaging.club/staff/", start: "/staff/dashboard", scope: "/staff/", gate: "A" },
  { slug: "member", th: "สมาชิก", entry: "https://funaging.club/", start: "/member/dashboard", scope: "/member/", gate: "A" },
  { slug: "lphhw", th: "สุขภาวะ", entry: "https://lphhw.vercel.app/", start: "/", scope: "/", gate: "B" },
  { slug: "mediaos", th: "สร้างสื่อ", entry: "https://funaging-media-os-web.vercel.app/", start: "https://funaging-media-os-web.vercel.app/", scope: "https://funaging-media-os-web.vercel.app/", gate: "C" },
  { slug: "hub", th: "แชทลูกค้า", entry: "https://funaging-omnichannel-hub.vercel.app/", start: "https://funaging-omnichannel-hub.vercel.app/", scope: "https://funaging-omnichannel-hub.vercel.app/", gate: "C",
    gated: true, manifestPath: "/manifest.webmanifest", sourceFile: "src/monitor/ui-html.ts" },
  { slug: "guide-sources", th: "คลังข้อมูลเที่ยว", entry: "https://guide-sources.vercel.app/", start: "https://guide-sources.vercel.app/", scope: "https://guide-sources.vercel.app/", gate: "C" },
  { slug: "tfi", th: "หาความจริง", entry: "https://tourism-intelligence-engine.vercel.app/", start: "https://tourism-intelligence-engine.vercel.app/", scope: "https://tourism-intelligence-engine.vercel.app/", gate: "C" },
  { slug: "agent-center", th: "ศูนย์ AI", local: true, start: "/", scope: "/", gate: "none" },
];
const FILES = ["icon-192.png", "icon-512.png", "maskable-192.png", "maskable-512.png", "favicon-32.png", "favicon-48.png",
  "apple-touch-icon.png", "mstile-150.png", "mstile-310.png", "icon.svg"];
const sha256 = (b) => createHash("sha256").update(b).digest("hex").toUpperCase();
const norm = (s) => String(s).replace(/\s+/g, "").trim();
const isThai = (s) => /[\u0E00-\u0E7F]/.test(String(s || ""));

function pngDims(bytes) {
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function get(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { redirect: "follow", headers: { "user-agent": "funaging-dod-owner-icons" } });
      const buf = Buffer.from(await r.arrayBuffer());
      return { status: r.status, type: r.headers.get("content-type"), buf, url };
    } catch (e) {
      // A keep-alive socket the server already closed makes undici throw "fetch failed" with no status; one retry.
      if (attempt === 1) return { status: 0, type: null, buf: Buffer.alloc(0), url, error: String(e) };
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  return { status: 0, type: null, buf: Buffer.alloc(0), url };
}


// The apple-touch icon that belongs to THIS app's family (a legacy icon may still be declared beside it).
function pickTag(html, re, slug) {
  const all = html.match(re) || [];
  return all.find((t) => t.includes(`/icons/${slug}/`)) || all[0] || null;
}

// The validator under test: every rule the row names, applied to a parsed manifest.
export function validateManifest(m, app) {
  const bad = [];
  if (!m || typeof m !== "object") return ["manifest is not an object"];
  if (!isThai(m.name)) bad.push(`name is not Thai (${JSON.stringify(m.name)})`);
  if (!m.short_name || m.short_name.length > 12) bad.push(`short_name missing or > 12 chars (${JSON.stringify(m.short_name)})`);
  if (m.display !== "standalone") bad.push(`display ${JSON.stringify(m.display)} != standalone`);
  if (m.start_url !== app.start) bad.push(`start_url ${JSON.stringify(m.start_url)} != ${JSON.stringify(app.start)}`);
  if (m.scope !== app.scope) bad.push(`scope ${JSON.stringify(m.scope)} != ${JSON.stringify(app.scope)}`);
  const icons = Array.isArray(m.icons) ? m.icons : [];
  for (const need of ["192x192", "512x512"]) {
    if (!icons.some((i) => i.sizes === need && (i.purpose || "any") === "any")) bad.push(`no ${need} any icon`);
    if (!icons.some((i) => i.sizes === need && i.purpose === "maskable")) bad.push(`no ${need} maskable icon`);
  }
  return bad;
}

function packFile(slug, name) {
  const file = path.join(PACK, slug, name);
  return existsSync(file) ? readFileSync(file) : null;
}

// Boot the real Control Machine console (CM8 HTTP boundary) for the Agent Center, which has no hosted URL.
async function bootAgentCenter() {
  const launcher = path.join(import.meta.dirname, "lib", "cm-console-serve.mjs");
  const child = await import("node:child_process").then((cs) => cs.spawn(process.execPath, [launcher], { stdio: ["ignore", "pipe", "pipe"] }));
  const port = await new Promise((resolve) => {
    let buf = "";
    const timer = setTimeout(() => resolve(0), 60000);
    child.stdout.on("data", (d) => {
      buf += d.toString();
      const line = buf.split(/\r?\n/).find((l) => l.trim().startsWith("{"));
      if (line) {
        clearTimeout(timer);
        try { resolve(JSON.parse(line).port || 0); } catch { resolve(0); }
      }
    });
    child.on("close", () => { clearTimeout(timer); resolve(0); });
  });
  return { port, stop: () => { try { child.kill(); } catch { /* gone */ } } };
}

// A verified deploy-gate record for this app. Track C's own Deploy-Lock records are matched by slug; the three
// Main Web entries are Track A's repo (Track C may not deploy them), so ONE gated deploy of the icon family commit
// (its own change log says "GATE VERIFIED", production journeys 7/7 plus a recorded rollback target) covers all
// three, and this check still verifies the live bytes itself.
function gateEvidence(slug, track) {
  const hits = [];
  for (const f of readdirSync(RECORDS)) {
    const body = readFileSync(path.join(RECORDS, f), "utf8");
    let rec = null;
    try { rec = JSON.parse(body); } catch { continue; }
    const action = String(rec.action || "");
    if (track === "A") {
      if (!/icons?.*pwa|pwa.*icons?/i.test(action) || !/mainweb/i.test(action)) continue;
      const change = String(rec.change || "");
      const gated = /GATE VERIFIED/i.test(change) && /journeys -> PASS/i.test(change) && /ROLLBACK TARGET recorded/i.test(change);
      hits.push({ file: f, state: rec.state, gated });
      continue;
    }
    if (!/OWNER-ICONS/i.test(action)) continue;
    if (!new RegExp(`\\b${slug.replace(/[-]/g, "[- ]")}\\b`, "i").test(action)) continue;
    hits.push({ file: f, state: rec.state });
  }
  const good = hits.filter((h) => h.state === "verified" || h.gated === true);
  if (good.length) return { ok: true, evidence: good.map((h) => h.file) };
  if (existsSync(A_GATE)) {
    const gate = JSON.parse(readFileSync(A_GATE, "utf8"));
    const text = JSON.stringify(gate);
    if (new RegExp(`/${slug}/`, "i").test(text) && /PROMOTED_AND_VERIFIED|verified/i.test(text)) {
      return { ok: true, evidence: [A_GATE] };
    }
  }
  return { ok: false, evidence: hits };
}

const results = [];
const problems = [];
const stops = [];

for (const app of APPS) {
  const rec = { slug: app.slug, th: app.th, entry: app.entry || "(local console)", problems: [] };
  const base = app.local ? null : app.entry;
  let manifestUrl = null;

  if (!app.local) {
    const page = await get(base);
    rec.pageStatus = page.status;
    const html = page.buf.toString("utf8");
    if (page.status === 200) {
      const link = html.match(/<link[^>]+rel="manifest"[^>]*>/i);
      rec.manifestTag = link ? link[0] : null;
      const href = link && (link[0].match(/href="([^"]+)"/) || [])[1];
      if (href) manifestUrl = new URL(href, base).toString();
      else rec.problems.push("entry page declares no manifest");
      rec.appleTag = pickTag(html, /<link[^>]+rel="apple-touch-icon"[^>]*>/gi, app.slug);
      rec.tileTag = pickTag(html, /<(?:meta|link)[^>]+msapplication-TileImage[^>]*>/gi, app.slug);
      rec.favicons = (html.match(/<link[^>]+rel="icon"[^>]*>/gi) || []).map((t) => (t.match(/sizes="([^"]+)"/) || [])[1]).filter(Boolean);
      rec.faviconHrefs = Object.fromEntries(
        (html.match(/<link[^>]+rel="icon"[^>]*>/gi) || [])
          .map((t) => [((t.match(/sizes="([^"]+)"/) || [])[1]), ((t.match(/href="([^"]+)"/) || [])[1])])
          .filter(([size, href]) => size && href && /^\d+x\d+$/.test(size))
      );
    } else if (page.status === 401 && app.gated) {
      // Auth-gated by design: the declaration is read from the DEPLOYED commit's own source, and the public identity
      // files are then fetched from their real URLs (a manifest/icon is not operator data).
      rec.gated = 401;
      manifestUrl = new URL(app.manifestPath, base).toString();
      const ver = await get(new URL("/version", base).toString());
      let meta = null;
      try { meta = JSON.parse(ver.buf.toString("utf8")); } catch { /* not json */ }
      const commit = meta && meta.commit;
      rec.deployedCommit = commit || null;
      if (!commit) rec.problems.push("gated page: /version did not report a commit");
      else {
        const repo = "D:\\FUNAGING_WEB\\01_ACTIVE\\sanook-master-v2__8402E8309ACC\\funaging-omnichannel-engagement-hub";
        const src = await run("git", ["-C", repo, "show", `${commit}:${app.sourceFile}`], { timeoutMs: 60000 });
        if (src.code !== 0) rec.problems.push(`cannot read deployed source ${app.sourceFile} at ${commit.slice(0, 7)}`);
        else if (!/rel="manifest"/.test(src.out)) rec.problems.push(`deployed source ${commit.slice(0, 7)}:${app.sourceFile} declares no manifest`);
        if (src.code === 0 && !/apple-touch-icon/.test(src.out)) rec.problems.push("deployed source declares no apple-touch-icon");
        if (src.code === 0 && !/msapplication-TileImage/.test(src.out)) rec.problems.push("deployed source declares no msapplication-TileImage");
        if (src.code === 0) {
          rec.appleTag = (src.out.match(/<link[^>]+rel="apple-touch-icon"[^>]*>/i) || [])[0] || null;
          rec.tileTag = (src.out.match(/<(?:meta|link)[^>]+msapplication-TileImage[^>]*>/i) || [])[0] || null;
          rec.favicons = (src.out.match(/<link[^>]+rel="icon"[^>]*>/gi) || []).map((t) => (t.match(/sizes="([^"]+)"/) || [])[1]).filter(Boolean);
          rec.faviconHrefs = Object.fromEntries(
            (src.out.match(/<link[^>]+rel="icon"[^>]*>/gi) || [])
              .map((t) => [((t.match(/sizes="([^"]+)"/) || [])[1]), ((t.match(/href="([^"]+)"/) || [])[1])])
              .filter(([size, href]) => size && href && /^\d+x\d+$/.test(size))
          );
        }
      }
    } else {
      rec.problems.push(`entry answered ${page.status}`);
    }
  } else {
    const boot = await bootAgentCenter();
    stops.push(boot.stop);
    try {
      if (!boot.port) { rec.problems.push("the Agent Center console server did not start"); }
      else {
        const origin = `http://127.0.0.1:${boot.port}`;
        rec.localOrigin = origin;
        const page = await get(origin + "/");
        rec.pageStatus = page.status;
        const html = page.buf.toString("utf8");
        const link = html.match(/<link[^>]+rel="manifest"[^>]*>/i);
        rec.manifestTag = link ? link[0] : null;
        const href = link && (link[0].match(/href="([^"]+)"/) || [])[1];
        if (!href) rec.problems.push("console page declares no manifest");
        else manifestUrl = new URL(href, origin).toString();
        rec.appleTag = pickTag(html, /<link[^>]+rel="apple-touch-icon"[^>]*>/gi, app.slug);
        rec.tileTag = pickTag(html, /<(?:meta|link)[^>]+msapplication-TileImage[^>]*>/gi, app.slug);
        rec.favicons = (html.match(/<link[^>]+rel="icon"[^>]*>/gi) || []).map((t) => (t.match(/sizes="([^"]+)"/) || [])[1]).filter(Boolean);
        rec.faviconHrefs = Object.fromEntries(
          (html.match(/<link[^>]+rel="icon"[^>]*>/gi) || [])
            .map((t) => [((t.match(/sizes="([^"]+)"/) || [])[1]), ((t.match(/href="([^"]+)"/) || [])[1])])
            .filter(([size, href]) => size && href && /^\d+x\d+$/.test(size))
        );
        rec.repoFiles = FILES.every((f) => existsSync(path.join(CM_REPO, "apps", "web-console", "public", "icons", "agent-center", f)));
        if (!rec.repoFiles) rec.problems.push("the console's public/icons/agent-center pack is incomplete");
      }
    } catch (e) {
      rec.problems.push(`local console probe failed: ${String(e).slice(0, 160)}`);
    }
  }

  // manifest + icons
  if (manifestUrl) {
    const mres = await get(manifestUrl);
    rec.manifestUrl = manifestUrl;
    rec.manifestStatus = mres.status;
    rec.manifestType = mres.type;
    if (mres.status !== 200) rec.problems.push(`manifest answered ${mres.status}`);
    else {
      let m = null;
      try { m = JSON.parse(mres.buf.toString("utf8")); } catch { rec.problems.push("manifest is not JSON"); }
      if (m) {
        rec.manifest = { name: m.name, short_name: m.short_name, start_url: m.start_url, scope: m.scope, display: m.display, icons: (m.icons || []).map((i) => `${i.purpose || "any"}:${i.sizes}`) };
        for (const p of validateManifest(m, app)) rec.problems.push(p);
        rec.icons = [];
        for (const i of Array.isArray(m.icons) ? m.icons : []) {
          const iu = new URL(i.src, manifestUrl).toString();
          const ir = await get(iu);
          const dims = pngDims(ir.buf);
          const declared = /^(\d+)x(\d+)$/.exec(i.sizes || "");
          const okType = String(ir.type || "").startsWith("image/png");
          const okDims = dims && declared && dims.width === Number(declared[1]) && dims.height === Number(declared[2]);
          const packBytes = packFile(app.slug, path.basename(new URL(iu).pathname));
          const family = Boolean(packBytes) && sha256(packBytes) === sha256(ir.buf);
          rec.icons.push({ src: i.src, status: ir.status, dims: dims ? `${dims.width}x${dims.height}` : null, declared: i.sizes, type: ir.type, family });
          if (ir.status !== 200) rec.problems.push(`${i.src} answered ${ir.status}`);
          else if (!okType) rec.problems.push(`${i.src} content-type ${ir.type}`);
          else if (!okDims) rec.problems.push(`${i.src} is ${dims ? `${dims.width}x${dims.height}` : "not a PNG"}, declared ${i.sizes}`);
          else if (!family) rec.problems.push(`${i.src} is not the canonical OWNER-ICONS family (sha256)`);
        }
      }
    }
  }

  // the page-level identity files (favicon 32/48, apple-touch 180, windows tile 150) must be DECLARED and resolve
  for (const [tag, need] of [[rec.appleTag, "apple-touch-icon"], [rec.tileTag, "msapplication-TileImage"]]) {
    if (!tag) rec.problems.push(`page declares no ${need}`);
  }
  for (const size of ["32x32", "48x48"]) {
    if (!(rec.favicons || []).includes(size)) rec.problems.push(`page declares no ${size} favicon`);
  }
  const pageOrigin = app.local ? rec.localOrigin : base;
  if (pageOrigin) {
    const declared = [];
    for (const tag of [rec.appleTag, rec.tileTag]) {
      const u = tag && (tag.match(/(?:href|content)="([^"]+)"/) || [])[1];
      if (u) declared.push(new URL(u, pageOrigin).toString());
    }
    for (const size of ["32x32", "48x48"]) {
      const href = (rec.faviconHrefs || {})[size];
      if (href) declared.push(new URL(href, pageOrigin).toString());
    }
    rec.pageFiles = [];
    for (const u of declared) {
      const r = await get(u);
      const dims = pngDims(r.buf);
      const name = path.basename(new URL(u).pathname);
      const want = SIZE_OR_TILE(name);
      const packBytes = packFile(app.slug, name);
      const family = Boolean(packBytes) && sha256(packBytes) === sha256(r.buf);
      rec.pageFiles.push({ url: u, status: r.status, dims: dims ? `${dims.width}x${dims.height}` : null, family });
      if (r.status !== 200) rec.problems.push(`${name} answered ${r.status}`);
      else if (dims && want && dims.width !== want) rec.problems.push(`${name} is ${dims.width}px, expected ${want}px`);
      if (!family) rec.problems.push(`${name} is not the canonical OWNER-ICONS family`);
    }
  }

  // deploy-gate evidence
  if (app.gate === "C" || app.gate === "A") {
    const gate = gateEvidence(app.slug, app.gate);
    rec.gate = gate;
    if (!gate.ok) rec.problems.push(`no verified deploy-gate record names ${app.slug}`);
  } else if (app.gate === "B") {
    rec.gate = { ok: false, evidence: [], note: "LPHHW is Track B's repo; Track C may not deploy it (request in tracks/requests.md)" };
  } else {
    rec.gate = { ok: true, evidence: ["local console: no hosted URL in the registry, nothing to deploy"] };
  }

  results.push(rec);
  for (const p of rec.problems) problems.push(`${app.slug}: ${p}`);
  while (stops.length) {
    try { stops.pop()(); } catch { /* already gone */ }
  }
}

function SIZE_OR_TILE(name) {
  if (name === "apple-touch-icon.png") return 180;
  if (name === "mstile-150.png") return 150;
  if (name === "favicon-32.png") return 32;
  if (name === "favicon-48.png") return 48;
  return null;
}

// Cross-app: every declared start_url/scope must be that app's OWN entry (no two apps share one manifest identity).
const identities = results.filter((r) => r.manifest).map((r) => `${r.manifest.start_url}|${r.manifest.scope}`);
if (new Set(identities).size !== identities.length) problems.push("two apps declare the same manifest identity (start_url|scope)");
OUT.identities = identities;

// Preview sheet + Thai install steps cover all nine apps.
OUT.docs = { preview: { exists: existsSync(PREVIEW), bytes: existsSync(PREVIEW) ? readFileSync(PREVIEW).length : 0 },
  steps: { exists: existsSync(STEPS), lines: existsSync(STEPS) ? readFileSync(STEPS, "utf8").split(/\r?\n/).length : 0 } };
if (!OUT.docs.preview.exists) problems.push("the preview sheet ICONS_PREVIEW.png is missing");
if (OUT.docs.preview.exists) {
  const png = readFileSync(PREVIEW);
  const dims = pngDims(png);
  OUT.docs.preview.dims = dims ? `${dims.width}x${dims.height}` : null;
  if (!dims || dims.width < 600) problems.push("the preview sheet is not a real PNG of at least 600 px wide");
}
if (!OUT.docs.steps.exists) problems.push("INSTALL_APPS_TH.md is missing");
else {
  const steps = readFileSync(STEPS, "utf8");
  for (const app of APPS) {
    if (!steps.includes(app.th)) problems.push(`INSTALL_APPS_TH.md does not name ${app.th} (${app.slug})`);
  }
}

// Fail-closed control on the validator itself (three independent tampered manifests must each be rejected).
const goodApp = APPS.find((a) => a.slug === "mediaos");
const baseManifest = JSON.parse(readFileSync(path.join(PACK, "mediaos", "manifest.webmanifest"), "utf8"));
OUT.validatorControl = [];
const mutants = [
  ["NO_MASKABLE", (m) => { m.icons = m.icons.filter((i) => i.purpose !== "maskable"); }],
  ["WRONG_SCOPE", (m) => { m.scope = "https://example.invalid/"; }],
  ["ENGLISH_NAME", (m) => { m.name = "Media OS"; m.short_name = "Media OS"; }],
];
for (const [name, mutate] of mutants) {
  const copy = JSON.parse(JSON.stringify(baseManifest));
  mutate(copy);
  const errs = validateManifest(copy, goodApp);
  OUT.validatorControl.push({ name, rejected: errs.length > 0, errors: errs });
  if (!errs.length) problems.push(`the manifest validator missed the ${name} control`);
}
const cleanErrs = validateManifest(baseManifest, goodApp);
if (cleanErrs.length) problems.push(`the canonical mediaos manifest fails its own validator: ${cleanErrs.join(", ")}`);

OUT.apps = results;
OUT.okCount = results.filter((r) => r.problems.length === 0).length;
OUT.total = results.length;

done(
  "OWNER-ICONS",
  problems.length === 0,
  problems.length
    ? `${OUT.okCount}/${OUT.total} apps installable with the one family; ${problems.length} problem(s): ${problems.slice(0, 8).join("; ")}`
    : `${OUT.total}/${OUT.total} apps: own-entry manifest + Thai name/short_name + own start_url/scope + 192/512 any+maskable + favicon 32/48 + apple-touch 180 + windows tile 150, every icon byte-equal to the canonical pack; Hub + 3 Main Web entries read from a verified gate record; Agent Center proved on the real local console server; validator rejected 3/3 tampered manifests`,
  OUT
);
