/**
 * Rating dashboard — the single place to review every finished video from
 * both pipelines, rate its script, and see what kind of content works.
 *
 * Served by a tiny local HTTP server (started from run.bat's [R] menu item):
 *
 *   GET  /                 the dashboard page (fetches /api/data)
 *   GET  /api/data         every dataset record, summarised, + trend series
 *   GET  /api/record       one full record (channel + id query params)
 *   POST /api/rate         save a rating {channel,id,score,tags,note,posted}
 *   GET  /video/:ch/:id    stream the record's MP4 for inline preview
 *
 * The server reads the dataset directory on every request, so the page is
 * always current — no export step. `writeDashboardSnapshot()` additionally
 * writes the same page (with data embedded) to dataset/dashboard.html after
 * every pipeline run, so the trends are peekable even without the server;
 * saving from that snapshot posts to the same local server when it runs.
 *
 * Ratings also feed back into scripting: `ratingStyleSection()` summarises
 * the best- and worst-rated scripts for a channel and is injected into that
 * channel's system prompt, so future scripts are written in the style of
 * the ones the user rated highly.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  getDatasetRecord,
  ratingLabel,
  saveRating,
  type DatasetChannel,
  type ScriptDatasetRecord,
  type VideoRating,
} from "./script-dataset.js";

export type DashboardSegment = {
  purpose?: string;
  text: string;
  caption?: string;
  callout?: string;
};

export type DashboardRecord = {
  id: string;
  channel: DatasetChannel;
  title: string;
  subject: string;
  phase: string;
  createdAt: string;
  output?: string;
  outputExists: boolean;
  angle?: string;
  styleVariant?: string;
  /** angle ?? styleVariant ?? "—" — the "kind of content" grouping. */
  kind: string;
  estimatedSeconds?: number | null;
  firstLine: string;
  segments: DashboardSegment[];
  rating: VideoRating | null;
};

export type TrendPoint = {
  date: string;
  count: number;
  ratedCount: number;
  avgRating: number | null;
  views: number;
};

export type KindStat = {
  kind: string;
  count: number;
  ratedCount: number;
  avgRating: number | null;
  views: number;
};

export type DashboardTrend = { timeline: TrendPoint[]; byKind: KindStat[] };

export type DashboardData = {
  generatedAt: string;
  channels: Record<DatasetChannel, DashboardRecord[]>;
  trends: Record<DatasetChannel, DashboardTrend>;
};

const CHANNELS: DatasetChannel[] = ["github", "news"];

function datasetRoot(override?: string): string {
  return override ?? process.env.SHOWCASE_DATASET_DIR ?? path.join(process.cwd(), "dataset");
}

function segmentOf(raw: unknown): DashboardSegment | null {
  if (typeof raw === "string") return raw.trim() ? { text: raw } : null;
  if (!raw || typeof raw !== "object") return null;
  const seg = raw as Record<string, unknown>;
  const text = [seg.spokenText, seg.text, seg.content, seg.captionText]
    .find((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (!text) return null;
  const caption = typeof seg.captionText === "string" && seg.captionText !== text
    ? seg.captionText
    : undefined;
  const purpose = [seg.purpose, seg.delivery, seg.contentClass]
    .find((v): v is string => typeof v === "string" && v.trim().length > 0);
  const callout = typeof seg.calloutText === "string" && seg.calloutText.trim()
    ? seg.calloutText.trim()
    : undefined;
  return {
    text: text.trim(),
    ...(caption ? { caption } : {}),
    ...(purpose ? { purpose } : {}),
    ...(callout ? { callout } : {}),
  };
}

function summarise(record: ScriptDatasetRecord): DashboardRecord {
  const segments = (record.script?.segments ?? [])
    .map(segmentOf)
    .filter((s): s is DashboardSegment => s !== null);
  const outputExists = record.output
    ? fs.existsSync(path.resolve(process.cwd(), record.output))
    : false;
  return {
    id: record.id,
    channel: record.channel,
    title: record.title,
    subject: record.subject,
    phase: record.phase,
    createdAt: record.createdAt,
    ...(record.output ? { output: record.output } : {}),
    outputExists,
    ...(record.script?.angle ? { angle: record.script.angle } : {}),
    ...(record.script?.styleVariant ? { styleVariant: record.script.styleVariant } : {}),
    kind: record.script?.angle ?? record.script?.styleVariant ?? "—",
    ...(record.script?.estimatedSeconds != null
      ? { estimatedSeconds: record.script.estimatedSeconds }
      : {}),
    firstLine: segments[0]?.text ?? "",
    segments,
    rating: record.rating ?? null,
  };
}

function collectRecordsSync(datasetDirOverride?: string): DashboardRecord[] {
  const root = datasetRoot(datasetDirOverride);
  const out: DashboardRecord[] = [];
  for (const channel of CHANNELS) {
    const dir = path.join(root, channel);
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith(".json"));
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as ScriptDatasetRecord;
        if (parsed?.version !== 1 || !parsed.id || parsed.channel !== channel) continue;
        out.push(summarise(parsed));
      } catch {
        /* corrupt record: skip it, the dashboard stays usable */
      }
    }
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return out;
}

