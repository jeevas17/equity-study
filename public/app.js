/* Equity Research Task-Choice Study — participant client (queue version) */
(function () {
  "use strict";

  var S = {
    sessionId: null, condition: null, config: null, pool: null,
    queue: [],            // [{type, stimulusId}] (executed list; grows per round in rounds mode)
    taskIndex: -1,
    roundIndex: 0,
    drafts: {},           // index -> {decision, rationale}
    submittedIdx: {},     // index -> true
    aiHistory: [], aiBusy: false,
    endTime: null, timerId: null, finished: false,
    design: "between", rounds: null, r: 0, offset: 0, usedPrev: { easy: 0, hard: 0 }, aiSetup: false
  };
  function W() { return S.design === "within"; }
  function rnum() { return S.r + 1; }
  function fillR(t) { return String(t == null ? "" : t).replace(/\{r\}/g, rnum()).replace(/\{R\}/g, S.rounds ? S.rounds.length : 1).replace(/\{minutes\}/g, Math.round(S.config.durationSeconds / 60)).replace(/\{ai\}/g, aiReminder()); }
  function aiReminder() {
    if (!W()) return "";
    var w = S.config.within || {};
    return '<span class="ai-reminder ' + (S.config.hasAI ? 'on' : 'off') + '">' + (S.config.hasAI ? (w.aiReminderAI || "") : (w.aiReminderNoAI || "")) + '</span>';
  }

  function $(id) { return document.getElementById(id); }
  var SCREENS = ["screen-loading","screen-consent","screen-presurvey","screen-instructions","screen-examples","screen-comprehension","screen-round","screen-beliefs","screen-planner","screen-predict","screen-workspace","screen-survey","screen-done","screen-message"];
  function show(id) {
    SCREENS.forEach(function (s) {
      var el = $(s);
      if (s === "screen-workspace") el.classList.toggle("show", s === id);
      else el.classList.toggle("hidden", s !== id);
    });
  }
  function esc(s) { var d = document.createElement("div"); d.textContent = s == null ? "" : s; return d.innerHTML; }
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._to); t._to = setTimeout(function(){ t.classList.remove("show"); }, 2400); }
  function post(url, body) { return fetch(url, { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify(body), keepalive:true }); }
  function logEvent(type, payload) { if (S.sessionId) { try { post("/api/event", { sessionId:S.sessionId, type:type, payload:payload||null }); } catch(e){} } }
  function money(n) { var pm = S.config.payment; return pm.unit ? (n + " " + pm.unit) : ((pm.currency || "$") + n); }
  function pay(type) { var p = S.config.payment; return type === "hard" ? p.easyCorrect * p.hardMultiplier : p.easyCorrect; }

  function getPid() { var q = new URLSearchParams(location.search); return q.get("PROLIFIC_PID") || q.get("pid") || q.get("id") || null; }

  async function init() {
    show("screen-loading");
    try {
      var r = await post("/api/session", { pid: getPid(), demo: new URLSearchParams(location.search).get("demo") || null, g: new URLSearchParams(location.search).get("g") || null });
      if (!r.ok) throw new Error("session");
      var d = await r.json();
      S.sessionId = d.sessionId; S.condition = d.condition; S.config = d.config; S.pool = d.pool; S.examples = d.examples;
      S.design = d.design || "between"; S.rounds = d.rounds || null;
      if (d.demo || d.demoRequestedButDisabled) {
        var tag = document.createElement("div");
        tag.style.cssText = "position:fixed;left:10px;bottom:10px;z-index:9999;padding:6px 10px;border-radius:8px;font:600 12px Arial,sans-serif;color:#fff;background:" + (d.demo ? "#5a2ea6" : "#b3261e");
        tag.textContent = d.demo ? ("DEMO · " + (W() ? (S.rounds[0].ai ? "AI in round 1" : "AI in round 2") : (d.condition === "ai" ? "AI version" : "No-AI version"))) : "Demo links are switched off on the server (ALLOW_DEMO_CONDITION) · randomly assigned: " + (d.condition === "ai" ? "AI" : "No-AI");
        document.body.appendChild(tag);
      }
      renderConsent(); show("screen-consent");
    } catch (e) { msg("Something went wrong", "We could not start the study session. Please refresh the page or contact the researcher."); }
  }
  function msg(t, b) { $("msg-title").textContent = t; $("msg-body").textContent = b; show("screen-message"); }

  /* ---------- consent ---------- */
  function renderConsent() {
    var c = S.config.consent;
    $("consent-title").textContent = c.title;
    $("consent-body").innerHTML = c.body.map(function(p){ return "<p>"+p+"</p>"; }).join("");
    $("btn-agree").textContent = c.agreeLabel; $("btn-decline").textContent = c.declineLabel;
    $("btn-agree").onclick = function(){ post("/api/consent", {sessionId:S.sessionId, agreed:true}); if (S.config.presurvey && S.config.presurvey.questions && S.config.presurvey.questions.length) { renderPresurvey(); show("screen-presurvey"); } else { renderInstructions(); show("screen-instructions"); } };
    $("btn-decline").onclick = function(){ post("/api/consent", {sessionId:S.sessionId, agreed:false}); msg("Thank you","You have chosen not to participate. You may close this window."); };
  }

  /* ---------- instructions ---------- */
  function instrPages() {
    var pages = [[]];
    S.config.instructions.body.forEach(function(p){ if (p === "---PAGE---") pages.push([]); else pages[pages.length-1].push(p); });
    return pages.filter(function(pg){ return pg.length; });
  }
  function instrHtml(lines) {
    var html = "", inList = false;
    lines.forEach(function(p){
      if (p.indexOf("## ") === 0) { if (inList) { html += "</ul>"; inList = false; } html += '<h3 class="instr-h">'+p.slice(3)+'</h3>'; }
      else if (p.indexOf("- ") === 0) { if (!inList) { html += '<ul class="instr-list">'; inList = true; } html += "<li>"+p.slice(2)+"</li>"; }
      else { if (inList) { html += "</ul>"; inList = false; } html += "<p>"+p+"</p>"; }
    });
    if (inList) html += "</ul>";
    return html;
  }
  function renderInstructions(page) {
    var i = S.config.instructions, pages = instrPages(), n = pages.length;
    page = Math.max(0, Math.min(page || 0, n - 1)); S.instrPage = page;
    S.instrTimes = S.instrTimes || {};
    S.instrEnteredAt = Date.now();
    $("instr-title").textContent = i.title + (n > 1 ? "" : "");
    $("instr-body").innerHTML = instrHtml(pages[page]);
    $("instr-page").textContent = n > 1 ? ("Page " + (page + 1) + " of " + n) : "";
    var back = $("btn-instr-back");
    back.textContent = i.backLabel || "← Back";
    back.classList.toggle("hidden", page === 0);
    back.onclick = function(){ leaveInstrPage(); renderInstructions(page - 1); window.scrollTo(0, 0); };
    $("btn-begin").textContent = page < n - 1 ? (i.nextLabel || "Next →") : i.beginLabel;
    $("btn-begin").onclick = function(){
      leaveInstrPage();
      if (page < n - 1) { renderInstructions(page + 1); window.scrollTo(0, 0); return; }
      if (S.examples && (S.examples.easy || S.examples.hard)) { renderExamples(); show("screen-examples"); }
      else { renderComprehension(); show("screen-comprehension"); }
    };
  }
  function leaveInstrPage() {
    var ms = Date.now() - (S.instrEnteredAt || Date.now());
    S.instrTimes[S.instrPage] = (S.instrTimes[S.instrPage] || 0) + ms;
    logEvent("instructions_page", { page: S.instrPage + 1, ms: ms });
  }

  /* ---------- examples preview ---------- */
  function renderExamples() {
    var ex = S.config.examples || {}, X = S.examples || {};
    $("examples-title").textContent = ex.title || "Examples";
    $("examples-intro").textContent = ex.intro || "";
    $("btn-examples").textContent = ex.continueLabel || "Continue →";
    var html = "";
    if (X.easy) {
      html += '<div class="ex-block"><div class="ex-head easy">' + esc(ex.taskAHeading || "Example — Task A") + '</div>' +
        '<p class="ex-note">' + (ex.taskANote || "") + '</p>' + stockCard(X.easy, {}) +
        '<div class="response preview-disabled"><div class="reco-buttons">' +
          '<button type="button" class="reco buy" disabled>'+esc(S.config.tasks.easy.buyLabel||"BUY")+'</button>' +
          '<button type="button" class="reco sell" disabled>'+esc(S.config.tasks.easy.sellLabel||"SELL")+'</button></div>' + (S.config.tasks.easy.recoHelp ? '<div class="reco-help">'+S.config.tasks.easy.recoHelp+'</div>' : '') +
          '<label class="fld">Rationale for your recommendation</label>' +
          '<textarea disabled placeholder="You would type your reasoning here."></textarea></div></div>';
    }
    if (X.hard) {
      var exRng = chartRangeFor(X.hard.companies.map(function (c) { return c.priceHistory; }));
      var cards = X.hard.companies.map(function (c) { return stockCard(c, {range: exRng, selectable: true}).replace('name="pick"', 'name="ex-pick" disabled').replace(' selectable', ''); }).join("");
      html += '<div class="ex-block"><div class="ex-head hard">' + esc(ex.taskBHeading || "Example — Task B") + '</div>' +
        '<p class="ex-note">' + (ex.taskBNote || "") + '</p><div class="hard-grid">' + cards + '</div>' +
        '<div class="response preview-disabled">' +
        '<label class="fld">Rationale for your choice</label>' +
        '<textarea disabled placeholder="You would type your reasoning here."></textarea></div></div>';
    }
    $("examples-content").innerHTML = html;
    $("btn-examples").onclick = function () { logEvent("examples_viewed"); renderComprehension(); show("screen-comprehension"); };
  }

  /* ---------- comprehension ---------- */
  function renderComprehension() {
    var c = S.config.comprehension;
    $("comp-title").textContent = c.title; $("comp-intro").textContent = c.intro;
    $("btn-comp").textContent = c.submitLabel; $("comp-error").classList.add("hidden");
    $("comp-questions").innerHTML = c.questions.map(function(q, qi){
      return '<div class="comp-q"><div class="q">'+(qi+1)+". "+esc(q.q)+'</div>' +
        q.options.map(function(opt, oi){
          return '<label><input type="radio" name="cq'+qi+'" value="'+oi+'"> <span>'+esc(opt)+'</span></label>';
        }).join("") + '</div>';
    }).join("");
    $("btn-comp").onclick = submitComprehension;
    S.compChecked = false;
    $("btn-comp-back").textContent = c.backLabel || "← Back to instructions";
    $("btn-comp-back").onclick = function(){ logEvent("comprehension_back", {}); var n = instrPages().length; renderInstructions(n - 1); show("screen-instructions"); };
  }
  function submitComprehension() {
    var c = S.config.comprehension, correct = 0, answered = 0, answers = [];
    if (S.compChecked) { startAfterComprehension(); return; }
    c.questions.forEach(function(q, qi){
      var sel = document.querySelector('input[name="cq'+qi+'"]:checked');
      var v = sel ? parseInt(sel.value,10) : null; answers.push(v);
      if (sel) { answered++; if (v === q.answer) correct++; }
    });
    if (answered < c.questions.length) { toast("Please answer every question."); return; }
    var passed = correct === c.questions.length;
    post("/api/comprehension", { sessionId:S.sessionId, correctCount:correct, total:c.questions.length, passed:passed, answers:answers });
    if (passed && !c.alwaysShowFeedback) { startAfterComprehension(); return; }
    // show feedback: mark each question, reveal the correct answer, then let them continue
    S.compChecked = true;
    c.questions.forEach(function(q, qi){
      var box = document.querySelectorAll("#comp-questions .comp-q")[qi];
      box.querySelectorAll("input").forEach(function(inp){ inp.disabled = true; });
      var labels = box.querySelectorAll("label");
      labels[q.answer].classList.add("comp-right");
      var ok = answers[qi] === q.answer;
      if (!ok && answers[qi] != null) labels[answers[qi]].classList.add("comp-wrong");
      var fb = document.createElement("div");
      fb.className = "comp-fb " + (ok ? "ok" : "no");
      fb.innerHTML = (ok ? (c.correctMark || "✓ Correct.") : (c.wrongMark || "✗ Not quite. The correct answer is highlighted in green.")) + (q.explain ? " " + q.explain : "");
      box.appendChild(fb);
    });
    var e = $("comp-error");
    e.textContent = passed ? "" : (c.feedbackNote || "");
    e.classList.toggle("hidden", passed);
    $("btn-comp").textContent = c.continueLabel || "Continue →";
  }


  /* ---------- planner ---------- */
  function nextStimulus(type, occurrence) {
    var arr = S.pool[type]; return arr[occurrence % arr.length].id;
  }
  function reassignStimuli() {
    var cE = S.usedPrev.easy, cH = S.usedPrev.hard;
    S.queue.forEach(function(it){
      if (it.type === "easy") { it.stimulusId = nextStimulus("easy", cE++); }
      else if (it.type === "hard") { it.stimulusId = nextStimulus("hard", cH++); }
      else { it.stimulusId = null; }
    });
  }
  function maxPlan() { return S.config.maxTasks || 6; }
  function renderPlanner() {
    var p = S.config.planner;
    S.countHistory = S.countHistory || [];
    $("count-title").textContent = fillR(p.countTitle); $("count-help").innerHTML = fillR(p.countHelp);
    $("count-note").textContent = fillR(p.countNote || "");
    var html = ""; for (var n = 1; n <= maxPlan(); n++) html += '<button type="button" data-n="'+n+'">'+n+'</button>';
    $("count-buttons").innerHTML = html;
    $("count-buttons").querySelectorAll("[data-n]").forEach(function(b){ b.onclick = function(){ chooseCount(+b.getAttribute("data-n")); }; });
    $("plan-title").textContent = fillR(p.title);
    $("btn-start").textContent = p.startLabel; $("btn-start").onclick = startSession;
    $("btn-change-count").textContent = p.changeCountLabel;
    $("btn-change-count").onclick = function(){
      logEvent("count_change_clicked", { from: S.queue.length });
      $("plan-step-queue").classList.add("hidden"); $("plan-step-count").classList.remove("hidden");
    };
    $("plan-step-count").classList.remove("hidden"); $("plan-step-queue").classList.add("hidden");
  }
  function chooseCount(n) {
    S.countHistory.push({ n: n, t: Date.now() });
    logEvent("count_chosen", { n: n, attempt: S.countHistory.length });
    // keep earlier slot choices where possible
    var prev = S.queue || []; S.queue = [];
    for (var i = 0; i < n; i++) S.queue.push({ type: prev[i] ? prev[i].type : null, stimulusId: null });
    var p = S.config.planner;
    $("plan-help").innerHTML = fillR(p.help).replace("{n}", n);
    $("plan-step-count").classList.add("hidden"); $("plan-step-queue").classList.remove("hidden");
    drawQueue();
  }
  function drawQueue() {
    var p = S.config.planner, host = $("queue");
    reassignStimuli();
    host.innerHTML = S.queue.map(function(it, i){
      var ta = S.config.tasks.easy, tb = S.config.tasks.hard;
      var name = it.type ? esc(S.config.tasks[it.type].shortLabel) : esc(p.slotUnsetLabel);
      var desc = it.type === "hard" ? "Choose 1 of 3 companies" : (it.type === "easy" ? "Single stock — BUY / SELL" : esc(p.slotPrompt));
      return '<div class="qitem '+(it.type||"unset")+'">' +
        '<span class="num">'+(i+1)+'</span>' +
        '<div><div class="qname">'+name+'</div><div class="qtype">'+desc+'</div></div>' +
        '<span class="slot-toggle">' +
          '<button type="button" class="easy '+(it.type==="easy"?"on":"")+'" data-set="'+i+'" data-type="easy">'+esc(ta.shortLabel)+' · '+money(pay("easy"))+'</button>' +
          '<button type="button" class="hard '+(it.type==="hard"?"on":"")+'" data-set="'+i+'" data-type="hard">'+esc(tb.shortLabel)+' · '+money(pay("hard"))+'</button>' +
        '</span></div>';
    }).join("");
    var unset = S.queue.filter(function(it){ return !it.type; }).length;
    $("queue-empty").textContent = unset ? p.unsetHint.replace("{k}", unset) : "";
    var total = S.queue.reduce(function(n, it){ return n + (it.type ? pay(it.type) : 0); }, 0);
    var pv = S.config.payment.pointValue, bonusTxt = (pv && p.potentialBonusLabel) ? ' ' + esc(p.potentialBonusLabel.replace('{usd}', (total*pv).toFixed(2))) : '';
    $("potential").innerHTML = (S.queue.length && !unset) ? (esc(p.potentialLabel) + ' <b>' + money(total) + '</b>' + bonusTxt) : "";
    $("btn-start").disabled = !S.queue.length || unset > 0;
    host.querySelectorAll("[data-set]").forEach(function(b){ b.onclick = function(){
      var i = +b.getAttribute("data-set"), ty = b.getAttribute("data-type");
      S.queue[i].type = ty; drawQueue(); logEvent("plan_edit", { action: "set_slot", index: i, type: ty, n: S.queue.length });
    }; });
  }
  async function startSession() {
    if (!S.queue.length || S.queue.some(function(it){ return !it.type; })) return;
    if (!confirm(fillR(S.config.planner.startConfirm))) return;
    reassignStimuli();
    await post("/api/plan", { sessionId:S.sessionId, round: rnum(), plannedCount: S.queue.length, countHistory: S.countHistory || [],
      plan: S.queue.map(function(it){ return {type:it.type, stimulusId:it.stimulusId}; }) });
    if (S.config.prediction) { renderPrediction(); show("screen-predict"); return; }
    beginWork();
  }
  function renderPrediction() {
    var pr = S.config.prediction;
    var maxPts = S.queue.reduce(function(n, it){ return n + pay(it.type); }, 0);
    var nA = S.queue.filter(function(it){ return it.type === "easy"; }).length, nB = S.queue.length - nA;
    function fill(t){ return fillR(t).replace("{n}", S.queue.length).replace("{a}", nA).replace("{b}", nB).replace("{max}", maxPts); }
    $("predict-title").textContent = fillR(pr.title);
    $("predict-intro").innerHTML = fill(pr.intro);
    $("predict-plan").innerHTML = S.queue.map(function(it, i){
      return '<div class="qitem '+it.type+'"><span class="num">'+(i+1)+'</span><div><div class="qname">'+esc(S.config.tasks[it.type].shortLabel)+'</div>' +
        '<div class="qtype">'+(it.type==="hard"?"Choose 1 of 3 companies":"Single stock — BUY / SELL")+'</div></div><span class="qpay">'+money(pay(it.type))+'</span></div>';
    }).join("");
    $("predict-label").innerHTML = fill(pr.label);
    $("predict-hint").textContent = fill(pr.hint || "");
    var inp = $("predict-input"); inp.max = maxPts; inp.value = "";
    $("btn-predict").textContent = fillR(pr.submitLabel); $("btn-predict").disabled = false;
    $("btn-predict").onclick = async function(){
      var v = inp.value === "" ? NaN : Number(inp.value);
      if (isNaN(v) || v < 0 || v > maxPts || Math.floor(v) !== v) { toast(fill(pr.invalidMsg || "Please enter a whole number between 0 and {max}.")); return; }
      $("btn-predict").disabled = true;
      await post("/api/prediction", { sessionId:S.sessionId, round: rnum(), predictedPoints:v, maxPoints:maxPts });
      beginWork();
    };
  }
  function beginWork() {
    // workspace setup
    $("ws-title").textContent = S.config.studyTitle;
    if (S.config.hasAI) { $("workarea").classList.add("with-ai"); $("ai-panel").classList.remove("hidden"); setupAI(); }
    else { $("workarea").classList.remove("with-ai"); $("ai-panel").classList.add("hidden"); }
    S.finished = false; S.submittedIdx = {}; S.drafts = {}; S.taskIndex = -1;
    show("screen-workspace");
    S.endTime = Date.now() + S.config.durationSeconds * 1000;
    S.timedOut = false; S.roundEnded = false;
    tick(); S.timerId = setInterval(tick, 250);
    loadTask(0);
  }

  /* ---------- flow branch after comprehension ---------- */
  function maxRounds() { return S.config.maxRounds || S.config.maxTasks || 6; }
  function startAfterComprehension() {
    if (W()) { startRound(0); return; }
    if (S.config.choiceMode === "queue") {
      if (S.config.beliefs && S.config.beliefs.questions && S.config.beliefs.questions.length) { renderBeliefs(); show("screen-beliefs"); }
      else { renderPlanner(); show("screen-planner"); }
    }
    else startRounds();
  }

  /* ---------- within design: rounds with and without AI ---------- */
  function startRound(k) {
    S.r = k; S.queue = []; S.countHistory = []; S.taskIndex = -1;
    S.config.hasAI = !!S.rounds[k].ai;
    var w = S.config.within || {}, ri = w.roundIntro || {};
    $("round-kicker").textContent = fillR(ri.kicker || "Round {r} of {R}");
    $("round-title").textContent = fillR(S.config.hasAI ? ri.titleAI : ri.titleNoAI);
    var paras = (k > 0 && ri.afterRound1 ? [ri.afterRound1] : []).concat(S.config.hasAI ? (ri.bodyAI || []) : (ri.bodyNoAI || []));
    $("round-body").innerHTML = paras.map(function(p){ return "<p>" + fillR(p) + "</p>"; }).join("");
    $("btn-round").textContent = fillR(ri.continueLabel || "Continue →");
    $("btn-round").onclick = function(){
      logEvent("round_intro_seen", { round: rnum(), ai: S.config.hasAI });
      if (S.config.beliefs && S.config.beliefs.questions && S.config.beliefs.questions.length) { renderBeliefs(); show("screen-beliefs"); }
      else { renderPlanner(); show("screen-planner"); }
    };
    show("screen-round");
    window.scrollTo(0, 0);
  }
  function endRound() {
    if (S.roundEnded) return;
    S.roundEnded = true;
    clearInterval(S.timerId);
    logEvent("round_end", { round: rnum() });
    S.queue.forEach(function(it){ if (it.type) S.usedPrev[it.type] = (S.usedPrev[it.type] || 0) + 1; });
    S.offset += S.queue.length;
    if (S.r < S.rounds.length - 1) { S.roundEnded = false; startRound(S.r + 1); }
    else goToSurvey();
  }
  function gi(i) { return S.offset + i; }   // global task index (across rounds)

  /* ---------- rounds mode ---------- */
  async function startRounds() {
    await post("/api/session_start", { sessionId: S.sessionId });
    $("ws-title").textContent = S.config.studyTitle;
    if (S.config.hasAI) setupAI();
    show("screen-workspace");
    S.endTime = Date.now() + S.config.durationSeconds * 1000;
    tick(); S.timerId = setInterval(tick, 250);
    S.roundIndex = 0;
    showChooser();
  }
  function usedCount(type) { return S.queue.filter(function (q) { return q.type === type; }).length; }
  function nextStimulusRounds(type) { var arr = S.pool[type]; return arr[usedCount(type) % arr.length].id; }

  function showChooser() {
    if (S.roundIndex >= maxRounds()) { goToSurvey(); return; }
    $("workarea").classList.remove("with-ai");
    $("ai-panel").classList.add("hidden");
    var banner = $("task-banner"); banner.className = "task-banner"; banner.innerHTML = ""; banner.style.display = "none";
    var ch = S.config.chooser, cur = S.config.payment.currency || "$";
    $("ws-progress").textContent = (ch.roundLabel || "Round {n} of up to {max}").replace("{n}", S.roundIndex + 1).replace("{max}", maxRounds());
    var finishBtn = S.roundIndex >= 1 ? '<button class="btn secondary finish-btn" data-finish>' + esc(ch.finishLabel) + '</button>' : "";
    $("task-content").innerHTML =
      '<div class="chooser"><h2>' + esc(ch.title) + '</h2><p class="chooser-help">' + ch.help + '</p>' +
      '<div class="choice-cards">' +
        '<button class="choice-card easy" data-choose="easy"><div class="cc-name">' + esc(S.config.tasks.easy.shortLabel) + '</div><div class="cc-desc">' + esc(ch.taskADesc) + '</div><div class="cc-pay">' + money(pay("easy")) + ' <span>' + esc(ch.ifCorrectEasy || ch.ifCorrect) + '</span></div></button>' +
        '<button class="choice-card hard" data-choose="hard"><div class="cc-name">' + esc(S.config.tasks.hard.shortLabel) + '</div><div class="cc-desc">' + esc(ch.taskBDesc) + '</div><div class="cc-pay">' + money(pay("hard")) + ' <span>' + esc(ch.ifCorrectHard || ch.ifCorrect) + '</span></div></button>' +
      '</div>' + finishBtn + '</div>';
    document.querySelectorAll("[data-choose]").forEach(function (b) { b.onclick = function () { chooseTask(b.getAttribute("data-choose")); }; });
    var fb = document.querySelector("[data-finish]"); if (fb) fb.onclick = finishEarly;
    logEvent("chooser_shown", { round: S.roundIndex });
    var main = document.querySelector(".main"); if (main) main.scrollTop = 0;
  }
  function chooseTask(type) {
    if (S.finished) return;
    var sid = nextStimulusRounds(type);
    S.queue[S.roundIndex] = { type: type, stimulusId: sid };
    post("/api/round_choice", { sessionId: S.sessionId, index: S.roundIndex, type: type, stimulusId: sid });
    $("task-banner").style.display = "";
    loadTask(S.roundIndex);
  }
  function finishEarly() {
    if (!confirm(S.config.chooser.finishConfirm)) return;
    logEvent("finish_early", { afterRounds: S.roundIndex });
    goToSurvey();
  }
  function afterTaskSubmitted(i) {
    if (S.config.choiceMode === "queue") {
      if (i < S.queue.length - 1) loadTask(i + 1); else if (W()) endRound(); else goToSurvey();
    } else {
      S.roundIndex = i + 1;
      if (S.roundIndex >= maxRounds()) goToSurvey(); else showChooser();
    }
  }

  /* ---------- timer ---------- */
  function tick() {
    var remain = Math.max(0, Math.round((S.endTime - Date.now())/1000));
    var m = Math.floor(remain/60), s = remain%60, el = $("timer");
    el.textContent = (m<10?"0":"")+m+":"+(s<10?"0":"")+s;
    el.classList.toggle("warn", remain <= S.config.warnAtSeconds && remain > 60);
    el.classList.toggle("crit", remain <= 60);
    if (remain <= 0 && !S.finished && !S.timedOut) { clearInterval(S.timerId); S.timedOut = true; onTimeout(); }
  }
  function onTimeout() {
    logEvent("timeout", { taskIndex:S.taskIndex });
    // auto-submit whatever is in the current task, then go to survey
    if (S.taskIndex >= 0 && !S.submittedIdx[S.taskIndex]) {
      var it = S.queue[S.taskIndex], d = S.drafts[S.taskIndex] || {decision:null, rationale:""};
      post("/api/task_submit", { sessionId:S.sessionId, index:gi(S.taskIndex), type:it.type, stimulusId:it.stimulusId, decision:d.decision, rationale:d.rationale||"", auto:true });
      S.submittedIdx[S.taskIndex] = true;
    }
    toast(W() && S.r < S.rounds.length - 1 ? "Time is up for this round." : "Time is up.");
    if (W()) endRound(); else goToSurvey();
  }

  /* ---------- task execution ---------- */
  function stimFor(it) {
    if (it.type === "easy") return S.pool.easy.find(function(x){ return x.id === it.stimulusId; });
    return S.pool.hard.find(function(x){ return x.id === it.stimulusId; });
  }
  function loadTask(i) {
    if (i >= S.queue.length) { goToSurvey(); return; }
    S.taskIndex = i;
    if (!S.drafts[i]) S.drafts[i] = { decision:null, rationale:"" };
    var it = S.queue[i], t = S.config.tasks[it.type];
    if (S.config.choiceMode === "queue") $("ws-progress").textContent = (W() ? "Round " + rnum() + " of " + S.rounds.length + " · " : "") + "Task " + (i + 1) + " of " + S.queue.length + (W() ? (S.config.hasAI ? " · AI assistant on" : " · no AI assistant") : "");
    else $("ws-progress").textContent = "Round " + (i + 1) + " of up to " + maxRounds();
    var banner = $("task-banner");
    banner.style.display = "";
    banner.className = "task-banner " + it.type;
    var pm0 = S.config.payment, pen = (it.type === "hard" ? (pm0.wrongPenaltyHard != null ? pm0.wrongPenaltyHard : pm0.wrongPenalty) : (pm0.wrongPenaltyEasy != null ? pm0.wrongPenaltyEasy : pm0.wrongPenalty)); banner.innerHTML = '<span>'+esc(t.label)+'</span><span class="pay">+'+money(pay(it.type))+' if correct'+(pen ? ' · −'+pen+' if wrong or unfinished' : '')+'</span>';
    if (it.type === "easy") $("task-content").innerHTML = renderEasy(it);
    else $("task-content").innerHTML = renderHard(it);
    wireResponse(i, it);
    if (S.config.hasAI) { $("workarea").classList.add("with-ai"); $("ai-panel").classList.remove("hidden"); resetAIForTask(it); }
    else { $("workarea").classList.remove("with-ai"); $("ai-panel").classList.add("hidden"); }
    document.querySelector(".main").scrollTop = 0;
    logEvent("task_started", { index:gi(i), round: W() ? rnum() : null, type:it.type, stimulusId:it.stimulusId });
  }

  /* Price chart: one neutral colour, labelled axes, % change since the first month.
     In Task B all three companies share the same y-axis range (opts.range). */
  var MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  function pctSeries(history) { var v0 = history[0].close; return history.map(function(h){ return (h.close / v0 - 1) * 100; }); }
  function niceRange(lo, hi) {
    lo = Math.min(lo, 0); hi = Math.max(hi, 0);
    var span = hi - lo || 10, step = span > 120 ? 40 : span > 60 ? 20 : span > 30 ? 10 : 5;
    return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
  }
  function chartRangeFor(histories) {
    var lo = Infinity, hi = -Infinity;
    histories.forEach(function(h){ pctSeries(h).forEach(function(v){ lo = Math.min(lo, v); hi = Math.max(hi, v); }); });
    return niceRange(lo, hi);
  }
  function priceChart(history, range) {
    if (!history || history.length < 2) return "";
    var pct = pctSeries(history), r = range || chartRangeFor([history]);
    var W = 560, H = 190, L = 46, R = 14, T = 12, B = 28, iw = W - L - R, ih = H - T - B;
    var x = function(i){ return L + (i / (pct.length - 1)) * iw; };
    var y = function(v){ return T + (1 - (v - r[0]) / (r[1] - r[0])) * ih; };
    var g = "";
    for (var v = r[0]; v <= r[1] + 1e-9; v += r[2]) {
      g += '<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v).toFixed(1)+'" y2="'+y(v).toFixed(1)+'" stroke="'+(v===0?"#9aa3b5":"#e6e9f0")+'" stroke-width="'+(v===0?1.2:1)+'"/>' +
           '<text x="'+(L-6)+'" y="'+(y(v)+4).toFixed(1)+'" text-anchor="end" font-size="11" fill="#6b7385">'+(v>0?"+":"")+v+'%</text>';
    }
    history.forEach(function(h, i){
      var m = parseInt(String(h.date).slice(5,7), 10), lab = MONTHS_SHORT[(m||1)-1] || h.date;
      g += '<text x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="middle" font-size="10.5" fill="#6b7385">'+lab+'</text>';
    });
    var pts = pct.map(function(v,i){ return x(i).toFixed(1)+","+y(v).toFixed(1); }).join(" ");
    var last = pct.length - 1;
    g += '<polyline fill="none" stroke="#3b5bdb" stroke-width="2.2" stroke-linejoin="round" points="'+pts+'"/>' +
         '<circle cx="'+x(last).toFixed(1)+'" cy="'+y(pct[last]).toFixed(1)+'" r="3.5" fill="#3b5bdb"/>';
    var first = history[0], end = history[last];
    var y0 = String(first.date).slice(0,4), y1 = String(end.date).slice(0,4);
    var m0 = MONTHS_SHORT[parseInt(String(first.date).slice(5,7),10)-1], m1 = MONTHS_SHORT[parseInt(String(end.date).slice(5,7),10)-1];
    var cap = 'Monthly closing price, ' + m0 + ' ' + y0 + ' – ' + m1 + ' ' + y1 + ': <b>$' + first.close.toFixed(2) + '</b> → <b>$' + end.close.toFixed(2) + '</b> (' + (pct[last] >= 0 ? "+" : "") + pct[last].toFixed(1) + '%). Axis shows % change since ' + m0 + ' ' + y0 + '.';
    return '<div class="pchart"><div class="pchart-cap">'+cap+'</div><svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Price history chart">'+g+'</svg></div>';
  }
  function metricsHtml(m) { return '<div class="metrics">'+Object.keys(m).map(function(k){ return '<div class="m"><span class="k">'+esc(k)+'</span><span class="v">'+esc(m[k])+'</span></div>'; }).join("")+'</div>'; }
  function stockCard(c, opts) {
    opts = opts || {};
    var head = '<div class="head"><div><div class="tkr">'+esc(c.ticker)+'<span>'+esc(c.name)+'</span></div><div class="sector">'+esc(c.sector)+'</div></div>' +
      '<div class="price">$'+esc(c.price)+'<small>as of '+esc(c.asOf)+'</small></div></div>';
    var body = '<div class="desc">'+esc(c.description)+'</div>'+metricsHtml(c.metrics)+priceChart(c.priceHistory, opts.range) +
      (c.headlines&&c.headlines.length ? '<ul class="headlines">'+c.headlines.map(function(h){return "<li>"+esc(h)+"</li>";}).join("")+'</ul>' : "");
    var pick = "", picked = opts.picked === c.ticker;
    if (opts.selectable) pick = '<div class="pick-row"><input type="radio" name="pick" '+(picked?"checked":"")+'/> Recommend '+esc(c.name || c.ticker)+'</div>';
    var cls = "stock"+(opts.selectable?" selectable":"")+(picked?" picked":"");
    return '<div class="'+cls+'" data-ticker="'+esc(c.ticker)+'">'+head+body+pick+'</div>';
  }
  function renderEasy(it) {
    var t = S.config.tasks.easy, c = stimFor(it), d = S.drafts[S.taskIndex];
    return '<div class="section-title">Company data</div>'+stockCard(c,{}) +
      '<div class="response"><h3>'+esc(t.decisionLabel)+'</h3><div class="prompt">'+esc(t.prompt)+'</div>' +
      '<div class="reco-buttons">' +
        '<button type="button" class="reco buy '+(d.decision==="BUY"?"active":"")+'" data-reco="BUY">'+esc(t.buyLabel||"BUY")+'</button>' +
        '<button type="button" class="reco sell '+(d.decision==="SELL"?"active":"")+'" data-reco="SELL">'+esc(t.sellLabel||"SELL")+'</button>' +
      '</div>' + (t.recoHelp ? '<div class="reco-help">'+t.recoHelp+'</div>' : '') +
      '<label class="fld">'+esc(t.rationaleLabel)+'</label>' +
      '<textarea id="rationale" placeholder="'+esc(t.rationalePlaceholder)+'">'+esc(d.rationale)+'</textarea>' +
      '<div class="counter"><span id="charcount">0</span> characters</div>'+submitRow()+'</div>';
  }
  function renderHard(it) {
    var t = S.config.tasks.hard, set = stimFor(it), d = S.drafts[S.taskIndex];
    var rng = chartRangeFor(set.companies.map(function(c){ return c.priceHistory; }));
    var cards = set.companies.map(function(c){ return stockCard(c, {selectable:true, picked:d.decision, range:rng}); }).join("");
    return '<div class="section-title">Three companies — choose one</div><div class="hard-grid">'+cards+'</div>' +
      '<div class="response"><h3>'+esc(t.decisionLabel)+'</h3><div class="prompt">'+esc(t.prompt)+'</div>' +
      '<label class="fld">'+esc(t.rationaleLabel)+'</label>' +
      '<textarea id="rationale" placeholder="'+esc(t.rationalePlaceholder)+'">'+esc(d.rationale)+'</textarea>' +
      '<div class="counter"><span id="charcount">0</span> characters</div>'+submitRow()+'</div>';
  }
  function submitRow() {
    var label;
    if (S.config.choiceMode === "queue") label = (S.taskIndex === S.queue.length - 1) ? (W() && S.r < S.rounds.length - 1 ? "Submit & finish round " + rnum() : "Submit & finish") : "Submit & next task →";
    else label = (S.roundIndex >= maxRounds() - 1) ? "Submit (final round) →" : "Submit & choose next task →";
    return '<div class="submit-row"><button type="button" id="btn-submit" class="btn big">' + label + '</button>' +
      '<span class="note">You cannot return to this task after submitting.</span></div>';
  }

  var editTimer = null;
  function wireResponse(i, it) {
    var d = S.drafts[i], ta = $("rationale"), cc = $("charcount");
    if (ta) {
      if (cc) cc.textContent = ta.value.length;
      ta.oninput = function(){ d.rationale = ta.value; if(cc) cc.textContent = ta.value.length; clearTimeout(editTimer); editTimer = setTimeout(function(){ logEvent("field_edit",{index:i,length:ta.value.length}); },1500); };
    }
    if (it.type === "easy") {
      document.querySelectorAll(".reco").forEach(function(b){ b.onclick = function(){ d.decision = b.getAttribute("data-reco"); document.querySelectorAll(".reco").forEach(function(x){x.classList.remove("active");}); b.classList.add("active"); logEvent("decision_set",{index:i,type:"easy",decision:d.decision}); }; });
    } else {
      document.querySelectorAll(".stock.selectable").forEach(function(card){ card.onclick = function(){ var tk=card.getAttribute("data-ticker"); d.decision=tk; document.querySelectorAll(".stock.selectable").forEach(function(x){x.classList.remove("picked");}); card.classList.add("picked"); var r=card.querySelector("input[type=radio]"); if(r) r.checked=true; logEvent("decision_set",{index:i,type:"hard",decision:tk}); }; });
    }
    var sb = $("btn-submit"); if (sb) sb.onclick = function(){ trySubmitTask(i, it); };
  }
  function trySubmitTask(i, it) {
    if (S.submittedIdx[i]) return;
    var d = S.drafts[i];
    if (!d.decision) { toast(it.type==="easy" ? "Please choose BUY or SELL." : "Please choose one company."); return; }
    if (!d.rationale.trim()) { toast("Please write a rationale before submitting."); return; }
    S.submittedIdx[i] = true;
    post("/api/task_submit", { sessionId:S.sessionId, index:gi(i), type:it.type, stimulusId:it.stimulusId, decision:d.decision, rationale:d.rationale, auto:false });
    afterTaskSubmitted(i);
  }

  /* ---------- AI panel ---------- */
  function setupAI() {
    if (S.aiSetup) return; S.aiSetup = true;
    $("ai-title").textContent = S.config.assistant.panelTitle;
    var ta = $("ai-text"); ta.placeholder = S.config.assistant.inputPlaceholder;
    ta.addEventListener("keydown", function(e){ if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); sendAI(); } });
    ta.addEventListener("input", function(){ ta.style.height="auto"; ta.style.height=Math.min(140, ta.scrollHeight)+"px"; });
    $("ai-send").onclick = sendAI;
  }
  function resetAIForTask(it) {
    S.aiHistory = [];
    $("ai-log").innerHTML = "";
    var c = stimFor(it);
    var what = it.type === "hard" ? ("the three companies (" + c.companies.map(function(x){return x.ticker;}).join(", ") + ")") : (c.ticker + " (" + c.name + ")");
    addHint("New task. The assistant can discuss " + what + ". Every message is recorded.");
  }
  function addHint(text){ var d=document.createElement("div"); d.className="msg system-hint"; d.textContent=text; $("ai-log").appendChild(d); }
  function addMsg(role, text){ var d=document.createElement("div"); d.className="msg "+role; d.textContent=text; $("ai-log").appendChild(d); $("ai-log").scrollTop=$("ai-log").scrollHeight; return d; }
  async function sendAI() {
    if (S.aiBusy || S.finished) return;
    var ta = $("ai-text"), text = ta.value.trim(); if (!text) return;
    ta.value=""; ta.style.height="auto";
    addMsg("user", text); S.aiHistory.push({role:"user", content:text});
    logEvent("ai_message_sent", { index:S.taskIndex, length:text.length });
    S.aiBusy = true; $("ai-send").disabled = true;
    var typing = addMsg("assistant typing", "thinking…");
    var it = S.queue[S.taskIndex];
    try {
      var r = await post("/api/chat", { sessionId:S.sessionId, messages:S.aiHistory, taskType:it.type, stimulusId:it.stimulusId });
      var data = await r.json(); typing.remove();
      if (!r.ok) addHint(data.error || "The assistant is unavailable right now.");
      else { addMsg("assistant", data.text || "(no response)"); S.aiHistory.push({role:"assistant", content:data.text||""}); }
    } catch(e){ typing.remove(); addHint("Network error contacting the assistant."); }
    finally { S.aiBusy=false; $("ai-send").disabled=false; $("ai-text").focus(); }
  }

  /* ---------- survey + finish ---------- */
  function goToSurvey() {
    if (S.finished) return;
    clearInterval(S.timerId);
    renderSurvey(); show("screen-survey");
  }
  /* generic question rendering: scale | text | number | choice */
  function questionsHtml(qs) {
    return qs.map(function(q){
      var lab = '<div class="label">'+esc(q.label)+(q.required?'<span class="req">*</span>':'')+'</div>';
      if (q.type === "scale") {
        var opts = "";
        for (var v=q.min; v<=q.max; v++) opts += '<span class="opt"><input type="radio" id="'+q.id+"_"+v+'" name="'+q.id+'" value="'+v+'"><label for="'+q.id+"_"+v+'">'+v+'</label></span>';
        return '<div class="sq">'+lab+'<div class="scale">'+opts+'</div>' +
          '<div class="scale-ends"><span>'+esc(q.minLabel||"")+'</span><span>'+esc(q.maxLabel||"")+'</span></div></div>';
      }
      if (q.type === "choice") {
        return '<div class="sq">'+lab+'<div class="choice-list">'+q.options.map(function(o,oi){
          return '<label><input type="radio" name="'+q.id+'" value="'+esc(o)+'">'+esc(o)+'</label>'; }).join("")+'</div></div>';
      }
      if (q.type === "short" || q.type === "email") {
        return '<div class="sq">'+lab+'<input class="short-input" type="'+(q.type==="email"?"email":"text")+'" data-sid="'+q.id+'" autocomplete="'+(q.autocomplete||"off")+'" maxlength="200"></div>';
      }
      if (q.type === "number") {
        return '<div class="sq">'+lab+'<input type="number" data-sid="'+q.id+'" min="'+(q.min!=null?q.min:"")+'" max="'+(q.max!=null?q.max:"")+'" step="1"></div>';
      }
      return '<div class="sq">'+lab+'<textarea data-sid="'+q.id+'"></textarea></div>';
    }).join("");
  }
  function collectAnswers(qs) {
    var answers = {}, missing = [], bad = [];
    qs.forEach(function(q){
      var v = null;
      if (q.type === "scale") { var sel = document.querySelector('input[name="'+q.id+'"]:checked'); if (sel) v = parseInt(sel.value,10); }
      else if (q.type === "choice") { var c = document.querySelector('input[name="'+q.id+'"]:checked'); if (c) v = c.value; }
      else if (q.type === "number") { var n = document.querySelector('input[data-sid="'+q.id+'"]'); if (n && n.value !== "") { v = Number(n.value); if (isNaN(v) || (q.min!=null && v<q.min) || (q.max!=null && v>q.max)) { bad.push(q); v = null; } } }
      else if (q.type === "short" || q.type === "email") { var si = document.querySelector('input[data-sid="'+q.id+'"]'); if (si && si.value.trim()) { v = si.value.trim(); if (q.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { bad.push(q); v = null; } } }
      else { var ta = document.querySelector('textarea[data-sid="'+q.id+'"]'); if (ta && ta.value.trim()) v = ta.value.trim(); }
      if (v !== null) answers[q.id] = v; else if (q.required) missing.push(q);
    });
    return { answers: answers, missing: missing, bad: bad };
  }
  function renderPresurvey() {
    var ps = S.config.presurvey;
    $("presurvey-title").textContent = ps.title; $("presurvey-intro").textContent = ps.intro || "";
    $("btn-presurvey").textContent = ps.submitLabel || "Continue →";
    $("presurvey-questions").innerHTML = questionsHtml(ps.questions);
    $("btn-presurvey").onclick = async function(){
      var r = collectAnswers(ps.questions);
      if (r.bad.length) { toast(r.bad[0].type === "email" ? "Please enter a valid email address." : "Please enter a valid value."); return; }
      if (r.missing.length) { toast("Please answer every question marked *."); return; }
      post("/api/presurvey", { sessionId:S.sessionId, answers:r.answers });
      renderInstructions(); show("screen-instructions");
    };
  }
  function renderBeliefs() {
    var bs = S.config.beliefs;
    $("beliefs-title").textContent = fillR(bs.title); $("beliefs-intro").textContent = fillR(bs.intro || "");
    $("btn-beliefs").textContent = bs.submitLabel || "Continue →";
    $("beliefs-questions").innerHTML = questionsHtml(bs.questions);
    $("btn-beliefs").onclick = function(){
      var r = collectAnswers(bs.questions);
      if (r.missing.length) { toast("Please answer every question marked *."); return; }
      post("/api/beliefs", { sessionId:S.sessionId, round: W() ? rnum() : null, answers:r.answers });
      renderPlanner(); show("screen-planner");
    };
  }
  function renderSurvey() {
    var sv = S.config.survey;
    $("survey-title").textContent = sv.title; $("survey-intro").textContent = sv.intro;
    $("btn-survey").textContent = sv.submitLabel;
    $("survey-questions").innerHTML = questionsHtml(sv.questions);
    $("btn-survey").onclick = submitSurvey;
  }
  async function submitSurvey() {
    var sv = S.config.survey, r = collectAnswers(sv.questions);
    if (r.bad.length) { toast("Please enter a valid value (e.g. your age in years)."); return; }
    if (r.missing.length) { toast("Please answer every question marked *."); return; }
    await post("/api/survey", { sessionId:S.sessionId, answers:r.answers });
    finishUp();
  }
  async function finishUp() {
    S.finished = true;
    try { var r = await post("/api/finish", { sessionId:S.sessionId, reason:"complete" }); var d = await r.json(); renderDone(d.completionCode, d.score); }
    catch(e){ renderDone(null); }
  }
  function renderDone(code, score) {
    var c = S.config.completion;
    $("done-title").textContent = c.title;
    $("done-body").innerHTML = c.body.map(function(p){ return "<p>"+esc(p)+"</p>"; }).join("");
    if (score && c.resultTemplate && c.showResult !== false) {
      var t = c.resultTemplate.replace("{points}", score.points).replace("{correct}", score.nCorrect).replace("{wrong}", score.nWrong).replace("{unfinished}", score.nUnfinished);
      if (c.showSelection) t += " " + (score.selectedForPayment ? (c.selectedTemplate||"").replace("{usd}", Number(score.bonusUSD).toFixed(2)) : (c.notSelectedTemplate||""));
      $("done-body").innerHTML = "<p><strong>"+esc(t)+"</strong></p>" + $("done-body").innerHTML;
    }
    if (c.showCompletionCode && code) $("done-code").textContent = "Completion code: " + code;
    show("screen-done");
  }

  window.addEventListener("beforeunload", function(){ if (S.sessionId && !S.finished && S.taskIndex >= 0) logEvent("page_hide", { taskIndex:S.taskIndex }); });

  init();
})();
