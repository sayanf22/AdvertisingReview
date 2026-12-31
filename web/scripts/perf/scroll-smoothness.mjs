/**
 * Scroll smoothness measurement for the public pages on a mid-range Android profile (smooth-mobile task).
 *
 * What it does, for every page in --pages, every CPU throttling rate in --cpu and --runs runs:
 *   1. A fresh Chromium context: 412x915 CSS px, DPR 2.625, isMobile, touch, Android Chrome user agent,
 *      CPU throttling set before navigation (Emulation.setCPUThrottlingRate), no network throttling.
 *   2. A Chrome trace (frames, main thread, raster, animations) of: load, 2 s idle at the top, a touch
 *      scroll to the bottom, 2 s idle at the bottom. The scroll is a series of finger flicks sent with
 *      Input.dispatchTouchEvent (300 px over 12 moves 16 ms apart, then release, so the browser flings),
 *      each started at x=16 (outside the phone previews) and y=700, the next one once the page has
 *      stopped moving. Input.synthesizeScrollGesture with a touch source does not scroll in this Chromium.
 *   3. Numbers from the trace: frames (PipelineReporter, per frame sequence: presented, partial, dropped),
 *      gaps between presented frames (worst frames, frames over 16.7 ms), long tasks (RunTask > 50 ms),
 *      main-thread self time by event, raster and image decode time, non-composited animations; plus
 *      long animation frames and layout shifts from the page, and Performance.getMetrics (memory, nodes).
 * Then what-if experiments (the same timed run at --experiment-cpu with one cause switched off by an injected
 * style or script, e.g. all animate-* classes stopped; the app itself is not changed), an evidence pass per
 * page (4x CPU: running and off-screen animations, scroll and touch listeners, images, DOM size inside the
 * phone previews, will-change, blur, JS coverage, style invalidations, a trace with the JS profiler),
 * full-page screenshots at 390 and 1440 px, and Lighthouse (mobile, default simulated throttling)
 * --lighthouse-runs times per page.
 *
 * Serving: the production build (`npm run build` first) with `next start` (--serve starts it on the port of
 * --upstream), behind a small in-process proxy that compresses text answers with brotli 5 / gzip 5 the way
 * nginx does in production (next.config.ts has compress: false). Every measurement goes through the proxy.
 *
 * Run from web/ (Node 22+, Playwright's Chromium installed):
 *   npm run build
 *   node --max-old-space-size=8192 scripts/perf/scroll-smoothness.mjs --serve --out <dir> --label before --json <dir>/baseline.json
 * Output: <json> (raw numbers), <out>/traces/<label>/*.json.gz (open in Chrome DevTools > Performance),
 * <out>/traces/<label>/lighthouse/*.json, <out>/screenshots/<label>/*.png.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { chromium } from "@playwright/test";

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LIGHTHOUSE = "lighthouse@13.9.1";

// ---------- options ----------
function options() {
  const o = {
    upstream: "http://127.0.0.1:3300",
    proxyPort: 3301,
    serve: false,
    out: "",
    label: "before",
    json: "",
    pages: ["/", "/templates"],
    cpu: [4, 6],
    runs: 3,
    steps: ["timed", "experiments", "evidence", "screenshots", "lighthouse"],
    experiments: null,
    experimentCpu: 4,
    experimentRuns: 2,
    lighthouseRuns: 3,
  };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    const v = () => a[++i];
    if (k === "--upstream") o.upstream = v();
    else if (k === "--proxy-port") o.proxyPort = Number(v());
    else if (k === "--serve") o.serve = true;
    else if (k === "--out") o.out = path.resolve(v());
    else if (k === "--label") o.label = v();
    else if (k === "--json") o.json = path.resolve(v());
    else if (k === "--pages") o.pages = v().split(",");
    else if (k === "--cpu") o.cpu = v().split(",").map(Number);
    else if (k === "--runs") o.runs = Number(v());
    else if (k === "--steps") o.steps = v().split(",");
    else if (k === "--lighthouse-runs") o.lighthouseRuns = Number(v());
    else if (k === "--experiments") o.experiments = v().split(",");
    else if (k === "--experiment-cpu") o.experimentCpu = Number(v());
    else if (k === "--experiment-runs") o.experimentRuns = Number(v());
    else throw new Error(`unknown option ${k}`);
  }
  if (!o.out) throw new Error("--out <dir> is required");
  if (!o.json) o.json = path.join(o.out, `${o.label}.json`);
  return o;
}

const DEVICE = {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/161.0.0.0 Mobile Safari/537.36",
  reducedMotion: "no-preference",
  locale: "en-IN",
};

/**
 * --disable-gpu: software compositing with Chromium's own 60 Hz frame clock. With the GPU on, frames follow the
 * host monitor (144 Hz on the measuring PC), which no mid-range phone has; raster then runs on CPU threads.
 */
const CHROME_ARGS = ["--disable-gpu"];

const FLICK = { x: 16, y: 700, distance: 300, moves: 12, moveMs: 16, settleMs: 3000, maxFlicks: 80 };

