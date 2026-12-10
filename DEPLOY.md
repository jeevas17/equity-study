# Deploying to a public URL (for online recruiting)

You asked to put this on a shareable link. Below is a free, reliable path using **Render**.
It takes about 10 minutes. Any Node host (Railway, Fly.io, a small VPS) works the same way.

> Important: participant data is written to files in `data/`. On most free hosts the filesystem
> is **ephemeral** (wiped on restart/redeploy). For a real study you must either (a) attach a
> **persistent disk** (Render supports this), or (b) download your data regularly via the admin
> panel, or (c) move storage to a database. The steps below use a persistent disk so nothing is lost.

---

## Option A — Render (recommended)

### 1. Put the code in a GitHub repo
- Create a new empty GitHub repository.
- Push this project to it. From the `equity-study` folder:
  ```bash
  git init
  git add .
  git commit -m "Equity research task-choice study"
  git branch -M main
  git remote add origin https://github.com/<you>/<repo>.git
  git push -u origin main
  ```
  (`.env`, `data/*.json`, and `node_modules/` are already git-ignored, so your key and any pilot
  data won't be pushed.)

### 2. Create the web service
- Go to https://render.com, sign up, click **New → Web Service**, and connect the repo.
- Settings:
  - **Runtime:** Node
  - **Build command:** `npm install`
  - **Start command:** `npm start`
  - **Instance type:** Free is fine to start (upgrade if you expect many concurrent participants).

### 3. Add environment variables
In the service's **Environment** tab, add:
- `ANTHROPIC_API_KEY` = your key
- `ANTHROPIC_MODEL` = `claude-sonnet-4-5-20250929` (verify a current id at docs.claude.com/models)
- `ADMIN_TOKEN` = a long random string
- `NODE_VERSION` = `20` (optional, pins Node)
- Do **not** set `PORT` — Render provides it automatically and the app reads it.

### 4. Add a persistent disk (so data survives restarts)
- In the service, go to **Disks → Add Disk**.
- **Mount path:** `/opt/render/project/src/data`  (this is the app's `data/` folder on Render)
- Size: 1 GB is plenty.
- Save and let it redeploy.

### 5. Go live
- Render gives you a URL like `https://your-study.onrender.com`.
- Participant link: `https://your-study.onrender.com/?PROLIFIC_PID={{%PROLIFIC_PID%}}`
  (or `?pid=SOMEID` for your own IDs).
- Admin panel: `https://your-study.onrender.com/admin.html` → enter your `ADMIN_TOKEN`.

> Free Render services sleep after inactivity and take ~30–60s to wake on the first request.
> For scheduled sessions or a launch, use a paid instance so the first participant isn't kept waiting.

---

## Before you launch — checklist

- [ ] Real, frozen stimuli in `stocks.json` (see README §6) if you're scoring actual returns.
- [ ] `ADMIN_TOKEN` is long and secret (anyone with it can read all data).
- [ ] Set the assignment mode you want in the admin panel (Auto 50/50 is the default).
- [ ] Persistent disk attached (Option A step 4) — verify by taking the study once, redeploying,
      and confirming the record is still in the admin panel.
- [ ] Do a full pilot run of both an AI and a no-AI session end to end.
- [ ] Confirm the completion code flow matches your recruiting platform's setup.

## Getting your data out
Anytime, from the admin panel: **Download summary CSV** (analysis-ready) and **Download full JSON**
(raw). Or hit `https://your-host/api/export.csv?token=YOUR_ADMIN_TOKEN`.