function buildTrend(records: DashboardRecord[]): DashboardTrend {
  const byDate = new Map<string, { count: number; rated: number; sum: number; views: number }>();
  const byKind = new Map<string, KindStat & { sum: number }>();
  for (const r of records) {
    const date = (r.createdAt ?? "").slice(0, 10) || "unknown";
    const day = byDate.get(date) ?? { count: 0, rated: 0, sum: 0, views: 0 };
    day.count += 1;
    day.views += r.rating?.posted?.views ?? 0;
    if (r.rating) {
      day.rated += 1;
      day.sum += r.rating.score;
    }
    byDate.set(date, day);

    const kind = byKind.get(r.kind) ?? {
      kind: r.kind, count: 0, ratedCount: 0, avgRating: null, views: 0, sum: 0,
    };
    kind.count += 1;
    kind.views += r.rating?.posted?.views ?? 0;
    if (r.rating) {
      kind.ratedCount += 1;
      kind.sum += r.rating.score;
    }
    byKind.set(r.kind, kind);
  }
  const timeline: TrendPoint[] = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({
      date,
      count: d.count,
      ratedCount: d.rated,
      avgRating: d.rated > 0 ? Math.round((d.sum / d.rated) * 100) / 100 : null,
      views: d.views,
    }));
  const kinds: KindStat[] = [...byKind.values()]
    .map(k => ({
      kind: k.kind,
      count: k.count,
      ratedCount: k.ratedCount,
      avgRating: k.ratedCount > 0 ? Math.round((k.sum / k.ratedCount) * 100) / 100 : null,
      views: k.views,
    }))
    .sort((a, b) => b.count - a.count);
  return { timeline, byKind: kinds };
}

