// Equity Research Task-Choice Study — server
// Serves the participant app, proxies Claude (key stays server-side), logs every
// event/AI exchange, records each participant's planned task queue + per-task
// submissions + survey, and lets an admin set each session's AI/no-AI condition.

import express from "express";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

// ---- minimal .env loader (no dependency) ----
const __dirname = path.dirname(fileURLToPath(import.meta.url));
function loadEnv() {
  const p = path.join(__dirname, ".env");
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    // Fill from .env when the variable is unset OR present-but-empty in the
    // ambient environment (an empty ambient var must not silently win).
    if (m && !process.env[m[1]]) {
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
        v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  }
}
loadEnv();

const PORT = parseInt(process.env.PORT || "3000", 10);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "change-me-to-a-long-random-string";
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "";
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5-20250929";
const ANTHROPIC_MAX_TOKENS = parseInt(process.env.ANTHROPIC_MAX_TOKENS || "1024", 10);
const FORCE_CONDITION = (process.env.FORCE_CONDITION || "").trim(); // "", "ai", or "noai"
// Fixed participant links per arm: https://<site>/?g=<code>. Codes are server-side only (override with env vars).
const LINK_CODES = {
  [(process.env.LINK_CODE_AI || "a8fdda5").trim()]: "ai",
  [(process.env.LINK_CODE_NOAI || "n8eb51d").trim()]: "noai"
};
// DEMO ONLY: when ALLOW_DEMO_CONDITION=1, a link with ?demo=ai or ?demo=noai picks the condition.
// Leave unset for the real study so participants cannot choose their condition.
const ALLOW_DEMO_CONDITION = ["1", "true", "yes", "on"].includes((process.env.ALLOW_DEMO_CONDITION || "").trim().toLowerCase());

const DATA_DIR = path.join(__dirname, "data");
const ASSIGN_FILE = path.join(DATA_DIR, "_assignments.json");
const CONTROL_FILE = path.join(DATA_DIR, "_control.json");
fs.mkdirSync(DATA_DIR, { recursive: true });

// STUDY_CONFIG selects the study file. Default: the two-round within-subject design.
// Set STUDY_CONFIG=study.config.json to run the original between-subjects study.
const CONFIG_FILE = (process.env.STUDY_CONFIG || "study.within.config.json").trim();
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, CONFIG_FILE), "utf8"));
const WITHIN = CONFIG.design === "within";
const N_ROUNDS = WITHIN ? (CONFIG.roundsCount || 2) : 1;
const STOCKS = JSON.parse(fs.readFileSync(path.join(__dirname, "stocks.json"), "utf8"));
// Server-only answer key (analyst-consensus based) for immediate scoring. Never sent to participants.
let ANSWERS = { easy: {}, hard: {} };
try { ANSWERS = JSON.parse(fs.readFileSync(path.join(__dirname, "answers.json"), "utf8")); } catch { console.warn("answers.json not found: tasks will not be scored"); }
function scoreSession(rec) {
  const pm = CONFIG.payment;
  const penFor = (type) => (type === "hard" ? (pm.wrongPenaltyHard ?? pm.wrongPenalty) : (pm.wrongPenaltyEasy ?? pm.wrongPenalty)) || 0;
  const plan = (rec.plan && rec.plan.length) ? rec.plan : (rec.rounds || []);
  let points = 0, nCorrect = 0, nWrong = 0, nUnfinished = 0;
  const perTask = plan.map((p, i) => {
    const sub = (rec.submissions || []).find((s) => s.index === i && !s.auto && s.decision);
    const pay = p.type === "hard" ? pm.easyCorrect * pm.hardMultiplier : pm.easyCorrect;
    const pen = penFor(p.type);
    if (!sub) { nUnfinished++; points -= pen; return { index: i, type: p.type, stimulusId: p.stimulusId, outcome: "unfinished", delta: -pen }; }
    const key = p.type === "hard" ? ANSWERS.hard[p.stimulusId] : ANSWERS.easy[p.stimulusId];
    const ok = key ? String(sub.decision) === String(key.correct) : null;
    if (ok === true) { nCorrect++; points += pay; } else { nWrong++; points -= pen; }
    return { index: i, type: p.type, stimulusId: p.stimulusId, decision: sub.decision, correctAnswer: key ? key.correct : null, outcome: ok ? "correct" : "wrong", delta: ok ? pay : -pen };
  });
  const rawPoints = points;
  let rounds = null;
  if (rec.design === "within" && Array.isArray(rec.roundsW)) {
    // each round is scored on its own and floored at 0; the total is the sum of the round totals
    rounds = rec.roundsW.map((rw) => {
      const tasks = perTask.filter((t) => rw.plan && t.index >= rw.startIndex && t.index < rw.startIndex + rw.plan.length);
      const raw = tasks.reduce((n, t) => n + t.delta, 0);
      return { round: rw.round, ai: rw.ai, rawPoints: raw, points: pm.floorAtZero !== false ? Math.max(0, raw) : raw,
        nCorrect: tasks.filter((t) => t.outcome === "correct").length, nWrong: tasks.filter((t) => t.outcome === "wrong").length,
        nUnfinished: tasks.filter((t) => t.outcome === "unfinished").length, planned: !!rw.plan };
    });
    points = rounds.reduce((n, r) => n + r.points, 0);
  } else if (pm.floorAtZero !== false) points = Math.max(0, points);
  return { points, rawPoints, nCorrect, nWrong, nUnfinished, perTask, rounds, bonusIfSelectedUSD: +(points * (pm.pointValue || 0)).toFixed(2), scoredAt: Date.now() };
}

