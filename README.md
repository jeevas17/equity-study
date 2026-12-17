# Equity Research Task-Choice Study

> **Current version (Dec 2026)** — what is different from the description below:
> - **Stimuli:** 40 Task A stocks + 20 Task B sets of *real* S&P MidCap 400 companies, names hidden (codes `CO-xxx`), data frozen at the 11 Dec 2026 close. The answer key (code → real ticker, analyst consensus) is kept **outside** this repo. Analyst consensus is never shown to participants. Each participant gets the stocks in their own random order (`poolOrder` in the data file).
> - **Flow:** consent → background questions (familiarity with equity research / stock selection, trading experience, general trust in AI) → instructions → examples → 5-question comprehension check → **how many tasks (1–6)** → **Task A or B for each slot** → **predict points** → timed 30-minute session → final survey (confidence, difficulty, strategy, self-rated stock-selection knowledge, AI helpfulness/trust [AI arm only], age, gender).
> - **Incentives & scoring (immediate):** Task A +10 points if correct, Task B +20; every planned task that is wrong **or not finished in time** costs −5 (Task A) or −10 (Task B); total floored at 0. Answers are scored **at the end of the session** against analyst consensus (mean 12-month price targets as of the data date; never shown to participants): Task A BUY is correct if the analysts' consensus rating is Buy or Strong Buy, SELL if Hold/Sell/Strong Sell (20 BUY / 20 HOLD-SELL in the pool after the 12 Dec rebalancing); Task B correct = highest predicted return (analysts' average 12-month price target vs the price shown). The server-only key is `answers.json` (codes only, no tickers). 1 point = $0.50; 10% of participants are drawn for payment (the server draw is stored but not shown; participants are told they'll be contacted about bonuses within about one week); points, selection and bonus are in the CSV (`pointsEarned`, `nCorrect`, `nWrong`, `nUnfinished`, `selectedForPayment`, `bonusUSD`).
> - **Condition assignment:** AI vs no-AI is assigned automatically and kept balanced (see §2). For demos only, set `ALLOW_DEMO_CONDITION=1` and use `?demo=ai` or `?demo=noai` in the link; leave it unset for the real study.


A web platform for a **between-subjects experiment** on how AI assistance affects the
**difficulty of the task portfolio participants choose**.

- **Manipulation (between subjects):** AI assistant present vs. absent.
- **What the participant chooses (the dependent variable):** the platform has two selectable
  choice modes (set `choiceMode` in `study.config.json`):
  - **`rounds` (default):** work proceeds in **rounds** — up to **6 rounds** or **30 minutes**,
    whichever comes first. Each round the participant chooses **Task A** or **Task B** (or
    *Finish*) **before seeing the company**; the data is then revealed and they complete that
    task, then the next round begins.
  - **`queue`:** the participant plans a whole queue of up to 6 tasks up front (count, mix,
    order), then completes it one at a time.
  - **Task A (easy — single stock):** recommend **BUY** or **SELL** + rationale. Pays **$10** if correct.
  - **Task B (hard — choose 1 of 3):** pick which of three companies to invest in + rationale.
    Pays **4× = $40** if correct.
  - In both modes the pay for each task is shown at the moment of choosing, and no company is
    revealed until the task is chosen.
- **Incentive:** paid per task completed **correctly**. Correctness requires **both** the actual
  subsequent returns **and** expert review (you score offline). Unfinished tasks pay nothing.
- When AI is present, a **Claude assistant panel sits on the right** during every task, seeded
  with the current task's data, and **every prompt and reply is logged** per participant.
- **You control each session's condition** from an admin panel (or auto-balance 50/50).

Everything runs from one small Node app: it serves the study, keeps your Claude API key
server-side (never exposed to participants), and writes **one JSON file per participant** plus
CSV/JSON export.

See **DEPLOY.md** for putting this on a public URL (Render) so you can recruit online.

---

## 1. Run it locally (about 2 minutes)

Requires **Node.js 18+** (`node --version`; if you don't have it, install from nodejs.org).

```bash
cd equity-study
npm install
cp .env.example .env      # then open .env and fill in the values below
npm start
```

Open **http://localhost:3000** to take the study, and **http://localhost:3000/admin.html**
for the admin panel (results, exports, and per-session AI/no-AI control).

### `.env`

```
ANTHROPIC_API_KEY=sk-ant-...                 # required for the AI condition; console.anthropic.com
ANTHROPIC_MODEL=claude-sonnet-4-5-20250929   # verify a current id at docs.claude.com/models
ANTHROPIC_MAX_TOKENS=1024
PORT=3000
ADMIN_TOKEN=<a long random string>           # protects the admin panel & exports
FORCE_CONDITION=                             # leave empty for normal operation; "ai"/"noai" forces all
```

---

## 2. Deciding who gets AI (admin panel)

Open `/admin.html`, enter your `ADMIN_TOKEN`, and use the **Session assignment** panel:

- **All new sessions** → *Auto (50/50)*, *Always AI*, or *Always No-AI*. Auto keeps the two
  arms balanced automatically.
- **Next session only (one-shot)** → arm the very next participant to *AI* or *No-AI*, then it
  reverts to your all-sessions setting. Handy when running people one at a time in the lab.
- **Assign specific participant IDs** → paste `pid, condition` lines (e.g. `P001, ai`) to
  pre-assign named participants (useful with Prolific IDs).

Precedence: participant-ID rule → one-shot → all-sessions setting → auto-balanced.
(`FORCE_CONDITION` in `.env`, if set, overrides everything.)

---

## 3. How participants reach it

Send a link with a participant id in the URL:

```
http://your-host/?pid=ABC123
```

`pid`, `id`, and `PROLIFIC_PID` are all read automatically, so the Prolific link
`https://your-host/?PROLIFIC_PID={{%PROLIFIC_PID%}}` works out of the box. The completion code
shown on the final screen can be used as the Prolific completion code.

---

## 4. Participant flow

Consent → instructions → **examples preview** (a clearly-labeled sample Task A and Task B, with
disabled answer fields, so participants see the format before starting) → **comprehension check**
(must pass to continue) → the **choice phase**
(depends on `choiceMode`) → **short survey** (confidence, difficulty, strategy; plus
AI-helpfulness in the AI condition) → done + completion code.

- **`rounds` (default):** each round shows a choice screen (Task A $10 / Task B $40, or Finish)
  with the timer running; after choosing, the company is revealed and the task is completed;
  repeat up to 6 rounds or until the 30 minutes end. In the AI condition the assistant panel
  appears on the right once the task is revealed.
- **`queue`:** a planner screen (up to 6 tasks, any mix/order, shows maximum potential earnings)
  then the tasks in order.

If time runs out, the current task is auto-submitted and the survey follows.

---

## 5. What gets recorded

One file per participant at `data/<sessionId>.json`:

- `condition` (`ai`/`noai`) and `assignedVia` (how it was assigned), `pid`, timestamps, user agent
- `consent`, `comprehension` (attempts + passed)
- **`plan`** — the committed queue: ordered list of `{type, stimulusId}` (**the core DV**)
- `submissions[]` — per task: index, type, stimulus, decision, full rationale, `pay`, auto-flag, time
- `survey` — the post-task answers
- `aiMessages[]` — full transcript of every AI exchange (user + assistant text, latency, token usage)
- `events[]` — everything server-timestamped: `session_created`, `consent`,
  `comprehension_attempt`, `plan_edit`, `plan_committed`, `session_start`, `task_started`,
  `decision_set`, `field_edit`, `ai_message_sent`, `ai_exchange`, `ai_error`, `task_submitted`,
  `timeout`, `survey_submitted`, `finish`, `page_hide`
- `completionCode`

### Export (from the admin panel, or directly with the token)

- `GET /api/export.csv?token=...` — **analysis-ready**, one row per participant:
  condition, planned count, planned easy/hard, **planned hard-share**, **planned sequence**
  (e.g. `E-H-E`), max potential pay, completed counts, first task type, AI exchanges, session
  duration, survey scores, completion code.
- `GET /api/export.json?token=...` — complete raw records (all events + AI transcripts).
- `GET /api/stats?token=...` — live headline: **avg tasks planned and avg hard-share by condition**
  (also shown as bars on the dashboard — this is your key result).

---

## 6. Customising the study

Almost everything is data — no code changes needed.

- **`study.config.json`** — `choiceMode` (`rounds` or `queue`), duration, `maxRounds` (default 6;
  `maxTasks` for queue mode), **payment** (`easyCorrect` = 10, `hardMultiplier` = 4, and the
  return-plus-expert correctness wording), consent, both instruction variants (`bodyRounds` /
  `bodyQueue`), the comprehension questions (with correct-answer indices), the round chooser text,
  the planner text, task labels (**Task A** / **Task B**) and prompts, the assistant's system
  prompt, the survey questions, and the completion screen.
- **`stocks.json`** — the stimuli: **6** single-stock (Task A) items and **6** three-company
  (Task B) sets, plus an **`example`** section (one Task A + one Task B) used only for the
  pre-study preview and never scored. Each participant's real tasks draw **distinct** stimuli in
  order, so up to 6 of one type never repeats a company. You can edit this file directly, or edit
  the compact specs in **`tools/gen_stocks.mjs`** and run `node tools/gen_stocks.mjs` to regenerate it.
- **`study.config.json` → `examples`** — the preview screen's title, intro, and per-task captions.

### Swapping in real stocks so you can score actual returns

The shipped companies are **fictional but realistic**, so pilot participants don't bring outside
knowledge. For the live study, replace each `stocks.json` entry with a **real ticker frozen at a
chosen `asOf` date** (price, financials, price history, headlines all as of that date). Keep the
field structure. After the study, look up actual returns from `asOf` to your evaluation date to
score the BUY/SELL calls and the choose-one calls, and have your experts review the rationales.

The assistant is always given the exact data the participant sees for the current task, and is
instructed not to invent numbers, not to predict prices with certainty, and not to tell
participants how many or which tasks to choose.

---

## 7. Design choices you can change (just ask, or edit)

- **Two choice modes ship together** (`choiceMode` in `study.config.json`): `rounds` (choose one
  task per round, blind, up to 6 rounds — the default) and `queue` (plan the whole set up front).
  Switch by editing that one field; no code change needed.
- **Correctness = returns AND expert review.** Wording lives in `study.config.json` under
  `payment`; the platform records decisions/rationales — the actual scoring is yours to run offline.
- IP addresses are intentionally **not** stored (enable in `server.js` only if your ethics
  protocol requires it). No participant is shown their condition. The API key stays server-side.

---

## File map

```
server.js            Express: static hosting, Claude proxy, logging, per-session condition control, exports
study.config.json    All participant-facing text, timing, payment, comprehension + survey (edit freely)
stocks.json          Stimuli — 4 easy + 4 hard sets; swap in real frozen tickers for the live study
tools/gen_stocks.mjs Optional generator for stocks.json (edit specs, regenerate)
public/
  index.html         Participant app shell
  app.js             Flow: consent, comprehension, queue planner, timed execution, AI panel, survey
  styles.css         Layout incl. right-side AI panel
  admin.html         Admin panel: session assignment + live results + exports
data/                One JSON per participant (git-ignored)
.env.example         Copy to .env and fill in
DEPLOY.md            Put it on a public URL (Render) for online recruiting
```


## Within-subject version (two rounds)

Set the Render environment variable `STUDY_CONFIG=study.within.config.json` to run the two-round design:

- Two rounds of 15 minutes, with **different companies** in each round.
- The AI assistant is available in **one** round; the order (AI first / AI second) is randomised per participant and balanced.
- Each round: round intro → difficulty ratings → choose number and type of tasks → predict points → 15-minute timer.
- Each round is scored separately (floored at 0); the total is the sum.
- One participant link for everyone: `https://equity-study.onrender.com` (the `?g=` links are not needed; the order is random).
- Demo links (only while `ALLOW_DEMO_CONDITION` is on): `?demo=ai_first` and `?demo=noai_first`.
- Exports: the summary has `order` and `r1_*` / `r2_*` columns per round (AI on/off, tasks, share of B, prediction, difficulty ratings, points); the task and AI-chat exports have `round` and `aiAvailable`.

Without `STUDY_CONFIG`, the app runs the original between-subjects study unchanged.