export function collectDashboardData(datasetDirOverride?: string): DashboardData {
  const records = collectRecordsSync(datasetDirOverride);
  const channels = Object.fromEntries(
    CHANNELS.map(ch => [ch, records.filter(r => r.channel === ch)])
  ) as Record<DatasetChannel, DashboardRecord[]>;
  return {
    generatedAt: new Date().toISOString(),
    channels,
    trends: {
      github: buildTrend(channels.github),
      news: buildTrend(channels.news),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Learning feedback into the script prompts                           */
/* ------------------------------------------------------------------ */

export type LearnedExample = {
  title: string;
  score: number;
  label: string;
  tags: string[];
  note?: string;
  text: string;
};

export function learnedExamples(
  records: DashboardRecord[],
  channel: DatasetChannel
): { good: LearnedExample[]; bad: LearnedExample[] } {
  const rated = records.filter(r => r.channel === channel && r.rating);
  const toExample = (r: DashboardRecord): LearnedExample => ({
    title: r.title,
    score: r.rating!.score,
    label: r.rating!.label,
    tags: r.rating!.tags ?? [],
    ...(r.rating!.note ? { note: r.rating!.note } : {}),
    text: r.segments.map(s => s.text).join(" ").replace(/\s+/g, " ").slice(0, 900),
  });
  const good = rated
    .filter(r => r.rating!.score >= 4)
    .sort((a, b) => b.rating!.score - a.rating!.score || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 3)
    .map(toExample);
  const bad = rated
    .filter(r => r.rating!.score <= 2)
    .sort((a, b) => a.rating!.score - b.rating!.score || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 2)
    .map(toExample);
  return { good, bad };
}

/** Prompt section from the user's own ratings; "" until enough are rated. */
export function buildRatingStyleSection(
  records: DashboardRecord[],
  channel: DatasetChannel
): string {
  const { good, bad } = learnedExamples(records, channel);
  if (good.length === 0 && bad.length === 0) return "";
  const lines: string[] = [
    "",
    "STYLE CALIBRATION FROM THE USER'S OWN RATINGS OF PAST VIDEOS:",
  ];
  if (good.length > 0) {
    lines.push(
      "These scripts were rated GOOD or EXCELLENT by the user. Match their",
      "rhythm, specificity and structure. Never copy their content:",
      ""
    );
    for (const ex of good) {
      lines.push(`[Rated ${ex.label} — ${ex.title}] ${ex.text}`);
      if (ex.tags.length) lines.push(`  (user tags: ${ex.tags.join(", ")})`);
      if (ex.note) lines.push(`  (user note: ${ex.note})`);
    }
  }
  if (bad.length > 0) {
    lines.push(
      "",
      "These scripts were rated POOR or WEAK. Do not write like them:",
      ""
    );
    for (const ex of bad) {
      lines.push(`[Rated ${ex.label} — ${ex.title}] ${ex.text}`);
      if (ex.note) lines.push(`  (why it failed, per the user: ${ex.note})`);
      else if (ex.tags.length) lines.push(`  (user tags: ${ex.tags.join(", ")})`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

/** Synchronous section builder the (sync) prompt builders can call. */
export function ratingStyleSection(channel: DatasetChannel): string {
  try {
    return buildRatingStyleSection(collectRecordsSync(), channel);
  } catch {
    return "";
  }
}

/* ------------------------------------------------------------------ */
/* Standalone snapshot (dataset/dashboard.html), refreshed every run   */
/* ------------------------------------------------------------------ */

export function writeDashboardSnapshot(datasetDirOverride?: string): string {
  const root = datasetRoot(datasetDirOverride);
  const file = path.join(root, "dashboard.html");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(file, renderDashboardHtml(collectDashboardData(datasetDirOverride)), "utf8");
  return file;
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

const CSS = `
:root{--bg:#0f1115;--panel:#171a21;--panel2:#1e232e;--line:#2a3040;--text:#e8eaf0;--muted:#9aa3b5;
--good:#2ea043;--ok:#9a8d00;--weak:#d97a16;--poor:#d64541;--accent:#4f8cff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);
font-family:"Segoe UI",system-ui,-apple-system,Roboto,Helvetica,Arial,sans-serif}
header{padding:18px 24px 10px;border-bottom:1px solid var(--line)}
h1{margin:0 0 4px;font-size:22px}.sub{color:var(--muted);font-size:13px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.chip{background:var(--panel2);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:13px}
.chip b{color:#fff}.tabs{display:flex;gap:8px;padding:12px 24px 0}
.tab{background:var(--panel);border:1px solid var(--line);border-bottom:none;color:var(--muted);
border-radius:10px 10px 0 0;padding:10px 18px;font-size:14px;cursor:pointer}
.tab.active{background:var(--panel2);color:#fff;border-color:var(--accent)}
.tab .unrated{background:var(--weak);color:#fff;border-radius:999px;padding:1px 8px;font-size:12px;margin-left:6px}
main{display:grid;grid-template-columns:400px 1fr;gap:0;border-top:1px solid var(--line);min-height:70vh}
aside{border-right:1px solid var(--line);background:var(--panel);display:flex;flex-direction:column}
.toolbar{padding:12px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.toolbar input{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:8px 10px;font-size:14px}
.seg{display:flex;gap:6px}.seg button{flex:1;background:var(--panel2);color:var(--muted);border:1px solid var(--line);
border-radius:8px;padding:7px 0;font-size:13px;cursor:pointer}
.seg button.active{color:#fff;border-color:var(--accent);background:#24314d}
.list{overflow-y:auto;max-height:calc(100vh - 260px)}
.row{padding:11px 14px;border-bottom:1px solid var(--line);cursor:pointer}
.row:hover{background:var(--panel2)}.row.selected{background:#24314d}
.row .t{font-weight:600;font-size:14px}
.row .m{color:var(--muted);font-size:12px;margin-top:2px}
.row .first{color:var(--muted);font-size:12.5px;margin-top:4px;font-style:italic}
.pill{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:700;margin-top:5px}
.pill.none{background:transparent;border:1px dashed var(--weak);color:var(--weak)}
.pill.s1{background:var(--poor);color:#fff}.pill.s2{background:var(--weak);color:#fff}
.pill.s3{background:var(--ok);color:#fff}.pill.s4{background:var(--good);color:#fff}
.pill.s5{background:#166534;color:#fff}
.kind{background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:0 7px;font-size:11.5px}
section.detail{padding:18px 24px;overflow-y:auto;max-height:calc(100vh - 130px)}
section.detail h2{margin:0 0 4px;font-size:20px}
.meta{color:var(--muted);font-size:13px;margin-bottom:14px}
video{width:300px;max-width:100%;border-radius:12px;background:#000;margin-bottom:16px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:18px}
.panel h3{margin:0 0 10px;font-size:15px}
.rates{display:flex;gap:8px;flex-wrap:wrap}
.ratebtn{flex:1;min-width:92px;border:1px solid var(--line);background:var(--panel2);color:var(--text);
border-radius:10px;padding:10px 6px;cursor:pointer;font-size:14px;text-align:center}
.ratebtn .n{display:block;font-size:11px;color:var(--muted)}
.ratebtn.sel{border-color:#fff;box-shadow:0 0 0 2px #fff inset}
.ratebtn.sel.s1{background:var(--poor)}.ratebtn.sel.s2{background:var(--weak)}
.ratebtn.sel.s3{background:var(--ok)}.ratebtn.sel.s4{background:var(--good)}.ratebtn.sel.s5{background:#166534}
.tagchips{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
.tagchip{background:var(--panel2);border:1px solid var(--line);color:var(--muted);border-radius:999px;
padding:5px 12px;font-size:12.5px;cursor:pointer}
.tagchip.on{color:#fff;border-color:var(--accent);background:#24314d}
textarea,input.num{background:var(--bg);border:1px solid var(--line);color:var(--text);border-radius:8px;
padding:9px 10px;font-size:14px;width:100%;margin-top:10px;font-family:inherit}
.posted{display:grid;grid-template-columns:1fr 1fr 2fr;gap:8px}
.posted input{margin-top:10px}
.savebtn{background:var(--accent);color:#fff;border:none;border-radius:9px;padding:11px 22px;font-size:14px;
font-weight:700;cursor:pointer;margin-top:12px}
.savebtn:hover{filter:brightness(1.15)}
.msg{font-size:13px;margin-top:8px}.msg.err{color:var(--poor)}.msg.ok{color:var(--good)}
.segline{padding:9px 0;border-bottom:1px solid var(--line)}
.segline .p{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--accent);font-weight:700}
.segline .s{font-size:15px;line-height:1.45;margin-top:2px}
.segline .c{color:var(--muted);font-size:13px;margin-top:2px}
.charts{display:grid;grid-template-columns:1.4fr 1fr;gap:14px;margin-bottom:18px}
.chart{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px}
.chart h3{margin:0 0 8px;font-size:14px}
.kbar{display:grid;grid-template-columns:150px 1fr 110px;gap:8px;align-items:center;font-size:12.5px;margin:5px 0}
.kbar .track{background:var(--panel2);border-radius:6px;height:14px;overflow:hidden}
.kbar .fill{height:100%;background:var(--good)}
.empty{color:var(--muted);font-size:13px;padding:8px 0}
@media (max-width:900px){main{grid-template-columns:1fr}.charts{grid-template-columns:1fr}}
`;

const CLIENT_JS = `
var EMBEDDED = window.__DATA__ || null;
var SERVER_PORT = 4317;
var state = { data: null, channel: "github", filter: "all", search: "", selectedId: null,
  draft: { score: 0, tags: {}, note: "", views: "", likes: "", url: "" } };
var LABELS = ["Poor", "Weak", "OK", "Good", "Excellent"];
var TAGS = ["Hook", "Facts", "Pacing", "CTA", "Voice", "Generic", "Mismatch", "Repeat style"];
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function el(id){ return document.getElementById(id); }
function records(){ return (state.data && state.data.channels[state.channel]) || []; }
function trend(){ return state.data.trends[state.channel]; }
function fmtDate(iso){ var d = String(iso || "").slice(0,10); return d; }
function fmtNum(n){ if (n == null) return ""; return n >= 1000 ? (Math.round(n/100)/10) + "k" : String(n); }
function videoSrc(r){
  if (!r.outputExists || !r.output) return null;
  if (EMBEDDED) return "../" + r.output.replace(/\\\\/g, "/");
  return "/video/" + r.channel + "/" + encodeURIComponent(r.id);
}
function loadData(){
  if (EMBEDDED) { state.data = EMBEDDED; afterLoad(); return; }
  fetch("/api/data").then(function(r){ return r.json(); }).then(function(d){
    state.data = d; afterLoad();
  }).catch(function(){ el("list").innerHTML = '<div class="empty" style="padding:16px">Could not load data.</div>'; });
}
function afterLoad(){
  var first = records()[0];
  if (first) state.selectedId = first.id;
  renderAll();
}
function renderAll(){ renderTabs(); renderStats(); renderList(); renderDetail(); renderCharts(); }
function renderTabs(){
  var html = "";
  ["github","news"].forEach(function(ch){
    var recs = state.data.channels[ch] || [];
    var unrated = recs.filter(function(r){ return !r.rating; }).length;
    var name = ch === "github" ? "GitHub Showcase" : "Lazy News Commentary";
    html += '<button class="tab' + (state.channel === ch ? " active" : "") + '" data-ch="' + ch + '">' + name +
      ' <span style="color:var(--muted)">(' + recs.length + ')</span>' +
      (unrated ? '<span class="unrated">' + unrated + ' unrated</span>' : "") + "</button>";
  });
  el("tabs").innerHTML = html;
  var tabs = el("tabs").querySelectorAll(".tab");
  for (var i = 0; i < tabs.length; i++) tabs[i].onclick = function(){
    state.channel = this.getAttribute("data-ch");
    var r = filteredRecords()[0];
    state.selectedId = r ? r.id : null;
    resetDraftForSelected();
    renderAll();
  };
}
function renderStats(){
  var recs = records();
  var rated = recs.filter(function(r){ return r.rating; });
  var avg = rated.length ? (rated.reduce(function(s,r){ return s + r.rating.score; },0) / rated.length) : 0;
  el("stats").innerHTML =
    '<span class="chip">Videos <b>' + recs.length + "</b></span>" +
    '<span class="chip">Rated <b>' + rated.length + "/" + recs.length + "</b></span>" +
    '<span class="chip">Unrated <b>' + (recs.length - rated.length) + "</b></span>" +
    '<span class="chip">Average <b>' + (rated.length ? avg.toFixed(1) + " / 5" : "—") + "</b></span>";
}
function filteredRecords(){
  var q = state.search.toLowerCase();
  return records().filter(function(r){
    if (state.filter === "rated" && !r.rating) return false;
    if (state.filter === "unrated" && r.rating) return false;
    if (!q) return true;
    return (r.title + " " + r.firstLine + " " + r.id).toLowerCase().indexOf(q) >= 0;
  });
}
function renderList(){
  var recs = filteredRecords();
  if (!recs.length) { el("list").innerHTML = '<div class="empty" style="padding:16px">Nothing here.</div>'; return; }
  var html = "";
  recs.forEach(function(r){
    var sel = r.id === state.selectedId ? " selected" : "";
    var pill = r.rating
      ? '<span class="pill s' + r.rating.score + '">✓ ' + esc(r.rating.label) + " · " + r.rating.score + "/5</span>"
      : '<span class="pill none">○ Not rated</span>';
    var views = r.rating && r.rating.posted && r.rating.posted.views != null
      ? ' · <span title="Posted views">' + fmtNum(r.rating.posted.views) + " views</span>" : "";
    html += '<div class="row' + sel + '" data-id="' + esc(r.id) + '"><div class="t">' + esc(r.title) + "</div>" +
      '<div class="m">' + fmtDate(r.createdAt) + ' · <span class="kind">' + esc(r.kind) + "</span>" +
      (r.outputExists ? "" : " · no video file") + views + "</div>" +
      (r.firstLine ? '<div class="first">“' + esc(r.firstLine.slice(0, 110)) + '”</div>' : "") +
      pill + "</div>";
  });
  el("list").innerHTML = html;
  var rows = el("list").querySelectorAll(".row");
  for (var i = 0; i < rows.length; i++) rows[i].onclick = function(){
    state.selectedId = this.getAttribute("data-id");
    resetDraftForSelected();
    renderList(); renderDetail();
  };
}
function selected(){
  var recs = records();
  for (var i = 0; i < recs.length; i++) if (recs[i].id === state.selectedId) return recs[i];
  return null;
}
function resetDraftForSelected(){
  var r = selected();
  state.draft = { score: r && r.rating ? r.rating.score : 0, tags: {}, note: "",
    views: "", likes: "", url: "" };
  if (r && r.rating) {
    (r.rating.tags || []).forEach(function(t){ state.draft.tags[t] = true; });
    state.draft.note = r.rating.note || "";
    if (r.rating.posted) {
      state.draft.views = r.rating.posted.views != null ? String(r.rating.posted.views) : "";
      state.draft.likes = r.rating.posted.likes != null ? String(r.rating.posted.likes) : "";
      state.draft.url = r.rating.posted.url || "";
    }
  }
}
function renderDetail(){
  var r = selected();
  var box = el("detail");
  if (!r) { box.innerHTML = '<div class="empty">Select a video from the list.</div>'; return; }
  var vs = videoSrc(r);
  var html = "<h2>" + esc(r.title) + "</h2>";
  html += '<div class="meta">' + fmtDate(r.createdAt) + " · " + esc(r.phase) +
    " · kind: <b>" + esc(r.kind) + "</b>" +
    (r.estimatedSeconds ? " · ~" + Math.round(r.estimatedSeconds) + "s script" : "") +
    (r.output ? " · " + esc(r.output) : " · no output yet") + "</div>";
  if (vs) html += '<video controls preload="metadata" src="' + esc(vs) + '"></video>';
  // Rating panel
  html += '<div class="panel"><h3>Your rating</h3><div class="rates">';
  for (var s = 1; s <= 5; s++) {
    var sel = state.draft.score === s ? " sel s" + s : "";
    html += '<button class="ratebtn' + sel + '" data-score="' + s + '"><span class="n">' + s +
      "/5</span>" + LABELS[s-1] + "</button>";
  }
  html += "</div><div class=\\"tagchips\\">";
  TAGS.forEach(function(t){
    html += '<button class="tagchip' + (state.draft.tags[t] ? " on" : "") + '" data-tag="' + esc(t) + '">' + esc(t) + "</button>";
  });
  html += '</div><textarea id="note" rows="2" placeholder="Note to self — what worked or what felt off? (optional)">' +
    esc(state.draft.note) + "</textarea>";
  html += '<div class="posted"><input class="num" id="views" type="number" min="0" placeholder="Views (if posted)" value="' +
    esc(state.draft.views) + '"><input class="num" id="likes" type="number" min="0" placeholder="Likes" value="' +
    esc(state.draft.likes) + '"><input class="num" id="purl" type="text" placeholder="Posted URL (optional)" value="' +
    esc(state.draft.url) + '"></div>';
  html += '<button class="savebtn" id="save">Save rating</button><div class="msg" id="msg"></div></div>';
  // Script reader
  html += '<div class="panel"><h3>Script — read it before you rate</h3>';
  if (!r.segments.length) html += '<div class="empty">No script segments stored.</div>';
  r.segments.forEach(function(seg, i){
    html += '<div class="segline">';
    if (seg.purpose) html += '<div class="p">' + esc(seg.purpose) + "</div>";
    html += '<div class="s">' + (i + 1) + ". " + esc(seg.text) + "</div>";
    if (seg.caption && seg.caption !== seg.text) html += '<div class="c">Caption: ' + esc(seg.caption) + "</div>";
    html += "</div>";
  });
  html += "</div>";
  box.innerHTML = html;
  var btns = box.querySelectorAll(".ratebtn");
  for (var j = 0; j < btns.length; j++) btns[j].onclick = function(){
    state.draft.score = Number(this.getAttribute("data-score"));
    renderDetail();
  };
  var chips = box.querySelectorAll(".tagchip");
  for (var k = 0; k < chips.length; k++) chips[k].onclick = function(){
    var t = this.getAttribute("data-tag");
    state.draft.tags[t] = !state.draft.tags[t];
    this.className = "tagchip" + (state.draft.tags[t] ? " on" : "");
  };
  el("save").onclick = saveRating;
}
function saveRating(){
  var r = selected();
  if (!r || !state.draft.score) { msg("Pick a score first (Poor … Excellent).", true); return; }
  var tags = TAGS.filter(function(t){ return state.draft.tags[t]; });
  var views = el("views").value.trim(), likes = el("likes").value.trim(), url = el("purl").value.trim();
  var payload = { channel: r.channel, id: r.id, score: state.draft.score, tags: tags,
    note: el("note").value,
    posted: { views: views === "" ? undefined : Number(views),
              likes: likes === "" ? undefined : Number(likes),
              url: url === "" ? undefined : url } };
  var urlTo = EMBEDDED ? "http://127.0.0.1:" + SERVER_PORT + "/api/rate" : "/api/rate";
  fetch(urlTo, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload) })
    .then(function(resp){ return resp.json().then(function(j){ return { ok: resp.ok, j: j }; }); })
    .then(function(out){
      if (!out.ok) throw new Error((out.j && out.j.error) || "save failed");
      r.rating = out.j.rating;
      state.draft.note = el("note").value;
      renderTabs(); renderStats(); renderList(); renderCharts();
      msg("Saved ✓ — " + out.j.rating.label + " (" + out.j.rating.score + "/5). Future scripts will learn from this.", false);
    })
    .catch(function(){
      msg("Could not save. Is the rating server running? Reopen via run.bat → R (Rating dashboard).", true);
    });
}
function msg(t, isErr){
  var m = el("msg"); if (!m) return;
  m.textContent = t; m.className = "msg " + (isErr ? "err" : "ok");
}
function renderCharts(){
  var t = trend();
  // Timeline: bars = videos per day, line = average rating that day.
  var tl = el("chart-timeline"), bk = el("chart-kinds");
  var ratedDays = t.timeline.filter(function(d){ return d.avgRating != null; });
  if (!ratedDays.length) {
    tl.innerHTML = "<h3>Timeline — average rating over time</h3>" +
      '<div class="empty">Rate a few videos and the trend line appears here.</div>';
  } else {
    var W = 640, H = 170, padL = 34, padB = 22, padT = 12, padR = 10;
    var maxCount = Math.max.apply(null, t.timeline.map(function(d){ return d.count; }).concat([1]));
    var x = function(i){ return padL + (W - padL - padR) * (t.timeline.length === 1 ? 0.5 : i / (t.timeline.length - 1)); };
    var yBar = function(c){ return H - padB - (H - padT - padB) * (c / maxCount); };
    var yRate = function(v){ return H - padB - (H - padT - padB) * (v / 5); };
    var bw = Math.max(4, ((W - padL - padR) / Math.max(1, t.timeline.length)) * 0.55);
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%">';
    svg += '<line x1="' + padL + '" y1="' + (H-padB) + '" x2="' + (W-padR) + '" y2="' + (H-padB) + '" stroke="#2a3040"/>';
    t.timeline.forEach(function(d, i){
      svg += '<rect x="' + (x(i)-bw/2) + '" y="' + yBar(d.count) + '" width="' + bw +
        '" height="' + (H - padB - yBar(d.count)) + '" fill="#24314d"/>';
    });
    var pts = "";
    ratedDays.forEach(function(d){
      var i = t.timeline.indexOf(d);
      pts += x(i) + "," + yRate(d.avgRating) + " ";
    });
    svg += '<polyline points="' + pts.trim() + '" fill="none" stroke="#4f8cff" stroke-width="2.5"/>';
    ratedDays.forEach(function(d){
      var i = t.timeline.indexOf(d);
      svg += '<circle cx="' + x(i) + '" cy="' + yRate(d.avgRating) + '" r="3.5" fill="#fff"/>' +
        '<text x="' + x(i) + '" y="' + (yRate(d.avgRating) - 8) + '" fill="#e8eaf0" font-size="11" text-anchor="middle">' +
        d.avgRating.toFixed(1) + "</text>";
    });
    var first = t.timeline[0], last = t.timeline[t.timeline.length - 1];
    svg += '<text x="' + padL + '" y="' + (H - 6) + '" fill="#9aa3b5" font-size="10">' + esc(first.date) + "</text>";
    svg += '<text x="' + (W - padR) + '" y="' + (H - 6) + '" fill="#9aa3b5" font-size="10" text-anchor="end">' + esc(last.date) + "</text>";
    svg += "</svg>";
    tl.innerHTML = "<h3>Timeline — bars: videos/day · line: average rating (1–5)</h3>" + svg;
  }
  // By kind
  if (!t.byKind.length) { bk.innerHTML = "<h3>What kind is working?</h3><div class=\\"empty\\">No videos yet.</div>"; }
  else {
    var html = "<h3>What kind is working? (average rating by angle / style)</h3>";
    t.byKind.forEach(function(k){
      var pct = k.avgRating == null ? 0 : (k.avgRating / 5) * 100;
      var label = k.avgRating == null ? "unrated" : k.avgRating.toFixed(1) + "/5 · " + k.ratedCount + "/" + k.count + " rated";
      html += '<div class="kbar"><div>' + esc(k.kind) + '</div><div class="track"><div class="fill" style="width:' +
        pct + '%"></div></div><div>' + label + (k.views ? " · " + fmtNum(k.views) + " views" : "") + "</div></div>";
    });
    bk.innerHTML = html;
  }
}
function setFilter(f){
  state.filter = f;
  ["all","unrated","rated"].forEach(function(k){
    el("f-" + k).className = state.filter === k ? "active" : "";
    el("f-" + k).style.flex = "1";
  });
  var first = filteredRecords()[0];
  state.selectedId = first ? first.id : null;
  resetDraftForSelected();
  renderList(); renderDetail();
}
function init(){
  el("search").oninput = function(){ state.search = this.value; renderList(); };
  ["all","unrated","rated"].forEach(function(k){
    el("f-" + k).onclick = function(){ setFilter(k); };
  });
  loadData();
}
window.addEventListener("DOMContentLoaded", init);
`;

export function renderDashboardHtml(data: DashboardData | null): string {
  const embedded = data ? JSON.stringify(data).replace(/</g, "\\u003c") : "null";
  return [
    "<!DOCTYPE html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>Showcase Ratings &amp; Trends</title>",
    "<style>" + CSS + "</style></head><body>",
    "<header><h1>Showcase Ratings &amp; Trends</h1>",
    '<div class="sub">Every finished video from both pipelines. Click one to read its script, ',
    "rate it Poor → Excellent, and watch which kind of content is working over time. ",
    "Ratings save into the dataset record and teach future scripts.</div>",
    '<div class="chips" id="stats"></div></header>',
    '<div class="tabs" id="tabs"></div>',
    "<main><aside>",
    '<div class="toolbar"><input id="search" type="search" placeholder="Search title, opening line, id…">',
    '<div class="seg"><button id="f-all" class="active">All videos</button>',
    '<button id="f-unrated">☐ Unrated</button><button id="f-rated">☑ Rated</button></div></div>',
    '<div class="list" id="list"></div></aside>',
    "<section class=\"detail\"><div class=\"charts\">",
    '<div class="chart" id="chart-timeline"></div><div class="chart" id="chart-kinds"></div></div>',
    '<div id="detail"></div></section></main>',
    "<script>window.__DATA__ = " + embedded + ";</script>",
    "<script>" + CLIENT_JS + "</script>",
    "</body></html>",
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/* Local server                                                        */
/* ------------------------------------------------------------------ */

function openBrowser(url: string): void {
  try {
    const cmd =
      process.platform === "win32" ? "cmd"
      : process.platform === "darwin" ? "open" : "xdg-open";
    const args =
      process.platform === "win32" ? ["/c", "start", "", url]
      : [url];
    spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
  } catch {
    /* the URL is printed; opening is a convenience */
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(text);
}

function bodyJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", chunk => {
      size += (chunk as Buffer).length;
      if (size > 1_000_000) {
        reject(new Error("request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk as Buffer);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

async function handleRate(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await bodyJson(req);
  const channel = body.channel;
  const id = body.id;
  const score = Number(body.score);
  if (channel !== "github" && channel !== "news") {
    sendJson(res, 400, { error: "channel must be github or news" });
    return;
  }
  if (typeof id !== "string" || !id) {
    sendJson(res, 400, { error: "id is required" });
    return;
  }
  if (!Number.isFinite(score)) {
    sendJson(res, 400, { error: "score must be a number 1–5" });
    return;
  }
  const postedRaw = (body.posted ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const rating = await saveRating(channel, id, {
    score,
    tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string") : [],
    note: typeof body.note === "string" ? body.note : "",
    posted: {
      views: num(postedRaw.views),
      likes: num(postedRaw.likes),
      url: typeof postedRaw.url === "string" ? postedRaw.url : undefined,
    },
  });
  sendJson(res, 200, { ok: true, rating });
}

async function handleVideo(
  res: http.ServerResponse,
  channel: string,
  id: string,
  req: http.IncomingMessage
): Promise<void> {
  if (channel !== "github" && channel !== "news") {
    sendJson(res, 400, { error: "unknown channel" });
    return;
  }
  const record = await getDatasetRecord(channel as DatasetChannel, id);
  if (!record?.output) {
    sendJson(res, 404, { error: "no output for this record" });
    return;
  }
  const file = path.resolve(process.cwd(), record.output);
  if (!file.startsWith(process.cwd() + path.sep)) {
    sendJson(res, 403, { error: "output outside the workspace" });
    return;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    sendJson(res, 404, { error: "video file missing" });
    return;
  }
  const range = req.headers.range;
  const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
  if (match) {
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : stat.size - 1;
    if (start >= stat.size || end < start) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": "video/mp4",
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
      "Access-Control-Allow-Origin": "*",
    });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Content-Length": stat.size,
    "Access-Control-Allow-Origin": "*",
  });
  fs.createReadStream(file).pipe(res);
}

export async function startRatingServer(
  options: { port?: number; open?: boolean } = {}
): Promise<{ server: http.Server; port: number; url: string }> {
  const firstPort =
    options.port ?? (Number(process.env.SHOWCASE_RATING_PORT || 4317) || 4317);
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "OPTIONS") {
          res.writeHead(204, {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          });
          res.end();
          return;
        }
        if (url.pathname === "/" && req.method === "GET") {
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
          });
          res.end(renderDashboardHtml(null));
          return;
        }
        if (url.pathname === "/api/data" && req.method === "GET") {
          sendJson(res, 200, collectDashboardData());
          return;
        }
        if (url.pathname === "/api/record" && req.method === "GET") {
          const channel = url.searchParams.get("channel");
          const id = url.searchParams.get("id");
          if ((channel !== "github" && channel !== "news") || !id) {
            sendJson(res, 400, { error: "channel and id are required" });
            return;
          }
          const record = await getDatasetRecord(channel, id);
          sendJson(res, record ? 200 : 404, record ?? { error: "not found" });
          return;
        }
        if (url.pathname === "/api/rate" && req.method === "POST") {
          await handleRate(req, res);
          return;
        }
        const videoMatch = /^\/video\/(github|news)\/(.+)$/.exec(url.pathname);
        if (videoMatch && req.method === "GET") {
          await handleVideo(res, videoMatch[1], decodeURIComponent(videoMatch[2]), req);
          return;
        }
        sendJson(res, 404, { error: "not found" });
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  });

  let port = firstPort;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => resolve());
      });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || attempt === 9) throw error;
      port += 1;
    }
  }
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Rating dashboard: ${url}`);
  console.log("Rate videos with Poor / Weak / OK / Good / Excellent —");
  console.log("ratings save into dataset records and teach future scripts.");
  console.log("Close this window (or Ctrl+C) to stop the dashboard server.");
  if (options.open !== false) openBrowser(url);
  return { server, port, url };
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const noOpen = process.argv.includes("--no-open");
  startRatingServer({ open: !noOpen }).catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