// stimulus lookup by id
const STIM = new Map();
STOCKS.easy.forEach((s) => STIM.set(s.id, { type: "easy", data: s }));
STOCKS.hard.forEach((s) => STIM.set(s.id, { type: "hard", data: s }));

const app = express();
app.use(express.json({ limit: "2mb" }));

// ---------- per-session write serialization (avoids lost updates) ----------
const chains = new Map();
function withSession(sessionId, fn) {
  const prev = chains.get(sessionId) || Promise.resolve();
  const next = prev.then(fn, fn);
  chains.set(sessionId, next.catch(() => {}));
  return next;
}
function sessionPath(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("bad session id");
  return path.join(DATA_DIR, id + ".json");
}
async function readSession(id) { return JSON.parse(await fsp.readFile(sessionPath(id), "utf8")); }
async function writeSession(rec) { await fsp.writeFile(sessionPath(rec.sessionId), JSON.stringify(rec, null, 2)); }
async function appendEvent(sessionId, type, payload) {
  return withSession(sessionId, async () => {
    const rec = await readSession(sessionId);
    rec.events.push({ t: Date.now(), type, payload: payload ?? null });
    rec.updatedAt = Date.now();
    await writeSession(rec);
    return rec;
  });
}

// ---------- admin control (per-session condition) ----------
async function readControl() {
  try { return JSON.parse(await fsp.readFile(CONTROL_FILE, "utf8")); }
  catch { return { mode: "auto", sticky: "auto", oneShot: null, pidMap: {} }; }
}
async function writeControl(c) { await fsp.writeFile(CONTROL_FILE, JSON.stringify(c, null, 2)); }

async function balanced() {
  let a = { ai: 0, noai: 0 };
  try { a = JSON.parse(await fsp.readFile(ASSIGN_FILE, "utf8")); } catch {}
  let cond;
  if (a.ai < a.noai) cond = "ai";
  else if (a.noai < a.ai) cond = "noai";
  else cond = Math.random() < 0.5 ? "ai" : "noai";
  a[cond] = (a[cond] || 0) + 1;
  await fsp.writeFile(ASSIGN_FILE, JSON.stringify(a, null, 2));
  return cond;
}

// within design: balance the AI order (ai_first / noai_first) across participants
async function balancedOrder() {
  let a = {};
  try { a = JSON.parse(await fsp.readFile(ASSIGN_FILE, "utf8")); } catch {}
  const x = a.ai_first || 0, y = a.noai_first || 0;
  const order = x < y ? "ai_first" : y < x ? "noai_first" : (Math.random() < 0.5 ? "ai_first" : "noai_first");
  a[order] = (a[order] || 0) + 1;
  await fsp.writeFile(ASSIGN_FILE, JSON.stringify(a, null, 2));
  return order;
}

// Precedence: env FORCE_CONDITION > pid map > one-shot (consumed) > sticky > balanced
async function assignCondition(pid) {
  if (FORCE_CONDITION === "ai" || FORCE_CONDITION === "noai") return { condition: FORCE_CONDITION, via: "env" };
  const c = await readControl();
  if (pid && c.pidMap && (c.pidMap[pid] === "ai" || c.pidMap[pid] === "noai"))
    return { condition: c.pidMap[pid], via: "pidMap" };
  if (c.oneShot === "ai" || c.oneShot === "noai") {
    const cond = c.oneShot; c.oneShot = null; await writeControl(c);
    return { condition: cond, via: "oneShot" };
  }
  if (c.sticky === "ai" || c.sticky === "noai") return { condition: c.sticky, via: "sticky" };
  return { condition: await balanced(), via: "balanced" };
}

function resolvedConfig(condition) {
  const c = JSON.parse(JSON.stringify(CONFIG));
  const note = condition === "within" ? (c.instructions.aiNoteWithin || c.instructions.aiNoteAI) : condition === "ai" ? c.instructions.aiNoteAI : c.instructions.aiNoteNoAI;
  const src = c.choiceMode === "queue" ? c.instructions.bodyQueue : c.instructions.bodyRounds;
  c.instructions.body = (src || []).map((b) => (b === "AI_NOTE" ? note : b));
  delete c.instructions.bodyRounds;
  delete c.instructions.bodyQueue;
  delete c.instructions.aiNoteAI;
  delete c.instructions.aiNoteNoAI;
  delete c.instructions.aiNoteWithin;
  // strip AI-only survey items in the no-AI condition
  if (condition !== "ai" && condition !== "within" && c.survey && Array.isArray(c.survey.questions))
    c.survey.questions = c.survey.questions.filter((q) => !q.aiOnly);
  c.hasAI = condition === "ai";
  return c;
}

