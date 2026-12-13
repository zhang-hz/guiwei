import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(process.cwd(), "perf-logs");
let files;
try {
  files = (await readdir(dir))
    .filter((file) => file.endsWith(".jsonl") && !file.startsWith("_"))
    .sort();
} catch {
  console.log("没有 perf-logs 目录或还没有数据。");
  process.exit(0);
}

const sessions = new Map();

function ensure(sessionId, record) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      sessionId,
      ip: record.ip,
      ua: record.ua,
      session: null,
      routes: new Set(),
      samples: [],
      events: 0,
      lastAt: record.receivedAt,
    });
  }
  const session = sessions.get(sessionId);
  session.lastAt = record.receivedAt;
  session.events += 1;
  return session;
}

for (const file of files) {
  const text = await readFile(path.join(dir, file), "utf8");
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const event = record.event ?? {};
    const sessionId = record.sessionId ?? event.sessionId ?? "unknown";
    const session = ensure(sessionId, record);
    if (event.kind === "session") session.session = event;
    if (event.kind === "route") session.routes.add(event.route);
    if (event.kind === "sample") session.samples.push(event);
  }
}

function average(values) {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

const rows = [...sessions.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
console.log(`perf 文件：${files.join(", ")}`);
console.log(`会话数：${rows.length}\n`);

for (const session of rows) {
  const env = session.session?.env ?? {};
  const samples = session.samples;
  const fps = samples.map((sample) => sample.fps).filter((value) => typeof value === "number");
  const frames = samples.map((sample) => sample.avgFrameMs).filter((value) => typeof value === "number");
  const p95 = samples.map((sample) => sample.p95FrameMs).filter((value) => typeof value === "number");
  const longTasks = samples.reduce(
    (sum, sample) => sum + (sample.longTasks?.count ?? 0),
    0,
  );
  const inputMax = Math.max(0, ...samples.map((sample) => sample.inputMaxMs ?? 0));
  const cls = Math.max(0, ...samples.map((sample) => sample.cls ?? 0));
  const threeFpsFromSamples = [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (!previous.three || !current.three) continue;
    const dt = new Date(current.at).getTime() - new Date(previous.at).getTime();
    const df = current.three.frames - previous.three.frames;
    if (dt > 0 && df > 0) threeFpsFromSamples.push((df * 1000) / dt);
  }
  const latestThreeSample = [...samples].reverse().find((sample) => sample.three) ?? null;
  const latestThree = latestThreeSample?.three ?? null;
  console.log(`# ${session.sessionId}`);
  console.log(`  UA: ${env.ua ?? session.ua}`);
  console.log(
    `  设备: ${env.device ?? "?"} · DPR ${env.dpr ?? "?"} · 视口 ${(env.viewport ?? []).join("×")} · 屏幕 ${(env.screen ?? []).join("×")} · CPU ${env.hardwareConcurrency ?? "?"} · WebGPU ${env.webgpu ?? "?"}`,
  );
  console.log(`  IP: ${session.ip} · 事件 ${session.events} · 样本 ${samples.length}`);
  if (samples.length > 0) {
    console.log(
      `  FPS 平均/最低: ${average(fps)} / ${fps.length ? Math.min(...fps) : 0} · 平均帧 ${average(frames)}ms · p95 帧 ${p95.length ? Math.max(...p95) : 0}ms`,
    );
    console.log(
      `  长任务 ${longTasks} · 输入延迟最大 ${inputMax}ms · CLS ${cls} · 路由 ${[...session.routes].join(", ")}`,
    );
  }
  if (latestThree) {
    const reported3dFps =
      latestThreeSample?.threeFps ?? (threeFpsFromSamples.length
        ? Math.round((threeFpsFromSamples.reduce((a, b) => a + b, 0) / threeFpsFromSamples.length) * 10) / 10
        : null);
    console.log(
      `  3D: ${latestThree.calls} calls · ${latestThree.meshes} meshes · ${latestThree.triangles} tris · DPR ${latestThree.dpr} · AA ${latestThree.antialias} · 阴影 ${latestThree.shadows} · 实际 ${reported3dFps ?? "?"}fps · 首帧 ${latestThreeSample?.threeFirstFrameMs ?? latestThree.firstFrameMs ?? "?"}ms · ${latestThree.renderer}`,
    );
  }
  console.log("");
}
