import express from "express";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { fal } from "@fal-ai/client";
import ffmpegPath from "ffmpeg-static";
import ffmpeg from "fluent-ffmpeg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const PUBLIC_DIR = path.join(__dirname, "public");
const MODEL = process.env.FAL_MODEL_ID || "lightricks/ltx-2.5/text-to-video/fast";
fs.mkdirSync(DATA_DIR, { recursive: true });
ffmpeg.setFfmpegPath(ffmpegPath);
app.use(express.json({ limit: "1mb" }));
app.use(express.static(PUBLIC_DIR));
app.use("/generated", express.static(DATA_DIR, { maxAge: "1d" }));

const jobs = new Map();
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
function safePrompt(s) { return String(s || "").trim().slice(0, 4000); }
function writeConcatList(files, listPath) {
  const quote = p => "file '" + p.replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(listPath, files.map(quote).join("\n"));
}
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const { spawn } = awaitImportSpawn;
    const child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", d => err += d.toString());
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(err.slice(-1800) || `ffmpeg exited ${code}`)));
  });
}
const awaitImportSpawn = await import("node:child_process");

async function makeJob(job) {
  const dir = path.join(DATA_DIR, job.id);
  fs.mkdirSync(dir, { recursive: true });
  const maxClipDuration = ["1440p", "2160p"].includes(job.resolution) ? 10 : 20;
  const chunks = Math.ceil(job.duration / maxClipDuration);
  const clips = [];
  try {
    for (let i = 0; i < chunks; i++) {
      job.completed = i;
      job.message = `Generating clip ${i + 1} of ${chunks} with AI...`;
      const thisDuration = Math.min(maxClipDuration, job.duration - i * maxClipDuration);
      // LTX-2.5 supports 6, 8, 10, ... 20 second clips.
      const allowed = [6,8,10,12,14,16,18,20];
      const clipDuration = allowed.reduce((best, n) => Math.abs(n-thisDuration)<Math.abs(best-thisDuration)?n:best, 6);
      const scenePrompt = chunks > 1
        ? `${job.prompt}. This is continuous scene ${i+1} of ${chunks}; maintain the same subjects, location, visual style, lighting and cinematic continuity. Create a natural continuation with coherent motion.`
        : job.prompt;
      const result = await fal.subscribe(MODEL, {
        input: {
          prompt: scenePrompt,
          duration: String(clipDuration),
          resolution: job.resolution,
          aspect_ratio: job.aspect_ratio,
          fps: 25,
          generate_audio: job.generate_audio
        },
        logs: false
      });
      const videoUrl = result?.data?.video?.url;
      if (!videoUrl) throw new Error("The AI provider returned no video URL.");
      const response = await fetch(videoUrl);
      if (!response.ok) throw new Error(`Could not download generated clip (${response.status}).`);
      const buffer = Buffer.from(await response.arrayBuffer());
      const clipPath = path.join(dir, `clip-${i}.mp4`);
      fs.writeFileSync(clipPath, buffer);
      clips.push(clipPath);
      job.completed = i + 1;
      job.progress = (i + 1) / (chunks + 1);
      job.message = `Generated clip ${i + 1} of ${chunks}.`;
    }
    let output = clips[0];
    if (clips.length > 1) {
      job.message = "Joining your clips into one MP4...";
      const list = path.join(dir, "clips.txt");
      writeConcatList(clips, list);
      output = path.join(dir, "final-video.mp4");
      // Re-encode to ensure consistent dimensions/codecs across generated clips.
      await runFfmpeg(["-y", "-f", "concat", "-safe", "0", "-i", list, "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output]);
    } else {
      output = path.join(dir, "final-video.mp4");
      fs.copyFileSync(clips[0], output);
    }
    job.status = "completed";
    job.progress = 1;
    job.videoUrl = `/generated/${job.id}/final-video.mp4`;
    job.message = "Your MP4 video is ready.";
  } catch (e) {
    job.status = "failed";
    job.error = e?.message || "Unknown generation error";
    job.message = "Video generation failed.";
  }
}

app.get("/api/health", (_req, res) => res.json({ ok: true, model: MODEL, configured: Boolean(process.env.FAL_KEY) }));
app.post("/api/generate", async (req, res) => {
  if (!process.env.FAL_KEY) return res.status(503).json({ error: "The website needs a fal.ai API key. Add FAL_KEY in your hosting provider's environment variables." });
  const prompt = safePrompt(req.body?.prompt);
  if (!prompt) return res.status(400).json({ error: "Please enter a video prompt." });
  const duration = clamp(Number(req.body?.duration) || 10, 6, 300);
  const resolution = ["720p","1080p","1440p","2160p"].includes(req.body?.resolution) ? req.body.resolution : "1080p";
  const aspect_ratio = ["9:16","16:9"].includes(req.body?.aspect_ratio) ? req.body.aspect_ratio : "9:16";
  const job = { id: randomUUID(), prompt, duration, resolution, aspect_ratio, generate_audio: req.body?.generate_audio !== false, status: "processing", progress: 0.02, completed: 0, total: Math.ceil(duration / ((resolution === "1440p" || resolution === "2160p") ? 10 : 20)), message: "Queued for AI generation." };
  jobs.set(job.id, job);
  // Server-side key only; never sent to the browser.
  fal.config({ credentials: process.env.FAL_KEY });
  makeJob(job);
  res.status(202).json({ jobId: job.id, status: job.status });
});
app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "Job not found. If the server restarted, its in-memory job list was cleared." });
  res.json({ status: job.status, progress: job.progress, completed: job.completed, total: job.total, message: job.message, videoUrl: job.videoUrl, error: job.error });
});
app.get("*", (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "index.html")));
app.listen(PORT, () => console.log(`AI Video Studio listening on ${PORT}`));