const TRACE_CATEGORIES = [
  "devtools.timeline",
  "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame",
  "toplevel",
  "benchmark",
  "cc",
  "blink.user_timing",
  "loading",
];
const EVIDENCE_CATEGORIES = [
  ...TRACE_CATEGORIES,
  "disabled-by-default-v8.cpu_profiler",
  "disabled-by-default-devtools.timeline.invalidationTracking",
  "disabled-by-default-devtools.timeline.stack",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slugOf = (p) => (p === "/" ? "home" : p.replace(/^\//, "").replace(/\//g, "-"));
const maxOf = (xs) => xs.reduce((m, x) => (x > m ? x : m), 0);
const round = (n, d = 1) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : n);
const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

// ---------- compressing proxy (nginx: brotli 5, gzip 5 for text answers) ----------
const COMPRESSIBLE = /^(text\/|application\/(javascript|json|manifest\+json|xml)|image\/svg\+xml)/;
function startProxy(upstream, port) {
  const target = new URL(upstream);
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers, host: target.host };
    delete headers["accept-encoding"];
    const up = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers }, (ur) => {
      const type = String(ur.headers["content-type"] ?? "");
      const accept = String(req.headers["accept-encoding"] ?? "");
      const out = { ...ur.headers };
      let stream = ur;
      if (COMPRESSIBLE.test(type) && !ur.headers["content-encoding"] && req.method !== "HEAD" && ur.statusCode !== 304) {
        delete out["content-length"];
        if (/\bbr\b/.test(accept)) {
          out["content-encoding"] = "br";
          stream = ur.pipe(zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }));
        } else if (/\bgzip\b/.test(accept)) {
          out["content-encoding"] = "gzip";
          stream = ur.pipe(zlib.createGzip({ level: 5 }));
        }
        out.vary = "Accept-Encoding";
      }
      res.writeHead(ur.statusCode ?? 502, out);
      stream.pipe(res);
    });
    up.on("error", () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

async function startNext(upstream) {
  const port = new URL(upstream).port;
  const child = spawn(process.execPath, [path.join(WEB_DIR, "node_modules", "next", "dist", "bin", "next"), "start", "-p", port, "-H", "127.0.0.1"], {
    cwd: WEB_DIR,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${upstream}/robots.txt`)).ok) return child;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  child.kill();
  throw new Error("next start did not answer within 60 s");
}

// ---------- in-page observers ----------
function initScript() {
  window.__dtt = { loaf: [], shifts: [] };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__dtt.loaf.push({
          start: e.startTime,
          duration: e.duration,
          blocking: e.blockingDuration,
          renderStart: e.renderStart,
          styleAndLayoutStart: e.styleAndLayoutStart,
          scripts: (e.scripts ?? []).map((s) => ({
            invoker: s.invoker,
            invokerType: s.invokerType,
            sourceURL: s.sourceURL,
            sourceFunctionName: s.sourceFunctionName,
            duration: s.duration,
            forcedStyleAndLayout: s.forcedStyleAndLayoutDuration,
          })),
        });
      }
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    // older browser
  }
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      window.__dtt.shifts.push({
        t: e.startTime,
        value: e.value,
        recent: e.hadRecentInput,
        sources: (e.sources ?? []).map((s) => (s.node && s.node.nodeName ? `${s.node.nodeName}.${String(s.node.className ?? "").slice(0, 60)}` : "?")),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
}

async function mark(page, name) {
  return page.evaluate((n) => {
    console.timeStamp(n);
    performance.mark(n);
    return performance.now();
  }, name);
}

// ---------- touch flicks ----------
/**
 * One flick. Events get the browser's own timestamps (no explicit `timestamp`), so scroll latency is measured
 * from when Chromium received each event. Returns how long sending took (paced) and how long until Chromium had
 * answered every event (acked: Input.dispatchTouchEvent answers once the renderer main thread has handled it).
 */
async function flick(cdp) {
  const t0 = Date.now();
  const pt = (y) => [{ x: FLICK.x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }];
  // Sent at the finger's pace without waiting for each answer, like a real touchscreen.
  const sent = [cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(FLICK.y) })];
  for (let i = 1; i <= FLICK.moves; i++) {
    const wait = t0 + i * FLICK.moveMs - Date.now();
    if (wait > 0) await sleep(wait);
    sent.push(cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(FLICK.y - (FLICK.distance * i) / FLICK.moves) }));
  }
  sent.push(cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }));
  const paced = Date.now() - t0;
  await Promise.all(sent);
  return { paced, acked: Date.now() - t0 };
}
const scrollState = (page) =>
  page.evaluate(() => ({ y: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight }));

/** Flicks until the bottom; `between` runs after each flick has settled (evidence pass). */
async function scrollToBottom(page, cdp, between) {
  let flicks = 0;
  const sendMs = [];
  const ackMs = [];
  let s = await scrollState(page);
  while (s.y < s.max - 2 && flicks < FLICK.maxFlicks) {
    const t = await flick(cdp);
    sendMs.push(t.paced);
    ackMs.push(t.acked);
    flicks++;
    // Wait for the fling to stop: two equal readings 120 ms apart, at most settleMs.
    const until = Date.now() + FLICK.settleMs;
    let last = -1;
    for (;;) {
      await sleep(120);
      s = await scrollState(page);
      if (s.y === last || Date.now() > until) break;
      last = s.y;
    }
    if (between) await between(flicks, s);
  }
  return { flicks, y: s.y, max: s.max, flickSendMedianMs: median(sendMs), flickSendMaxMs: maxOf(sendMs), flickAckMedianMs: median(ackMs), flickAckMaxMs: maxOf(ackMs), plannedFlickMs: FLICK.moves * FLICK.moveMs };
}

// ---------- trace analysis ----------
const SCRIPT_NAMES = /^(FunctionCall|EvaluateScript|TimerFire|FireAnimationFrame|FireIdleCallback|EventDispatch|RunMicrotasks|MajorGC|MinorGC|v8\..*|V8\..*|BlinkGC\..*|CppGC\..*|GCEvent|ScheduledAction|XHRReadyStateChange|ResourceReceivedData)$/;
function bucketOf(name) {
  if (SCRIPT_NAMES.test(name)) return "scripting";
  if (name === "UpdateLayoutTree" || name === "ParseAuthorStyleSheet" || name === "RecalculateStyles") return "style";
  if (name === "Layout" || name.includes("performLayout")) return "layout";
  if (/^(PrePaint|Paint|PaintImage|Decode Image|RasterTask|CullRectUpdate)$/.test(name) || /Run(PrePaint|Paint)LifecyclePhase/.test(name)) return "paint";
  if (/^(Layerize|Commit|UpdateLayer|CompositeLayers|UpdateLayerTree)$/.test(name) || /RunCompositingInputsLifecyclePhase|DoUpdateLayers/.test(name)) return "composite";
  if (name === "HitTest") return "hitTest";
  if (name === "ParseHTML") return "parseHTML";
  if (name.startsWith("IntersectionObserver")) return "intersectionObserver";
  return "other";
}

function analyseTrace(events) {
  const threads = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") threads.set(`${e.pid}:${e.tid}`, e.args?.name);
  // Main renderer thread: the CrRendererMain with the most task time.
  const taskTime = new Map();
  for (const e of events) {
    if (e.ph === "X" && e.name === "RunTask" && threads.get(`${e.pid}:${e.tid}`) === "CrRendererMain") {
      const k = `${e.pid}:${e.tid}`;
      taskTime.set(k, (taskTime.get(k) ?? 0) + (e.dur ?? 0));
    }
  }
  const mainKey = [...taskTime.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!mainKey) throw new Error("no renderer main thread in the trace");
  const [mainPid, mainTid] = mainKey.split(":").map(Number);

  const marks = {};
  for (const e of events) {
    if (e.pid !== mainPid) continue;
    const msg = e.name === "TimeStamp" ? e.args?.data?.message : e.cat?.includes("blink.user_timing") ? e.name : null;
    if (typeof msg === "string" && msg.startsWith("dtt:") && marks[msg] === undefined) marks[msg] = e.ts;
  }
  let first = Infinity;
  for (const e of events) if (e.pid === mainPid && e.ts > 0 && e.ts < first) first = e.ts;
  const W = {
    load: [first, marks["dtt:idle-top-start"]],
    idleTop: [marks["dtt:idle-top-start"], marks["dtt:scroll-start"]],
    scroll: [marks["dtt:scroll-start"], marks["dtt:scroll-end"]],
    idleBottom: [marks["dtt:scroll-end"], marks["dtt:idle-bottom-end"]],
  };
  const inW = (ts, w) => w[0] !== undefined && w[1] !== undefined && ts >= w[0] && ts < w[1];

  // Main-thread self time (stack over complete events).
  const main = events
    .filter((e) => e.pid === mainPid && e.tid === mainTid && e.ph === "X" && typeof e.dur === "number")
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const stack = [];
  for (const e of main) {
    e._child = 0;
    while (stack.length && stack[stack.length - 1].ts + stack[stack.length - 1].dur <= e.ts) stack.pop();
    if (stack.length) stack[stack.length - 1]._child += e.dur;
    e._inFn = stack.some((x) => x.name === "FunctionCall");
    stack.push(e);
  }
  for (const e of main) e._self = Math.max(0, e.dur - e._child);
  const tasks = main.filter((e) => e.name === "RunTask");

  function describeTask(t) {
    const end = t.ts + t.dur;
    const by = {};
    const scripts = [];
    for (const e of main) {
      if (e.ts < t.ts || e.ts >= end) continue;
      by[e.name] = (by[e.name] ?? 0) + e._self;
      if ((e.name === "FunctionCall" || e.name === "EvaluateScript" || e.name === "TimerFire" || e.name === "FireAnimationFrame" || e.name === "EventDispatch") && e.dur > 3000) {
        const d = e.args?.data ?? {};
        scripts.push({ event: e.name, ms: round(e.dur / 1000), fn: d.functionName, url: d.url ? String(d.url).replace(/^https?:\/\/[^/]+/, "") : undefined, type: d.type });
      }
    }
    return {
      atMs: round((t.ts - first) / 1000),
      ms: round(t.dur / 1000),
      selfByEvent: Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, round(v / 1000)])),
      scripts: scripts.sort((a, b) => b.ms - a.ms).slice(0, 5),
    };
  }

  // Frames from the renderer compositor's PipelineReporter.
  const open = new Map();
  const reporters = [];
  for (const e of events) {
    if (e.name !== "PipelineReporter" || e.pid !== mainPid) continue;
    const key = `${e.tid}:${e.id2?.local ?? e.id2?.global ?? e.id}`;
    if (e.ph === "b") open.set(key, { start: e.ts, fr: e.args?.frame_reporter ?? {} });
    else if (e.ph === "e" && open.has(key)) {
      const o = open.get(key);
      open.delete(key);
      reporters.push({ ...o.fr, ...(e.args?.frame_reporter ?? {}), start: o.start, end: e.ts });
    }
  }
  const rank = { STATE_DROPPED: 3, STATE_PRESENTED_PARTIAL: 2, STATE_PRESENTED_ALL: 1, STATE_NO_UPDATE_DESIRED: 0 };
  const bySeq = new Map();
  for (const r of reporters) {
    const s = r.frame_sequence;
    const cur = bySeq.get(s);
    if (!cur) bySeq.set(s, { ...r });
    else {
      if ((rank[r.state] ?? 0) > (rank[cur.state] ?? 0)) cur.state = r.state;
      cur.end = Math.max(cur.end, r.end);
      cur.start = Math.min(cur.start, r.start);
      cur.affects_smoothness ||= r.affects_smoothness;
      cur.has_missing_content ||= r.has_missing_content;
      cur.has_main_animation ||= r.has_main_animation;
      cur.has_compositor_animation ||= r.has_compositor_animation;
      if (r.scroll_state && r.scroll_state !== "SCROLL_NONE") cur.scroll_state = r.scroll_state;
    }
  }
  const frames = [...bySeq.values()].sort((a, b) => a.frame_sequence - b.frame_sequence);

  function frameStats(w) {
    const f = frames.filter((x) => inW(x.start, w));
    const count = (st) => f.filter((x) => x.state === st).length;
    const all = count("STATE_PRESENTED_ALL");
    const partial = count("STATE_PRESENTED_PARTIAL");
    const dropped = count("STATE_DROPPED");
    const noUpdate = count("STATE_NO_UPDATE_DESIRED");
    const wanted = all + partial + dropped;
    const gaps = [];
    let last = null;
    for (const x of f) {
      if (x.state === "STATE_NO_UPDATE_DESIRED") last = null;
      else if (x.state === "STATE_PRESENTED_ALL" || x.state === "STATE_PRESENTED_PARTIAL") {
        if (last !== null) gaps.push((x.end - last) / 1000);
        last = x.end;
      }
    }
    const sorted = [...gaps].sort((a, b) => b - a);
    return {
      framesWanted: wanted,
      presentedAll: all,
      presentedPartial: partial,
      dropped,
      noUpdate,
      droppedShare: wanted ? round((100 * dropped) / wanted, 2) : null,
      partialShare: wanted ? round((100 * partial) / wanted, 2) : null,
      notFullyPresentedShare: wanted ? round((100 * (dropped + partial)) / wanted, 2) : null,
      droppedAffectingSmoothness: f.filter((x) => x.state === "STATE_DROPPED" && x.affects_smoothness).length,
      checkerboarded: f.filter((x) => x.has_missing_content || x.checkerboarded_needs_raster || x.checkerboarded_needs_record).length,
      framesWithMainAnimation: f.filter((x) => x.state !== "STATE_NO_UPDATE_DESIRED" && x.has_main_animation).length,
      framesWithCompositorAnimation: f.filter((x) => x.state !== "STATE_NO_UPDATE_DESIRED" && x.has_compositor_animation).length,
      presentationGaps: gaps.length,
      medianGapMs: round(median(gaps), 2),
      framesOver16_7ms: gaps.filter((g) => g > 20.8).length,
      framesOver33_3ms: gaps.filter((g) => g > 37.5).length,
      framesOver50ms: gaps.filter((g) => g > 54.2).length,
      worstFramesMs: sorted.slice(0, 5).map((g) => round(g, 1)),
    };
  }

  function mainStats(w) {
    const seconds = (w[1] - w[0]) / 1e6;
    const evs = main.filter((e) => inW(e.ts, w));
    const buckets = {};
    const byName = {};
    for (const e of evs) {
      const b = bucketOf(e.name);
      buckets[b] = (buckets[b] ?? 0) + e._self;
      byName[e.name] = (byName[e.name] ?? 0) + e._self;
    }
    const long = tasks.filter((t) => inW(t.ts, w) && t.dur > 50000);
    const n = (name) => evs.filter((e) => e.name === name).length;
    const byUrl = {};
    for (const e of evs) {
      if (e.name !== "FunctionCall" || e._inFn) continue;
      const u = String(e.args?.data?.url ?? "?").replace(/^https?:\/\/[^/]+/, "");
      byUrl[u] = (byUrl[u] ?? 0) + e.dur;
    }
    const styleEls = evs.filter((e) => e.name === "UpdateLayoutTree").map((e) => e.args?.elementCount ?? e.args?.data?.elementCount ?? 0);
    const paints = evs.filter((e) => e.name === "Paint");
    return {
      seconds: round(seconds, 2),
      busyMs: round(tasks.filter((t) => inW(t.ts, w)).reduce((s, t) => s + t.dur, 0) / 1000),
      longTasks: long.length,
      totalBlockingMs: round(long.reduce((s, t) => s + (t.dur - 50000), 0) / 1000),
      longestTaskMs: round(maxOf(long.map((t) => t.dur)) / 1000),
      topLongTasks: [...long].sort((a, b) => b.dur - a.dur).slice(0, 5).map(describeTask),
      selfMsByBucket: Object.fromEntries(Object.entries(buckets).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, round(v / 1000)])),
      scriptMsByUrl: Object.fromEntries(Object.entries(byUrl).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, round(v / 1000)])),
      selfMsTopEvents: Object.fromEntries(Object.entries(byName).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => [k, round(v / 1000)])),
      counts: {
        animationFrameCallbacks: n("FireAnimationFrame"),
        animationFrameCallbacksPerSec: round(n("FireAnimationFrame") / seconds),
        styleRecalcs: styleEls.length,
        styleRecalcElements: styleEls.reduce((s, x) => s + x, 0),
        styleRecalcsOver500Elements: styleEls.filter((x) => x > 500).length,
        layouts: n("Layout"),
        layoutsPerSec: round(n("Layout") / seconds),
        paints: paints.length,
        paintsPerSec: round(paints.length / seconds),
        commits: n("Commit"),
        commitsPerSec: round(n("Commit") / seconds),
        intersectionObserverMs: round(evs.filter((e) => e.name.startsWith("IntersectionObserver")).reduce((s, e) => s + e.dur, 0) / 1000),
      },
    };
  }

  function otherThreads(w) {
    const evs = events.filter((e) => e.pid === mainPid && e.ph === "X" && !(e.tid === mainTid) && inW(e.ts, w));
    const sum = (re) => {
      const l = evs.filter((e) => re.test(e.name));
      return { count: l.length, ms: round(l.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000), maxMs: round(maxOf(l.map((e) => e.dur ?? 0)) / 1000) };
    };
    const decodeMain = main.filter((e) => inW(e.ts, w) && /^(Decode Image|ImageDecodeTask|Decode LazyPixelRef)$/.test(e.name));
    return {
      raster: sum(/^RasterTask$/),
      imageDecodeOffMain: sum(/^(Decode Image|ImageDecodeTask|Decode LazyPixelRef)$/),
      imageDecodeOnMain: { count: decodeMain.length, ms: round(decodeMain.reduce((s, e) => s + e.dur, 0) / 1000) },
    };
  }

  // Composited layers: UpdateLayer runs once per cc layer in each main-thread frame update.
  const updates = main.filter((e) => e.name === "LayerTreeHost::DoUpdateLayers");
  const layerEvents = events.filter((e) => e.name === "UpdateLayer" && e.ph === "X" && e.pid === mainPid).sort((a, b) => a.ts - b.ts);
  function layerStats(w) {
    const ids = new Set();
    let maxPerUpdate = 0;
    let j = 0;
    for (const u of updates.filter((x) => inW(x.ts, w))) {
      while (j < layerEvents.length && layerEvents[j].ts < u.ts) j++;
      let n = 0;
      for (let k = j; k < layerEvents.length && layerEvents[k].ts <= u.ts + u.dur; k++) n++;
      if (n > maxPerUpdate) maxPerUpdate = n;
    }
    for (const e of layerEvents) if (inW(e.ts, w)) ids.add(e.args?.layerId);
    return { distinctLayers: ids.size, maxLayersPerUpdate: maxPerUpdate };
  }

  // Input to presentation latency of scroll updates (EventLatency, renderer compositor).
  const latOpen = new Map();
  const latencies = [];
  for (const e of events) {
    if (e.name !== "EventLatency" || e.pid !== mainPid) continue;
    const key = `${e.tid}:${e.id2?.local ?? e.id}`;
    if (e.ph === "b") latOpen.set(key, { ts: e.ts, type: e.args?.event_latency?.event_type });
    else if (e.ph === "e" && latOpen.has(key)) {
      const o = latOpen.get(key);
      latOpen.delete(key);
      latencies.push({ ts: o.ts, type: o.type, ms: (e.ts - o.ts) / 1000 });
    }
  }
  function latencyStats(w) {
    const out = {};
    for (const type of ["FIRST_GESTURE_SCROLL_UPDATE", "GESTURE_SCROLL_UPDATE", "INERTIAL_GESTURE_SCROLL_UPDATE", "TOUCH_MOVED"]) {
      const l = latencies.filter((x) => x.type === type && inW(x.ts, w)).map((x) => x.ms).sort((a, b) => a - b);
      if (!l.length) continue;
      out[type] = { count: l.length, medianMs: round(median(l)), p95Ms: round(l[Math.floor(l.length * 0.95)]), maxMs: round(l[l.length - 1]) };
    }
    const touch = main.filter((e) => e.name === "EventDispatch" && /^touch/.test(e.args?.data?.type ?? "") && inW(e.ts, w));
    out.touchEventsOnMainThread = { count: touch.length, ms: round(touch.reduce((s, e) => s + e.dur, 0) / 1000), maxMs: round(maxOf(touch.map((e) => e.dur)) / 1000) };
    return out;
  }

  // Animations as DevTools records them ("Animation" async events; compositeFailed = not on the compositor).
  const anims = new Map();
  for (const e of events) {
    if (e.name !== "Animation" || e.pid !== mainPid) continue;
    const id = e.id2?.local ?? e.id2?.global ?? e.id ?? e.args?.data?.id;
    const cur = anims.get(id) ?? { name: undefined, compositeFailed: 0, unsupportedProperties: [], states: [] };
    const d = e.args?.data ?? {};
    if (d.displayName || d.name) cur.name = d.displayName || d.name;
    if (d.nodeName) cur.node = String(d.nodeName).slice(0, 90);
    if (d.compositeFailed) cur.compositeFailed |= d.compositeFailed;
    if (Array.isArray(d.unsupportedProperties)) cur.unsupportedProperties = [...new Set([...cur.unsupportedProperties, ...d.unsupportedProperties])];
    if (d.state) cur.states.push(d.state);
    anims.set(id, cur);
  }
  const animList = [...anims.values()];
  const nonComposited = {};
  for (const a of animList.filter((x) => x.compositeFailed)) {
    const k = `${a.name || "(unnamed)"} [${a.unsupportedProperties.join(",") || `code ${a.compositeFailed}`}] on ${a.node ?? "?"}`;
    nonComposited[k] = (nonComposited[k] ?? 0) + 1;
  }
  const byName = {};
  for (const a of animList) {
    const k = a.name || "(motion / unnamed)";
    byName[k] = (byName[k] ?? 0) + 1;
  }

  const windows = {};
  for (const [k, w] of Object.entries(W)) windows[k] = { frames: frameStats(w), main: mainStats(w), threads: otherThreads(w), layers: layerStats(w), input: latencyStats(w) };
  return {
    windows,
    animations: { total: animList.length, nonCompositedCount: animList.filter((a) => a.compositeFailed).length, nonComposited, byName },
    marksFound: Object.keys(marks),
  };
}

function invalidationSummary(events) {
  const by = {};
  for (const e of events) {
    if (!/InvalidationTracking$/.test(e.name)) continue;
    const d = e.args?.data ?? {};
    const k = [e.name.replace("InvalidationTracking", ""), d.nodeName, d.reason, d.changedClass ? `class:${d.changedClass}` : null, d.changedAttribute ? `attr:${d.changedAttribute}` : null, d.changedPseudo ? `pseudo:${d.changedPseudo}` : null]
      .filter(Boolean)
      .join(" | ");
    by[k] = (by[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 25));
}

// ---------- what-if experiments (measurement only: the app is not changed) ----------
const cssInit = (css) => `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(${JSON.stringify(css)});
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})();`;
const EXPERIMENTS = {
  // Lenis adds touchstart/touchmove/wheel listeners on window with passive: false.
  "passive-touch": `(() => {
    const add = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (/^(touchstart|touchmove|wheel)$/.test(type)) opts = { ...(typeof opts === "object" && opts ? opts : { capture: !!opts }), passive: true };
      return add.call(this, type, fn, opts);
    };
  })();`,
  // Lenis's own window listeners (scroll, touch, wheel) never attach; the header's scroll listener stays.
  // On a touch screen Lenis does nothing visible (syncTouch: false), so this is "no Lenis on phones".
  "no-lenis-listeners": `(() => {
    const add = EventTarget.prototype.addEventListener;
    const lenis = /_resetVelocityTimeout|lastDelta|touchStart|wheelMultiplier/;
    EventTarget.prototype.addEventListener = function (type, fn, opts) {
      if (this === window && /^(scroll|touchstart|touchmove|touchend|wheel)$/.test(type) && lenis.test(String(fn))) return;
      return add.call(this, type, fn, opts);
    };
  })();`,
  // Every Tailwind animate-* class (pulse, bounce, ripple, scan, pulse-dot, spin, marquee, flow, shimmer, twinkle).
  "no-infinite-css": cssInit('[class*="animate-"] { animation: none !important; }'),
  // TextReveal leaves will-change: transform on every word.
  "no-will-change": cssInit(".will-change-transform { will-change: auto !important; }"),
  "no-backdrop-blur": cssInit("* { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }"),
  "no-box-shadow": cssInit("* { box-shadow: none !important; }"),
  // Skip rendering of phone previews while they are off-screen.
  "previews-content-visibility": cssInit('[class*="aspect-[9/19.2]"] > div { content-visibility: auto; }'),
  // After the fixes: the phone previews rendered all the time again (to weigh content-visibility on its own).
  "previews-always-rendered": cssInit('[class*="aspect-[9/19.2]"] > div { content-visibility: visible !important; }'),
};
EXPERIMENTS.all = [EXPERIMENTS["passive-touch"], cssInit('[class*="animate-"] { animation: none !important; } .will-change-transform { will-change: auto !important; } * { backdrop-filter: none !important; } [class*="aspect-[9/19.2]"] > div { content-visibility: auto; }')].join("\n");
// ---------- one timed run ----------
async function metrics(cdp) {
  const { metrics: m } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(m.map((x) => [x.name, x.value]));
}

async function timedRun(browser, base, pagePath, cpu, run, traceDir, variant = null) {
  const ctx = await browser.newContext(DEVICE);
  await ctx.addInitScript(initScript);
  if (variant) await ctx.addInitScript(variant.init);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await browser.startTracing(page, { categories: TRACE_CATEGORIES });
  const t0 = Date.now();
  await page.goto(base + pagePath, { waitUntil: "load" });
  await page.waitForLoadState("networkidle").catch(() => {});
  const loadMs = Date.now() - t0;
  const pIdleTop = await mark(page, "dtt:idle-top-start");
  await sleep(2000);
  const before = await metrics(cdp);
  const pScroll = await mark(page, "dtt:scroll-start");
  const ts = Date.now();
  const scrolled = await scrollToBottom(page, cdp);
  const scrollMs = Date.now() - ts;
  const pEnd = await mark(page, "dtt:scroll-end");
  const after = await metrics(cdp);
  await sleep(2000);
  const pIdleEnd = await mark(page, "dtt:idle-bottom-end");
  const dtt = await page.evaluate(() => window.__dtt);
  const buf = await browser.stopTracing();
  await ctx.close();
  const file = path.join(traceDir, `${variant ? `exp-${variant.name}-` : ""}${slugOf(pagePath)}-cpu${cpu}-run${run}.json.gz`);
  writeFileSync(file, zlib.gzipSync(buf));
  const parsed = JSON.parse(buf.toString("utf8"));
  const analysis = analyseTrace(parsed.traceEvents ?? parsed);

  const pw = { load: [0, pIdleTop], idleTop: [pIdleTop, pScroll], scroll: [pScroll, pEnd], idleBottom: [pEnd, pIdleEnd] };
  const loaf = {};
  for (const [k, [a, b]] of Object.entries(pw)) {
    const l = dtt.loaf.filter((x) => x.start >= a && x.start < b);
    const scripts = {};
    for (const x of l) for (const s of x.scripts) {
      const key = `${s.invokerType}: ${s.invoker} @ ${String(s.sourceURL ?? "").replace(/^https?:\/\/[^/]+/, "")}${s.sourceFunctionName ? ` ${s.sourceFunctionName}` : ""}`;
      scripts[key] = (scripts[key] ?? 0) + s.duration;
    }
    loaf[k] = {
      count: l.length,
      blockingMs: round(l.reduce((s, x) => s + x.blocking, 0)),
      longestMs: round(maxOf(l.map((x) => x.duration))),
      topScriptsMs: Object.fromEntries(Object.entries(scripts).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([x, y]) => [x, round(y)])),
    };
  }
  const cls = round(dtt.shifts.filter((s) => !s.recent).reduce((s, x) => s + x.value, 0), 4);
  const shiftSources = [...new Set(dtt.shifts.flatMap((s) => s.sources))].slice(0, 10);
  const mem = (m) => ({
    jsHeapUsedMB: round(m.JSHeapUsedSize / 1048576, 1),
    jsHeapTotalMB: round(m.JSHeapTotalSize / 1048576, 1),
    nodes: m.Nodes,
    layoutObjects: m.LayoutObjects,
    jsEventListeners: m.JSEventListeners,
    layoutCount: m.LayoutCount,
    recalcStyleCount: m.RecalcStyleCount,
  });
  return {
    page: pagePath,
    cpu,
    run,
    variant: variant?.name ?? null,
    trace: path.basename(file),
    loadToNetworkIdleMs: loadMs,
    scrollWallMs: scrollMs,
    scroll: scrolled,
    cls,
    layoutShiftsAll: round(dtt.shifts.reduce((s, x) => s + x.value, 0), 4),
    shiftSources,
    memory: { atScrollStart: mem(before), atScrollEnd: mem(after) },
    loaf,
    ...analysis,
  };
}

function summarise(runs) {
  const out = {};
  for (const r of runs) {
    out[r.page] ??= {};
    out[r.page][r.cpu] ??= [];
    out[r.page][r.cpu].push(r);
  }
  const s = {};
  for (const [p, byCpu] of Object.entries(out)) {
    s[p] = {};
    for (const [cpu, rs] of Object.entries(byCpu)) {
      const m = (f) => round(median(rs.map(f)), 2);
      const sc = (r) => r.windows.scroll;
      s[p][cpu] = {
        runs: rs.length,
        scroll: {
          droppedShare: m((r) => sc(r).frames.droppedShare),
          partialShare: m((r) => sc(r).frames.partialShare),
          notFullyPresentedShare: m((r) => sc(r).frames.notFullyPresentedShare),
          framesWanted: m((r) => sc(r).frames.framesWanted),
          framesOver16_7ms: m((r) => sc(r).frames.framesOver16_7ms),
          framesOver33_3ms: m((r) => sc(r).frames.framesOver33_3ms),
          worstFrameMs: m((r) => sc(r).frames.worstFramesMs[0] ?? 0),
          worstFramesMsPerRun: rs.map((r) => sc(r).frames.worstFramesMs),
          checkerboarded: m((r) => sc(r).frames.checkerboarded),
          longTasks: m((r) => sc(r).main.longTasks),
          totalBlockingMs: m((r) => sc(r).main.totalBlockingMs),
          longestTaskMs: m((r) => sc(r).main.longestTaskMs),
          mainBusyMs: m((r) => sc(r).main.busyMs),
          seconds: m((r) => sc(r).main.seconds),
          loafCount: m((r) => r.loaf.scroll.count),
          loafBlockingMs: m((r) => r.loaf.scroll.blockingMs),
          paintsPerSec: m((r) => sc(r).main.counts.paintsPerSec),
          rafPerSec: m((r) => sc(r).main.counts.animationFrameCallbacksPerSec),
          rasterMs: m((r) => sc(r).threads.raster.ms),
          distinctLayers: m((r) => sc(r).layers.distinctLayers),
          maxLayersPerUpdate: m((r) => sc(r).layers.maxLayersPerUpdate),
          fingerScrollLatencyMedianMs: m((r) => sc(r).input.GESTURE_SCROLL_UPDATE?.medianMs),
          fingerScrollLatencyP95Ms: m((r) => sc(r).input.GESTURE_SCROLL_UPDATE?.p95Ms),
          flingScrollLatencyP95Ms: m((r) => sc(r).input.INERTIAL_GESTURE_SCROLL_UPDATE?.p95Ms),
          touchEventsOnMainMs: m((r) => sc(r).input.touchEventsOnMainThread.ms),
          flickSendMedianMs: m((r) => r.scroll.flickSendMedianMs),
          flickSendMaxMs: m((r) => r.scroll.flickSendMaxMs),
          flickAckMedianMs: m((r) => r.scroll.flickAckMedianMs),
          flickAckMaxMs: m((r) => r.scroll.flickAckMaxMs),
          styleRecalcsPerSec: m((r) => sc(r).main.counts.styleRecalcs / sc(r).main.seconds),
          commitsPerSec: m((r) => sc(r).main.counts.commitsPerSec),
          imageDecodeMs: m((r) => sc(r).threads.imageDecodeOffMain.ms + sc(r).threads.imageDecodeOnMain.ms),
        },
        load: {
          longTasks: m((r) => r.windows.load.main.longTasks),
          totalBlockingMs: m((r) => r.windows.load.main.totalBlockingMs),
          longestTaskMs: m((r) => r.windows.load.main.longestTaskMs),
          droppedShare: m((r) => r.windows.load.frames.droppedShare),
        },
        idle: {
          top: { paintsPerSec: m((r) => r.windows.idleTop.main.counts.paintsPerSec), rafPerSec: m((r) => r.windows.idleTop.main.counts.animationFrameCallbacksPerSec), commitsPerSec: m((r) => r.windows.idleTop.main.counts.commitsPerSec), busyMs: m((r) => r.windows.idleTop.main.busyMs) },
          bottom: { paintsPerSec: m((r) => r.windows.idleBottom.main.counts.paintsPerSec), rafPerSec: m((r) => r.windows.idleBottom.main.counts.animationFrameCallbacksPerSec), commitsPerSec: m((r) => r.windows.idleBottom.main.counts.commitsPerSec), busyMs: m((r) => r.windows.idleBottom.main.busyMs) },
        },
        cls: m((r) => r.cls),
        jsHeapUsedMBAtEnd: m((r) => r.memory.atScrollEnd.jsHeapUsedMB),
        nodesAtEnd: m((r) => r.memory.atScrollEnd.nodes),
        nonCompositedAnimations: m((r) => r.animations.nonCompositedCount),
      };
    }
  }
  return s;
}

// ---------- evidence pass ----------
function sampleAnimations() {
  const vh = innerHeight;
  const res = { running: 0, infinite: 0, infiniteOffscreen: 0, byName: {} };
  for (const a of document.getAnimations()) {
    if (a.playState !== "running") continue;
    res.running++;
    const t = a.effect?.target;
    const timing = a.effect?.getComputedTiming?.() ?? {};
    const inf = timing.iterations === Infinity;
    const r = t?.getBoundingClientRect?.();
    const off = !r || r.bottom < 0 || r.top > vh || (r.width === 0 && r.height === 0);
    if (inf) {
      res.infinite++;
      if (off) res.infiniteOffscreen++;
    }
    const name = a.animationName || (a.transitionProperty ? `transition:${a.transitionProperty}` : "WAAPI");
    const k = `${name}${inf ? " (infinite)" : ""}`;
    res.byName[k] ??= { running: 0, offscreen: 0 };
    res.byName[k].running++;
    if (off) res.byName[k].offscreen++;
  }
  return res;
}

function domFacts() {
  const frames = [...document.querySelectorAll('[class*="aspect-[9/19.2]"]')];
  const vh = innerHeight;
  const imgs = [...document.images].map((i) => {
    const r = i.getBoundingClientRect();
    const res = performance.getEntriesByName(i.currentSrc)[0];
    return {
      src: (i.currentSrc || i.src).replace(/^https?:\/\/[^/]+/, ""),
      natural: `${i.naturalWidth}x${i.naturalHeight}`,
      shownCss: `${Math.round(r.width)}x${Math.round(r.height)}`,
      oversize: r.width ? Math.round((100 * i.naturalWidth) / (r.width * devicePixelRatio)) / 100 : null,
      loading: i.loading,
      decoding: i.decoding,
      fetchpriority: i.fetchPriority,
      bytes: res?.encodedBodySize ?? null,
      inPreview: !!i.closest('[class*="aspect-[9/19.2]"]'),
    };
  });
  const scripts = performance.getEntriesByType("resource").filter((e) => e.initiatorType === "script" || /\.js(\?|$)/.test(e.name));
  const all = document.getElementsByTagName("*").length;
  const inFrames = frames.reduce((s, f) => s + f.getElementsByTagName("*").length, 0);
  const willChange = [...document.querySelectorAll("*")].filter((e) => {
    const w = getComputedStyle(e).willChange;
    return w && w !== "auto";
  });
  const blur = [...document.querySelectorAll("*")].filter((e) => {
    const cs = getComputedStyle(e);
    return (cs.backdropFilter && cs.backdropFilter !== "none") || (cs.filter && cs.filter.includes("blur"));
  });
  return {
    elements: all,
    phoneFrames: frames.length,
    elementsInsidePhoneFrames: inFrames,
    phoneFramesInFirstViewport: frames.filter((f) => f.getBoundingClientRect().top < vh).length,
    templateRoots: document.querySelectorAll(".tpl").length,
    willChangeElements: willChange.length,
    stickyOrFixed: [...document.querySelectorAll("*")].filter((e) => /^(sticky|fixed)$/.test(getComputedStyle(e).position)).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)}`).slice(0, 8),
    largeShadows: [...document.querySelectorAll("*")].filter((e) => /\d{2,}px/.test(getComputedStyle(e).boxShadow)).length,
    willChangeSample: [...new Set(willChange.map((e) => `${e.tagName.toLowerCase()} ${getComputedStyle(e).willChange}`))].slice(0, 6),
    blurElements: blur.map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 80)}`).slice(0, 10),
    images: imgs,
    imageCount: imgs.length,
    imageBytes: imgs.reduce((s, i) => s + (i.bytes ?? 0), 0),
    scripts: {
      count: scripts.length,
      transferBytes: scripts.reduce((s, e) => s + e.transferSize, 0),
      encodedBytes: scripts.reduce((s, e) => s + e.encodedBodySize, 0),
      decodedBytes: scripts.reduce((s, e) => s + e.decodedBodySize, 0),
    },
    scrollHeight: document.documentElement.scrollHeight,
  };
}

async function listeners(cdp) {
  const out = [];
  const types = /^(scroll|wheel|mousewheel|touchstart|touchmove|touchend|pointermove|pointerdown|resize)$/;
  for (const expr of ["window", "document", "document.documentElement", "document.body"]) {
    const { result } = await cdp.send("Runtime.evaluate", { expression: expr, objectGroup: "dtt" });
    const { listeners: ls } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId, depth: 0 });
    for (const l of ls) {
      if (!types.test(l.type)) continue;
      out.push({ on: expr, type: l.type, passive: l.passive, once: l.once, handler: String(l.handler?.description ?? "").replace(/\s+/g, " ").slice(0, 140) });
    }
  }
  await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "dtt" });
  return out;
}

async function evidenceRun(browser, base, pagePath, traceDir) {
  const ctx = await browser.newContext(DEVICE);
  await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  await browser.startTracing(page, { categories: EVIDENCE_CATEGORIES });
  await page.goto(base + pagePath, { waitUntil: "load" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await sleep(2000);
  const result = { page: pagePath, atTop: {}, samples: [] };
  result.atTop.animations = await page.evaluate(sampleAnimations);
  result.atTop.dom = await page.evaluate(domFacts);
  result.listeners = await listeners(cdp);
  let mid = false;
  const scrolled = await scrollToBottom(page, cdp, async (n, s) => {
    const a = await page.evaluate(sampleAnimations);
    result.samples.push({ flick: n, y: s.y, running: a.running, infinite: a.infinite, infiniteOffscreen: a.infiniteOffscreen });
    if (!mid && s.y > s.max / 2) {
      mid = true;
      result.atMiddle = { animations: a };
    }
  });
  await sleep(1000);
  result.atBottom = { animations: await page.evaluate(sampleAnimations), dom: await page.evaluate(domFacts) };
  result.scroll = scrolled;
  const cov = await page.coverage.stopJSCoverage();
  const buf = await browser.stopTracing();
  const file = path.join(traceDir, `evidence-${slugOf(pagePath)}-cpu4.json.gz`);
  writeFileSync(file, zlib.gzipSync(buf));
  const parsed = JSON.parse(buf.toString("utf8"));
  result.trace = path.basename(file);
  result.invalidations = invalidationSummary(parsed.traceEvents ?? parsed);
  let total = 0;
  let used = 0;
  const perScript = [];
  for (const entry of cov) {
    if (!entry.source || !/\/_next\//.test(entry.url)) continue;
    const bytes = new Uint8Array(entry.source.length);
    for (const fn of entry.functions) for (const r of fn.ranges) bytes.fill(r.count > 0 ? 1 : 0, r.startOffset, r.endOffset);
    const u = bytes.reduce((s, b) => s + b, 0);
    total += bytes.length;
    used += u;
    perScript.push({ url: entry.url.replace(/^https?:\/\/[^/]+/, ""), kb: round(bytes.length / 1024), usedPct: round((100 * u) / bytes.length) });
  }
  result.jsCoverage = { totalKB: round(total / 1024), usedKB: round(used / 1024), unusedPct: round(100 - (100 * used) / total), largest: perScript.sort((a, b) => b.kb - a.kb).slice(0, 8) };
  await ctx.close();
  return result;
}

// ---------- screenshots ----------
async function screenshots(browser, base, pages, dir) {
  const shots = [];
  const sizes = [
    { width: 390, ctx: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: DEVICE.userAgent } },
    { width: 1440, ctx: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  ];
  for (const p of pages) {
    for (const s of sizes) {
      const ctx = await browser.newContext({ ...s.ctx, reducedMotion: "no-preference", locale: "en-IN" });
      const page = await ctx.newPage();
      await page.goto(base + p, { waitUntil: "load" });
      await page.waitForLoadState("networkidle").catch(() => {});
      // Bring every section into view once so the reveal animations (whileInView, once) have run.
      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < h; y += 400) {
        await page.evaluate((v) => window.scrollTo(0, v), y);
        await sleep(120);
      }
      await sleep(1500);
      await page.evaluate(() => window.scrollTo(0, 0));
      // A full-page capture keeps the viewport where it is, so content-visibility: auto still skips the phone
      // screens outside it and they come out blank. Draw everything for the picture (no effect before the
      // smooth-mobile fixes, which added content-visibility).
      await page.evaluate(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync("* { content-visibility: visible !important; }");
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      });
      await sleep(800);
      const file = path.join(dir, `${slugOf(p)}-${s.width}.png`);
      await page.screenshot({ path: file, fullPage: true, animations: "disabled", caret: "hide" });
      shots.push(file);
      await ctx.close();
    }
  }
  return shots;
}

// ---------- Lighthouse ----------
/** Runs a shell command without blocking the event loop (the compressing proxy lives in this process). */
function run(cmd, env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { shell: true, cwd: WEB_DIR, env, stdio: "ignore" });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function lighthouse(base, pages, runs, dir, chromePath) {
  const res = {};
  for (const p of pages) {
    const reports = [];
    for (let i = 1; i <= runs; i++) {
      const file = path.join(dir, `${slugOf(p)}-run${i}.json`);
      const cmd = `npx -y ${LIGHTHOUSE} "${base + p}" --output=json --output-path="${file}" --only-categories=performance,accessibility,best-practices,seo --chrome-flags="--headless=new --no-first-run --no-default-browser-check" --quiet`;
      const status = await run(cmd, { ...process.env, CHROME_PATH: chromePath }, 300000);
      if (status !== 0) {
        reports.push({ run: i, error: `exit ${status}` });
        continue;
      }
      const lhr = JSON.parse(readFileSafe(file));
      const a = (id) => lhr.audits[id];
      reports.push({
        run: i,
        scores: Object.fromEntries(Object.entries(lhr.categories).map(([k, c]) => [k, Math.round(c.score * 100)])),
        cls: round(a("cumulative-layout-shift").numericValue, 4),
        tbtMs: Math.round(a("total-blocking-time").numericValue),
        lcpMs: Math.round(a("largest-contentful-paint").numericValue),
        fcpMs: Math.round(a("first-contentful-paint").numericValue),
        speedIndexMs: Math.round(a("speed-index").numericValue),
        mainThreadMs: Math.round(a("mainthread-work-breakdown")?.numericValue ?? NaN),
        bootupMs: Math.round(a("bootup-time")?.numericValue ?? NaN),
        totalBytes: Math.round(a("total-byte-weight")?.numericValue ?? NaN),
        domSize: Math.round(a("dom-size")?.numericValue ?? a("dom-size-insight")?.numericValue ?? NaN),
        nonCompositedAnimations: a("non-composited-animations")?.details?.items?.length ?? null,
        unusedJsBytes: Math.round(a("unused-javascript")?.details?.overallSavingsBytes ?? NaN),
        lighthouseVersion: lhr.lighthouseVersion,
      });
    }
    const ok = reports.filter((r) => !r.error);
    const m = (f) => median(ok.map(f));
    res[p] = {
      runs: reports,
      median: ok.length
        ? {
            performance: m((r) => r.scores.performance),
            accessibility: m((r) => r.scores.accessibility),
            bestPractices: m((r) => r.scores["best-practices"]),
            seo: m((r) => r.scores.seo),
            cls: m((r) => r.cls),
            tbtMs: m((r) => r.tbtMs),
            lcpMs: m((r) => r.lcpMs),
            fcpMs: m((r) => r.fcpMs),
            speedIndexMs: m((r) => r.speedIndexMs),
          }
        : null,
    };
  }
  return res;
}
function readFileSafe(f) {
  return readFileSync(f, "utf8").replace(/^\uFEFF/, "");
}

// ---------- main ----------
async function main() {
  const o = options();
  const traceDir = path.join(o.out, "traces", o.label);
  const shotDir = path.join(o.out, "screenshots", o.label);
  const lhDir = path.join(traceDir, "lighthouse");
  for (const d of [traceDir, shotDir, lhDir]) mkdirSync(d, { recursive: true });
  const next = o.serve ? await startNext(o.upstream) : null;
  const proxy = await startProxy(o.upstream, o.proxyPort);
  const base = `http://127.0.0.1:${o.proxyPort}`;
  const browser = await chromium.launch({ channel: "chromium", headless: true, args: CHROME_ARGS });
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: WEB_DIR, encoding: "utf8" }).stdout.trim();
  const result = {
    meta: {
      label: o.label,
      date: new Date().toISOString(),
      gitHead: git,
      command: `node --max-old-space-size=8192 scripts/perf/scroll-smoothness.mjs ${process.argv.slice(2).join(" ")}`,
      browser: `Chromium ${browser.version()} (Playwright, channel "chromium" = new headless), flags ${CHROME_ARGS.join(" ")} (60 Hz software compositing)`,
      host: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), platform: `${os.platform()} ${os.release()}` },
      serving: `next start (production build) on ${o.upstream}, behind an in-process proxy on ${base} that compresses text with brotli 5 / gzip 5 like nginx`,
      device: DEVICE,
      cpuThrottling: o.cpu,
      network: "not throttled (localhost)",
      touchScroll: `${FLICK.distance} px flicks at x=${FLICK.x}, from y=${FLICK.y}, ${FLICK.moves} touchMove events ${FLICK.moveMs} ms apart (Input.dispatchTouchEvent, browser timestamps, sent at that pace without waiting for answers), released so the browser flings; next flick once scrollY is unchanged for 120 ms (at most ${FLICK.settleMs} ms); until the bottom`,
      windows: "load (navigation to network idle), idleTop (2 s), scroll (first flick to bottom), idleBottom (2 s)",
      runsPerConfig: o.runs,
      definitions: {
        droppedShare: "PipelineReporter frames (renderer compositor, one per frame sequence) in STATE_DROPPED / frames that wanted an update (presented all + partial + dropped), %",
        partialShare: "frames in STATE_PRESENTED_PARTIAL (compositor scrolled, main-thread update missed) / frames that wanted an update, %",
        framesOver16_7ms: "gaps between consecutive presented frames (no idle frame between) longer than one 60 Hz frame (counted as > 20.8 ms, so at least one vsync was missed); framesOver33_3ms: > 37.5 ms (two or more missed)",
        worstFramesMs: "the 5 longest such gaps",
        longTasks: "RunTask on the renderer main thread longer than 50 ms; totalBlockingMs = sum of (duration - 50 ms)",
      },
    },
  };
  try {
    if (o.steps.includes("timed")) {
      result.timed = [];
      for (const p of o.pages)
        for (const cpu of o.cpu)
          for (let run = 1; run <= o.runs; run++) {
            log(`timed ${p} cpu ${cpu}x run ${run}`);
            result.timed.push(await timedRun(browser, base, p, cpu, run, traceDir));
          }
      result.summary = summarise(result.timed);
    }
    if (o.steps.includes("experiments")) {
      result.experiments = { cpu: o.experimentCpu, runsPerPage: o.experimentRuns, definitions: EXPERIMENTS, variants: {} };
      for (const name of o.experiments ?? Object.keys(EXPERIMENTS)) {
        const runs = [];
        for (const p of o.pages)
          for (let run = 1; run <= o.experimentRuns; run++) {
            log(`experiment ${name} ${p} cpu ${o.experimentCpu}x run ${run}`);
            runs.push(await timedRun(browser, base, p, o.experimentCpu, run, traceDir, { name, init: EXPERIMENTS[name] }));
          }
        result.experiments.variants[name] = summarise(runs);
      }
    }
    if (o.steps.includes("evidence")) {
      result.evidence = {};
      for (const p of o.pages) {
        log(`evidence ${p}`);
        result.evidence[p] = await evidenceRun(browser, base, p, traceDir);
      }
    }
    if (o.steps.includes("screenshots")) {
      log("screenshots");
      result.screenshots = await screenshots(browser, base, o.pages, shotDir);
    }
    if (o.steps.includes("lighthouse")) {
      log("lighthouse");
      result.lighthouse = await lighthouse(base, o.pages, o.lighthouseRuns, lhDir, chromium.executablePath());
    }
  } finally {
    await browser.close();
    proxy.close();
    if (next) next.kill();
  }
  writeFileSync(o.json, JSON.stringify(result, null, 2), "utf8");
  log(`wrote ${o.json}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