// Per-session random order of the stimulus pools (seeded by sessionId, so it is reproducible).
function seededShuffle(arr, seedStr) {
  let h = 2166136261; for (const ch of seedStr) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let st = h >>> 0;
  const rnd = () => { st = (st + 0x6D2B79F5) | 0; let t = Math.imul(st ^ (st >>> 15), 1 | st); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ================= participant API =================

app.post("/api/session", async (req, res) => {
  try {
    const pid = (req.body && req.body.pid ? String(req.body.pid) : "").slice(0, 200);
    const demo = req.body && req.body.demo ? String(req.body.demo) : "";
    const linkCode = req.body && req.body.g ? String(req.body.g).trim().slice(0, 64) : "";
    let order = null;
    if (WITHIN) {
      // AI order: demo link (?demo=ai_first / ?demo=noai_first) if enabled, else FORCE_ORDER, else balanced random
      const forced = (process.env.FORCE_ORDER || "").trim();
      order = (ALLOW_DEMO_CONDITION && (demo === "ai_first" || demo === "noai_first")) ? demo
        : (forced === "ai_first" || forced === "noai_first") ? forced : await balancedOrder();
    }
    const asg = WITHIN ? { condition: "within", via: (ALLOW_DEMO_CONDITION && demo === order) ? "demo" : "balanced" }
      : (linkCode && LINK_CODES[linkCode])
      ? { condition: LINK_CODES[linkCode], via: "link" }
      : (ALLOW_DEMO_CONDITION && (demo === "ai" || demo === "noai"))
        ? { condition: demo, via: "demo" }
        : await assignCondition(pid || null);
    const sessionId = crypto.randomUUID();
    const poolEasy = seededShuffle(STOCKS.easy, sessionId + "-easy");
    const poolHard = seededShuffle(STOCKS.hard, sessionId + "-hard");
    const rec = {
      sessionId, pid: pid || null,
      condition: asg.condition, assignedVia: asg.via,
      createdAt: Date.now(), updatedAt: Date.now(),
      consent: null,
      comprehension: { attempts: 0, passed: false },
      plan: null, rounds: [], startedAt: null,
      submissions: [], survey: null, presurvey: null, beliefs: null,
      finishedAt: null, completionCode: null,
      events: [{ t: Date.now(), type: "session_created", payload: { condition: asg.condition, via: asg.via, pid: pid || null } }],
      aiMessages: [],
      ...(WITHIN ? { design: "within", order, currentRound: 0,
        roundsW: Array.from({ length: N_ROUNDS }, (_, k) => ({ round: k + 1, ai: order === "ai_first" ? k === 0 : k === 1, plan: null, startIndex: null })) } : {}),
      poolOrder: { easy: poolEasy.map((x) => x.id), hard: poolHard.map((x) => x.id) },
      meta: { userAgent: (req.headers["user-agent"] || "").slice(0, 400) }
    };
    await writeSession(rec);
    res.json({
      sessionId,
      condition: asg.condition,
      design: WITHIN ? "within" : "between",
      rounds: WITHIN ? Array.from({ length: N_ROUNDS }, (_, k) => ({ round: k + 1, ai: order === "ai_first" ? k === 0 : k === 1 })) : null,
      demo: asg.via === "demo",
      demoRequestedButDisabled: !ALLOW_DEMO_CONDITION && !!(req.body && req.body.demo),
      config: resolvedConfig(asg.condition),
      pool: { easy: poolEasy, hard: poolHard },
      examples: STOCKS.example || null
    });
  } catch (e) {
    console.error("session error", e);
    res.status(500).json({ error: "could not create session" });
  }
});

app.post("/api/consent", async (req, res) => {
  const { sessionId, agreed } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      rec.consent = { agreed: !!agreed, at: Date.now() };
      rec.events.push({ t: Date.now(), type: "consent", payload: { agreed: !!agreed } });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

// comprehension attempt (records each attempt + whether passed)
app.post("/api/comprehension", async (req, res) => {
  const { sessionId, correctCount, total, passed, answers } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      rec.comprehension.attempts += 1;
      if (passed) rec.comprehension.passed = true;
      rec.events.push({ t: Date.now(), type: "comprehension_attempt", payload: { correctCount, total, passed: !!passed, attempt: rec.comprehension.attempts, answers: Array.isArray(answers) ? answers.slice(0, 20) : null } });
      if (rec.comprehension.attempts === 1) rec.comprehension.firstCorrect = Number(correctCount) || 0;
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

// commit the planned queue and start the timed session
app.post("/api/plan", async (req, res) => {
  const { sessionId, plan, plannedCount, countHistory, round } = req.body || {};
  if (!sessionId || !Array.isArray(plan) || !plan.length) return res.status(400).json({ error: "plan required" });
  const max = CONFIG.maxTasks || 4;
  const clean = plan.slice(0, max)
    .filter((p) => p && (p.type === "easy" || p.type === "hard") && STIM.has(p.stimulusId) && STIM.get(p.stimulusId).type === p.type)
    .map((p) => ({ type: p.type, stimulusId: p.stimulusId }));
  if (!clean.length) return res.status(400).json({ error: "invalid plan" });
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.design === "within") {
        const rw = rec.roundsW[(Number(round) || 1) - 1];
        if (!rw || rw.plan) return; // unknown or already committed round
        rec.plan = rec.plan || [];
        rw.plan = clean; rw.startIndex = rec.plan.length; rw.plannedCount = Number(plannedCount) || clean.length;
        rw.countHistory = Array.isArray(countHistory) ? countHistory.slice(0, 50).map((c) => ({ n: Number(c && c.n) || null, t: Number(c && c.t) || null })) : [];
        rw.startedAt = Date.now();
        rec.plan = rec.plan.concat(clean);
        rec.currentRound = rw.round;
        if (!rec.startedAt) rec.startedAt = Date.now();
        rec.events.push({ t: Date.now(), type: "plan_committed", payload: { round: rw.round, ai: rw.ai, plan: clean, n: clean.length, startIndex: rw.startIndex } });
        rec.events.push({ t: Date.now(), type: "round_start", payload: { round: rw.round, ai: rw.ai, durationSeconds: CONFIG.durationSeconds } });
        await writeSession(rec);
        return;
      }
      if (rec.plan) return; // already committed
      rec.plan = clean;
      rec.plannedCount = Number(plannedCount) || clean.length;
      rec.countHistory = Array.isArray(countHistory) ? countHistory.slice(0, 50).map((c) => ({ n: Number(c && c.n) || null, t: Number(c && c.t) || null })) : [];
      rec.startedAt = Date.now();
      rec.events.push({ t: Date.now(), type: "plan_committed", payload: { plan: clean, n: clean.length } });
      rec.events.push({ t: Date.now(), type: "session_start", payload: { durationSeconds: CONFIG.durationSeconds } });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

// rounds mode: start the timed session
app.post("/api/session_start", async (req, res) => {
  const { sessionId } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.startedAt) return; // already started
      rec.startedAt = Date.now();
      rec.events.push({ t: Date.now(), type: "session_start", payload: { durationSeconds: CONFIG.durationSeconds, mode: "rounds" } });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

// rounds mode: record the participant's choice for a round (before the task is revealed)
app.post("/api/round_choice", async (req, res) => {
  const { sessionId, index, type, stimulusId } = req.body || {};
  if (!sessionId || index == null || !(type === "easy" || type === "hard"))
    return res.status(400).json({ error: "sessionId, index, valid type required" });
  if (!stimulusId || !STIM.has(stimulusId) || STIM.get(stimulusId).type !== type)
    return res.status(400).json({ error: "invalid stimulus for type" });
  const max = CONFIG.maxRounds || CONFIG.maxTasks || 6;
  if (Number(index) >= max) return res.status(400).json({ error: "exceeds max rounds" });
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.rounds.some((r) => r.index === Number(index))) return; // idempotent per round
      rec.rounds.push({ index: Number(index), type, stimulusId, at: Date.now() });
      rec.events.push({ t: Date.now(), type: "round_choice", payload: { index: Number(index), type, stimulusId } });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/event", async (req, res) => {
  const { sessionId, type, payload } = req.body || {};
  if (!sessionId || !type) return res.status(400).json({ error: "sessionId and type required" });
  try { await appendEvent(sessionId, String(type).slice(0, 60), payload); res.json({ ok: true }); }
  catch { res.status(400).json({ error: "bad session" }); }
});

// per-task submission
app.post("/api/task_submit", async (req, res) => {
  const { sessionId, index, type, stimulusId, decision, rationale, auto } = req.body || {};
  if (!sessionId || index == null || !type) return res.status(400).json({ error: "sessionId, index, type required" });
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.submissions.some((s) => s.index === index)) return; // idempotent per slot
      rec.submissions.push({
        index: Number(index), type: String(type),
        stimulusId: stimulusId || null,
        decision: decision != null ? String(decision).slice(0, 200) : null,
        rationale: rationale != null ? String(rationale).slice(0, 20000) : null,
        pay: type === "hard" ? (CONFIG.payment.easyCorrect * CONFIG.payment.hardMultiplier) : CONFIG.payment.easyCorrect,
        at: Date.now(), auto: !!auto
      });
      rec.events.push({ t: Date.now(), type: "task_submitted", payload: { index: Number(index), type, stimulusId: stimulusId || null, auto: !!auto } });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/prediction", async (req, res) => {
  const { sessionId, predictedPoints, maxPoints, round } = req.body || {};
  const v = Number(predictedPoints);
  if (!Number.isFinite(v)) return res.status(400).json({ error: "prediction required" });
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.design === "within") {
        const rw = rec.roundsW[(Number(round) || 1) - 1];
        if (rw && !rw.prediction) {
          rw.prediction = { predictedPoints: v, maxPoints: Number(maxPoints) || null, at: Date.now() };
          rw.workStartedAt = Date.now();
          rec.events.push({ t: Date.now(), type: "prediction_submitted", payload: { round: rw.round, predictedPoints: v, maxPoints: Number(maxPoints) || null } });
          await writeSession(rec);
        }
        return;
      }
      if (!rec.prediction) {
        rec.prediction = { predictedPoints: v, maxPoints: Number(maxPoints) || null, at: Date.now() };
        rec.workStartedAt = Date.now();
        rec.events.push({ t: Date.now(), type: "prediction_submitted", payload: { predictedPoints: v, maxPoints: Number(maxPoints) || null } });
        await writeSession(rec);
      }
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/presurvey", async (req, res) => {
  const { sessionId, answers } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (!rec.presurvey) {
        rec.presurvey = { answers: answers || {}, at: Date.now() };
        rec.events.push({ t: Date.now(), type: "presurvey_submitted", payload: null });
        await writeSession(rec);
      }
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/beliefs", async (req, res) => {
  const { sessionId, answers, round } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (rec.design === "within") {
        const rw = rec.roundsW[(Number(round) || 1) - 1];
        if (rw && !rw.beliefs) {
          rw.beliefs = { answers: answers || {}, at: Date.now() };
          rec.events.push({ t: Date.now(), type: "beliefs_submitted", payload: { round: rw.round, answers: answers || {} } });
          await writeSession(rec);
        }
        return;
      }
      if (!rec.beliefs) {
        rec.beliefs = { answers: answers || {}, at: Date.now() };
        rec.events.push({ t: Date.now(), type: "beliefs_submitted", payload: answers || {} });
        await writeSession(rec);
      }
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/survey", async (req, res) => {
  const { sessionId, answers } = req.body || {};
  try {
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      rec.survey = { answers: answers || {}, at: Date.now() };
      rec.events.push({ t: Date.now(), type: "survey_submitted", payload: null });
      await writeSession(rec);
    });
    res.json({ ok: true });
  } catch { res.status(400).json({ error: "bad session" }); }
});

app.post("/api/finish", async (req, res) => {
  const { sessionId, reason } = req.body || {};
  try {
    let code, score = null;
    await withSession(sessionId, async () => {
      const rec = await readSession(sessionId);
      if (!rec.completionCode) rec.completionCode = "EQ-" + crypto.randomBytes(3).toString("hex").toUpperCase();
      code = rec.completionCode;
      if (!rec.finishedAt) rec.finishedAt = Date.now();
      if (!rec.score) {
        rec.score = scoreSession(rec);
        // payment lottery: drawn once, immediately, server-side
        rec.score.selectedForPayment = Math.random() < (CONFIG.payment.paymentProbability || 0);
        rec.score.bonusUSD = rec.score.selectedForPayment ? rec.score.bonusIfSelectedUSD : 0;
      }
      score = rec.score;
      rec.events.push({ t: Date.now(), type: "finish", payload: { reason: reason || null } });
      await writeSession(rec);
    });
    res.json({ ok: true, completionCode: code, score: score ? { points: score.points, nCorrect: score.nCorrect, nWrong: score.nWrong, nUnfinished: score.nUnfinished, selectedForPayment: score.selectedForPayment, bonusUSD: score.bonusUSD } : null });
  } catch { res.status(400).json({ error: "bad session" }); }
});

// Admin: test the Claude connection (open /api/ai_check?token=ADMIN_TOKEN in a browser)
app.get("/api/ai_check", async (req, res) => {
  if ((req.query.token || "") !== ADMIN_TOKEN) return res.status(401).json({ error: "unauthorized" });
  if (!ANTHROPIC_API_KEY) return res.json({ ok: false, problem: "ANTHROPIC_API_KEY is not set on the server" });
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: 5, messages: [{ role: "user", content: "Say OK" }] })
    });
    const data = await r.json().catch(() => ({}));
    res.json({ ok: r.ok, httpStatus: r.status, model: ANTHROPIC_MODEL, keyPrefix: ANTHROPIC_API_KEY.slice(0, 10) + "…",
               error: r.ok ? null : (data && data.error ? data.error : data) });
  } catch (e) { res.json({ ok: false, model: ANTHROPIC_MODEL, problem: "network error: " + String(e && e.message || e) }); }
});

// Claude proxy (AI condition only). Needs current task's stimulus for context.
app.post("/api/chat", async (req, res) => {
  const { sessionId, messages, taskType, stimulusId } = req.body || {};
  if (!sessionId || !Array.isArray(messages)) return res.status(400).json({ error: "sessionId and messages required" });
  let rec;
  try { rec = await readSession(sessionId); } catch { return res.status(400).json({ error: "bad session" }); }
  // AI is available in the AI condition (between design), or in the AI round of the within design
  const aiRound = rec.design === "within" ? (rec.roundsW || []).find((rw) => rw.ai && rw.plan && rw.plan.some((p) => p.stimulusId === stimulusId)) : null;
  if (rec.design === "within" ? !aiRound : rec.condition !== "ai") return res.status(403).json({ error: "AI not available in this round" });
  if (!ANTHROPIC_API_KEY) return res.status(500).json({ error: "Server is missing ANTHROPIC_API_KEY. Set it in .env." });

  const clean = messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-30).map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!clean.length || clean[clean.length - 1].role !== "user")
    return res.status(400).json({ error: "last message must be from user" });

  let context = "";
  if (stimulusId && STIM.has(stimulusId)) {
    const s = STIM.get(stimulusId);
    context = "\n\nThe participant is currently working on a " + (s.type === "hard" ? "CHOOSE-ONE-OF-THREE" : "SINGLE-STOCK") +
      " task with this data:\n" + JSON.stringify(s.data);
  }
  const system = CONFIG.assistant.systemPrompt + context;

  const started = Date.now();
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: ANTHROPIC_MODEL, max_tokens: ANTHROPIC_MAX_TOKENS, system, messages: clean })
    });
    const data = await r.json();
    const latencyMs = Date.now() - started;
    if (!r.ok) {
      await withSession(sessionId, async () => {
        const rr = await readSession(sessionId);
        rr.events.push({ t: Date.now(), type: "ai_error", payload: { status: r.status, error: data } });
        console.error("AI error", r.status, JSON.stringify(data).slice(0, 600));
        await writeSession(rr);
      });
      return res.status(502).json({ error: "AI request failed", detail: data && data.error ? data.error.message : null });
    }
    const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    const userTurn = clean[clean.length - 1].content;
    await withSession(sessionId, async () => {
      const rr = await readSession(sessionId);
      rr.aiMessages.push(
        { t: started, role: "user", content: userTurn, taskType: taskType || null, stimulusId: stimulusId || null, round: aiRound ? aiRound.round : null },
        { t: Date.now(), role: "assistant", content: text, latencyMs, usage: data.usage || null, model: data.model || ANTHROPIC_MODEL }
      );
      rr.events.push({ t: Date.now(), type: "ai_exchange", payload: { latencyMs, usage: data.usage || null, stimulusId: stimulusId || null } });
      await writeSession(rr);
    });
    res.json({ text });
  } catch (e) {
    console.error("chat error", e);
    res.status(502).json({ error: "AI request failed", detail: String(e && e.message || e).slice(0, 300) });
  }
});

// ================= admin API =================
function checkToken(req, res) {
  const t = req.query.token || req.headers["x-admin-token"] || (req.body && req.body.token);
  if (t !== ADMIN_TOKEN) { res.status(401).json({ error: "unauthorized" }); return false; }
  return true;
}

app.get("/api/admin/control", async (req, res) => {
  if (!checkToken(req, res)) return;
  res.json(await readControl());
});
app.post("/api/admin/control", async (req, res) => {
  if (!checkToken(req, res)) return;
  const cur = await readControl();
  const b = req.body || {};
  if (b.sticky === "auto" || b.sticky === "ai" || b.sticky === "noai") cur.sticky = b.sticky;
  if (b.oneShot === null || b.oneShot === "ai" || b.oneShot === "noai") cur.oneShot = b.oneShot;
  if (b.pidMap && typeof b.pidMap === "object") {
    const clean = {};
    for (const k of Object.keys(b.pidMap)) {
      const v = b.pidMap[k];
      if ((v === "ai" || v === "noai") && k) clean[String(k).slice(0, 200)] = v;
    }
    cur.pidMap = clean;
  }
  await writeControl(cur);
  res.json(cur);
});

async function loadAllSessions() {
  const files = (await fsp.readdir(DATA_DIR)).filter((f) => f.endsWith(".json") && !f.startsWith("_"));
  const out = [];
  for (const f of files) { try { out.push(JSON.parse(await fsp.readFile(path.join(DATA_DIR, f), "utf8"))); } catch {} }
  out.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

app.get("/api/export.json", async (req, res) => { if (!checkToken(req, res)) return; res.json(await loadAllSessions()); });

function csvCell(v) { if (v == null) return ""; return '"' + String(v).replace(/"/g, '""') + '"'; }

function summaryRow(r) {
  const plan = (r.plan && r.plan.length) ? r.plan : (r.rounds || []);
  const pE = plan.filter((p) => p.type === "easy").length;
  const pH = plan.filter((p) => p.type === "hard").length;
  const subs = r.submissions || [];
  const cE = subs.filter((s) => s.type === "easy").length;
  const cH = subs.filter((s) => s.type === "hard").length;
  const easyPay = CONFIG.payment.easyCorrect, hardPay = easyPay * CONFIG.payment.hardMultiplier;
  const ans = (r.survey && r.survey.answers) || {};
  return {
    sessionId: r.sessionId, pid: r.pid, condition: r.condition, assignedVia: r.assignedVia,
    consent: r.consent ? r.consent.agreed : "",
    comprehensionAttempts: r.comprehension ? r.comprehension.attempts : "",
    comprehensionPassed: r.comprehension ? r.comprehension.passed : "",
    comprehensionFirstCorrect: (r.comprehension && r.comprehension.firstCorrect != null) ? r.comprehension.firstCorrect : "",
    createdAt: new Date(r.createdAt).toISOString(),
    plannedN: plan.length, plannedEasy: pE, plannedHard: pH,
    countFirstChoice: (r.countHistory && r.countHistory.length) ? r.countHistory[0].n : "",
    countChanges: (r.countHistory && r.countHistory.length) ? r.countHistory.length - 1 : "",
    plannedHardShare: plan.length ? +(pH / plan.length).toFixed(3) : "",
    plannedSequence: plan.map((p) => (p.type === "hard" ? "B" : "A")).join("-"),
    maxPotentialPay: pE * easyPay + pH * hardPay,
    predictedPoints: r.prediction ? r.prediction.predictedPoints : "",
    predictedShareOfMax: (r.prediction && r.prediction.maxPoints) ? +(r.prediction.predictedPoints / r.prediction.maxPoints).toFixed(3) : "",
    workStartedAt: r.workStartedAt ? new Date(r.workStartedAt).toISOString() : "",
    completedN: subs.length, completedEasy: cE, completedHard: cH,
    firstTaskType: plan.length ? plan[0].type : "",
    aiExchanges: r.events.filter((e) => e.type === "ai_exchange").length,
    startedAt: r.startedAt ? new Date(r.startedAt).toISOString() : "",
    finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : "",
    sessionDurationMs: r.startedAt && r.finishedAt ? r.finishedAt - r.startedAt : "",
    ...Object.fromEntries(((CONFIG.presurvey && CONFIG.presurvey.questions) || []).filter((q) => q.type !== "text")
      .map((q) => ["pre_" + q.id, (r.presurvey && r.presurvey.answers && r.presurvey.answers[q.id] != null) ? r.presurvey.answers[q.id] : ""])),
    ...Object.fromEntries(((CONFIG.beliefs && CONFIG.beliefs.questions) || [])
      .map((q) => ["belief_" + q.id, (r.beliefs && r.beliefs.answers && r.beliefs.answers[q.id] != null) ? r.beliefs.answers[q.id] : ""])),
    ...Object.fromEntries(((CONFIG.survey && CONFIG.survey.questions) || []).filter((q) => q.type !== "text")
      .map((q) => ["post_" + q.id, ans[q.id] ?? ""])),
    pointsEarned: r.score ? r.score.points : "", pointsRaw: r.score ? r.score.rawPoints : "",
    nCorrect: r.score ? r.score.nCorrect : "", nWrong: r.score ? r.score.nWrong : "", nUnfinished: r.score ? r.score.nUnfinished : "",
    selectedForPayment: r.score ? r.score.selectedForPayment : "", bonusEUR: r.score ? r.score.bonusUSD : "",
    completionCode: r.completionCode || "",
    ...(WITHIN ? withinCols(r) : {})
  };
}
// within design: one block of columns per round (r1_..., r2_...)
function withinCols(r) {
  const out = { design: r.design || "between", order: r.order || "" };
  const easyPay = CONFIG.payment.easyCorrect, hardPay = easyPay * CONFIG.payment.hardMultiplier;
  const scored = r.score || (r.design === "within" && r.finishedAt ? scoreSession(r) : null);
  for (let k = 0; k < N_ROUNDS; k++) {
    const rw = (r.roundsW || [])[k] || {}, pre = "r" + (k + 1) + "_";
    const plan = rw.plan || [];
    const nB = plan.filter((p) => p.type === "hard").length, nA = plan.length - nB;
    const sc = scored && scored.rounds ? scored.rounds[k] : null;
    const idx = new Set(plan.map((_, i) => rw.startIndex + i));
    const stims = new Set(plan.map((p) => p.stimulusId));
    Object.assign(out, {
      [pre + "ai"]: rw.ai == null ? "" : (rw.ai ? 1 : 0),
      [pre + "plannedN"]: plan.length || "", [pre + "plannedHard"]: plan.length ? nB : "",
      [pre + "plannedHardShare"]: plan.length ? +(nB / plan.length).toFixed(3) : "",
      [pre + "plannedSequence"]: plan.map((p) => (p.type === "hard" ? "B" : "A")).join("-"),
      [pre + "maxPotentialPay"]: plan.length ? nA * easyPay + nB * hardPay : "",
      [pre + "predictedPoints"]: rw.prediction ? rw.prediction.predictedPoints : "",
      [pre + "predictedShareOfMax"]: (rw.prediction && rw.prediction.maxPoints) ? +(rw.prediction.predictedPoints / rw.prediction.maxPoints).toFixed(3) : "",
      ...Object.fromEntries(((CONFIG.beliefs && CONFIG.beliefs.questions) || []).map((q) => [pre + "belief_" + q.id, (rw.beliefs && rw.beliefs.answers && rw.beliefs.answers[q.id] != null) ? rw.beliefs.answers[q.id] : ""])),
      [pre + "completedN"]: (r.submissions || []).filter((s) => idx.has(s.index) && !s.auto).length,
      [pre + "aiQuestions"]: (r.aiMessages || []).filter((m) => m.role === "user" && stims.has(m.stimulusId)).length,
      [pre + "points"]: sc ? sc.points : "", [pre + "pointsRaw"]: sc ? sc.rawPoints : "",
      [pre + "nCorrect"]: sc ? sc.nCorrect : "", [pre + "nWrong"]: sc ? sc.nWrong : "", [pre + "nUnfinished"]: sc ? sc.nUnfinished : ""
    });
  }
  return out;
}
function roundOf(r, index) {
  const rw = (r.roundsW || []).find((x) => x.plan && index >= x.startIndex && index < x.startIndex + x.plan.length);
  return rw || null;
}

app.get("/api/export.csv", async (req, res) => {
  if (!checkToken(req, res)) return;
  const rows = (await loadAllSessions()).map(summaryRow);
  const header = rows.length ? Object.keys(rows[0]) : Object.keys(summaryRow({ events: [], plan: [], submissions: [], comprehension: {}, createdAt: Date.now() }));
  const lines = [header.join(",")];
  for (const r of rows) lines.push(header.map((h) => csvCell(r[h])).join(","));
  res.setHeader("content-type", "text/csv");
  res.setHeader("content-disposition", 'attachment; filename="equity_study_summary.csv"');
  res.send(lines.join("\n"));
});

const chosenOf = (r) => ((r.plan && r.plan.length) ? r.plan : (r.rounds || []));
// ---------- per-task and AI-chat exports (one row per task / per AI message) ----------
function personCols(r) {
  const a = (r.presurvey && r.presurvey.answers) || {};
  return { sessionId: r.sessionId, name: a.name || "", email: a.email || "", section: a.section || "", condition: r.condition, assignedVia: r.assignedVia || "" };
}
const iso = (t) => (t ? new Date(t).toISOString() : "");
function sendCsv(res, rows, filename, header) {
  const h = rows.length ? Object.keys(rows[0]) : header;
  const lines = [h.join(",")];
  for (const r of rows) lines.push(h.map((k) => csvCell(r[k])).join(","));
  res.setHeader("content-type", "text/csv");
  res.setHeader("content-disposition", 'attachment; filename="' + filename + '"');
  res.send(lines.join("\n"));
}
app.get("/api/export_tasks.csv", async (req, res) => {
  if (!checkToken(req, res)) return;
  const out = [];
  for (const r of await loadAllSessions()) {
    const plan = chosenOf(r);
    if (!plan.length) continue;
    const scored = r.score || (r.finishedAt ? scoreSession(r) : null);
    const starts = {};
    (r.events || []).forEach((e) => { if (e.type === "task_started" && e.payload && starts[e.payload.index] == null) starts[e.payload.index] = e.t; });
    plan.forEach((p, i) => {
      const sub = (r.submissions || []).find((s) => s.index === i);
      const pt = scored && scored.perTask ? scored.perTask.find((x) => x.index === i) : null;
      const key = p.type === "hard" ? ANSWERS.hard[p.stimulusId] : ANSWERS.easy[p.stimulusId];
      const t0 = starts[i], t1 = sub ? sub.at : null;
      const aiN = (r.aiMessages || []).filter((m) => m.role === "user" && m.stimulusId === p.stimulusId).length;
      const label = (d) => (p.type === "easy" ? (d === "BUY" ? "BUY" : d === "SELL" ? "HOLD/SELL" : (d || "")) : (d || ""));
      const rw = roundOf(r, i);
      out.push({
        ...personCols(r),
        ...(WITHIN ? { order: r.order || "", round: rw ? rw.round : "", aiAvailable: rw ? (rw.ai ? 1 : 0) : "", taskInRound: rw ? i - rw.startIndex + 1 : "" } : {}),
        taskNumber: i + 1, taskType: p.type === "hard" ? "B" : "A", stimulusId: p.stimulusId,
        companiesShown: p.type === "hard" ? ((STIM.get(p.stimulusId) || {}).data || { companies: [] }).companies.map((c) => c.ticker).join(" | ") : ((STIM.get(p.stimulusId) || {}).data || {}).ticker || "",
        decision: sub && !sub.auto ? label(sub.decision) : "",
        reason: sub && !sub.auto ? (sub.rationale || "") : "",
        correctAnswer: key ? label(key.correct) : "",
        outcome: pt ? pt.outcome : (sub && !sub.auto ? "submitted (not yet scored)" : (r.finishedAt ? "unfinished" : "not reached")),
        points: pt ? pt.delta : "",
        aiQuestionsDuringTask: (r.condition === "ai" || (rw && rw.ai)) ? aiN : "",
        startedAt: iso(t0), submittedAt: iso(t1),
        secondsOnTask: t0 && t1 ? Math.round((t1 - t0) / 1000) : "",
        autoSubmittedAtTimeout: sub ? !!sub.auto : ""
      });
    });
  }
  sendCsv(res, out, "equity_study_tasks.csv", ["sessionId","name","email","section","condition","assignedVia","taskNumber","taskType","stimulusId","companiesShown","decision","reason","correctAnswer","outcome","points","aiQuestionsDuringTask","startedAt","submittedAt","secondsOnTask","autoSubmittedAtTimeout"]);
});
app.get("/api/export_ai.csv", async (req, res) => {
  if (!checkToken(req, res)) return;
  const out = [];
  for (const r of await loadAllSessions()) {
    const plan = chosenOf(r);
    let last = null;
    (r.aiMessages || []).forEach((m) => {
      if (m.role === "user") last = m;
      const ctx = m.role === "user" ? m : (last || {});
      const idx = plan.findIndex((p) => p.stimulusId === ctx.stimulusId);
      const rw = idx >= 0 ? roundOf(r, idx) : null;
      out.push({ ...personCols(r), ...(WITHIN ? { round: rw ? rw.round : "" } : {}), time: iso(m.t), taskNumber: idx >= 0 ? idx + 1 : "", taskType: ctx.taskType === "hard" ? "B" : ctx.taskType === "easy" ? "A" : "", stimulusId: ctx.stimulusId || "", role: m.role === "user" ? "participant" : "AI", message: m.content || "" });
    });
  }
  sendCsv(res, out, "equity_study_ai_chats.csv", ["sessionId","name","email","section","condition","assignedVia","time","taskNumber","taskType","stimulusId","role","message"]);
});


app.get("/api/stats", async (req, res) => {
  if (!checkToken(req, res)) return;
  const rows = await loadAllSessions();
  const planned = rows.filter((r) => chosenOf(r).length);
  const by = (cond) => {
    const g = planned.filter((r) => r.condition === cond);
    const hardShares = g.map((r) => chosenOf(r).filter((p) => p.type === "hard").length / chosenOf(r).length);
    const counts = g.map((r) => chosenOf(r).length);
    const avg = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null);
    return {
      n: g.length,
      avgTasksPlanned: avg(counts),
      avgHardShare: avg(hardShares),
      totalEasyPlanned: g.reduce((n, r) => n + chosenOf(r).filter((p) => p.type === "easy").length, 0),
      totalHardPlanned: g.reduce((n, r) => n + chosenOf(r).filter((p) => p.type === "hard").length, 0)
    };
  };
  res.json({ totalSessions: rows.length, planned: planned.length, ai: by("ai"), noai: by("noai") });
});

// serve static app
app.use(express.static(path.join(__dirname, "public")));

app.listen(PORT, () => {
  console.log(`\nEquity study running:  http://localhost:${PORT}`);
  console.log(`Admin dashboard:       http://localhost:${PORT}/admin.html  (token: ADMIN_TOKEN in .env)`);
  console.log(`Arm links: AI -> /?g=${Object.keys(LINK_CODES).find((k) => LINK_CODES[k] === "ai")}  |  No-AI -> /?g=${Object.keys(LINK_CODES).find((k) => LINK_CODES[k] === "noai")}`);
  console.log(`Study file: ${CONFIG_FILE}  (design: ${WITHIN ? "within-subject, " + N_ROUNDS + " rounds of " + CONFIG.durationSeconds / 60 + " min" : "between-subjects"})`);
  console.log(`Demo links (?demo=ai / ?demo=noai): ${ALLOW_DEMO_CONDITION ? "ENABLED" : "disabled"}`);
  console.log(`AI condition ready:    ${ANTHROPIC_API_KEY ? "yes (key set), model=" + ANTHROPIC_MODEL : "NO — set ANTHROPIC_API_KEY in .env"}`);
  if (FORCE_CONDITION) console.log(`FORCE_CONDITION active: every participant -> "${FORCE_CONDITION}"`);
  console.log("");
});
