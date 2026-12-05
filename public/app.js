// ZAHR Études — interface de chat
const $ = (id) => document.getElementById(id);
const state = {
  me: null,
  convs: [],
  files: [],
  conv: null, // { id, title, docIds, display }
  selected: new Set(), // documents à joindre au prochain message
  uploading: [], // noms en cours d'envoi
  mode: "question",
  sending: false,
};
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- API ----------
// En ligne, le serveur est une fonction Supabase : on s'identifie avec un jeton gardé dans le navigateur.
const API = window.ZAHR_API || "";
const TOKEN_KEY = "zahr-token";
const authHeaders = () => {
  const t = localStorage.getItem(TOKEN_KEY);
  return t ? { "x-zahr-token": t } : {};
};
async function api(path, opts = {}) {
  const isForm = opts.body instanceof FormData;
  const res = await fetch(API + path, {
    credentials: "same-origin",
    ...opts,
    headers: { ...authHeaders(), ...(opts.body && !isForm ? { "Content-Type": "application/json" } : {}) },
    body: opts.body && !isForm ? JSON.stringify(opts.body) : opts.body,
  });
  if (res.status === 401 && path !== "/api/login") {
    showLogin();
    throw new Error("Non connecté");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

function toast(msg, ms = 2600) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------- Points d'expérience et série ----------
const LEVELS = ["🌱 Graine", "🌿 Pousse", "🌼 Bourgeon", "🌸 Fleur", "🌺 Floraison", "🏵️ ZAHR"];
const xpKey = () => `zahr-xp-${state.me?.key}`;
function xpData() {
  try {
    return JSON.parse(localStorage.getItem(xpKey())) || { xp: 0, streak: 0, lastDay: "", seen: {} };
  } catch {
    return { xp: 0, streak: 0, lastDay: "", seen: {} };
  }
}
function saveXp(d) {
  localStorage.setItem(xpKey(), JSON.stringify(d));
  renderXp(true);
}
function addXp(n, why) {
  const d = xpData();
  const before = Math.floor(d.xp / 100);
  d.xp += n;
  saveXp(d);
  if (Math.floor(d.xp / 100) > before) {
    toast(`🎉 Niveau supérieur : ${LEVELS[Math.min(LEVELS.length - 1, Math.floor(d.xp / 100))]} !`, 3500);
    confetti();
  } else if (why) toast(`+${n} XP · ${why}`);
}
function bumpStreak() {
  const d = xpData();
  const day = new Date().toISOString().slice(0, 10);
  if (d.lastDay === day) return;
  const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  d.streak = d.lastDay === y ? d.streak + 1 : 1;
  d.lastDay = day;
  saveXp(d);
  if (d.streak > 1) toast(`🔥 ${d.streak} jours de révision d'affilée !`);
}
function renderXp(animate) {
  const d = xpData();
  const lvl = Math.min(LEVELS.length - 1, Math.floor(d.xp / 100));
  const pill = $("xpPill");
  pill.textContent = `${d.streak > 0 ? `🔥 ${d.streak}  ·  ` : ""}${LEVELS[lvl]} · ${d.xp} XP`;
  if (animate) {
    pill.classList.remove("pop");
    void pill.offsetWidth;
    pill.classList.add("pop");
  }
}

// ---------- Confettis ----------
function confetti() {
  const c = $("confetti");
  const ctx = c.getContext("2d");
  c.width = innerWidth;
  c.height = innerHeight;
  const colors = ["#4E6B5B", "#8FB39D", "#A9C2B0", "#DCE6DE", "#E8C872", "#26332C"];
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200,
    y: innerHeight * 0.45,
    vx: (Math.random() - 0.5) * 16,
    vy: -Math.random() * 15 - 5,
    r: Math.random() * 6 + 4,
    rot: Math.random() * 6,
    vr: (Math.random() - 0.5) * 0.3,
    col: colors[(Math.random() * colors.length) | 0],
  }));
  let frame = 0;
  (function tick() {
    ctx.clearRect(0, 0, c.width, c.height);
    for (const p of parts) {
      p.vy += 0.45;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.col;
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      ctx.restore();
    }
    if (++frame < 160) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, c.width, c.height);
  })();
}

// ---------- Rendu Markdown + maths ----------
function renderMarkdown(md) {
  if (!window.marked) return `<p>${esc(md).replace(/\n/g, "<br>")}</p>`;
  const maths = [];
  const safe = md.replace(
    /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)[^$\n]+?\$/g,
    (m) => `@@MATH${maths.push(m) - 1}@@`,
  );
  let html = marked.parse(safe, { gfm: true });
  html = html.replace(/@@MATH(\d+)@@/g, (_, i) => esc(maths[Number(i)]));
  return window.DOMPurify ? DOMPurify.sanitize(html) : html;
}
function typeset(el) {
  if (!window.renderMathInElement) return;
  renderMathInElement(el, {
    delimiters: [
      { left: "$$", right: "$$", display: true },
      { left: "\\[", right: "\\]", display: true },
      { left: "\\(", right: "\\)", display: false },
      { left: "$", right: "$", display: false },
    ],
    throwOnError: false,
  });
}

// Découpe le texte en morceaux Markdown et en QCM (```qcm {...} ```).
function renderRich(container, text, final) {
  container.innerHTML = "";
  const re = /```qcm\s*([\s\S]*?)```/g;
  let last = 0;
  let m;
  const addMd = (md) => {
    if (!md.trim()) return;
    const div = document.createElement("div");
    div.innerHTML = renderMarkdown(md);
    container.appendChild(div);
  };
  while ((m = re.exec(text))) {
    addMd(text.slice(last, m.index));
    let quiz = null;
    try {
      quiz = JSON.parse(m[1]);
    } catch {}
    if (quiz?.questions?.length) container.appendChild(buildQuiz(quiz));
    else addMd("```\n" + m[1] + "\n```");
    last = re.lastIndex;
  }
  const rest = text.slice(last);
  const open = rest.indexOf("```qcm");
  if (open >= 0) {
    // QCM en cours d'écriture
    addMd(rest.slice(0, open));
    const n = (rest.match(/"q"\s*:/g) || []).length;
    const ph = document.createElement("div");
    ph.className = "quiz";
    ph.innerHTML = `<div class="quiz-head"><div class="t">🎯 Je prépare ton QCM… <span>${n} question${n > 1 ? "s" : ""}</span></div>
      <div class="quiz-progress"><div style="width:${Math.min(95, n * 12)}%"></div></div></div>`;
    container.appendChild(ph);
  } else addMd(rest);
  if (final) typeset(container);
}

// ---------- QCM interactif ----------
function quizHash(q) {
  let h = 0;
  const s = JSON.stringify(q);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
}
function buildQuiz(quiz) {
  const el = document.createElement("div");
  el.className = "quiz";
  const qs = quiz.questions.filter((q) => Array.isArray(q.choix) && q.choix.length);
  const hash = quizHash(quiz);
  let i = 0;
  let score = 0;
  const missed = [];

  const head = () => `<div class="quiz-head"><div class="t">🎯 ${esc(quiz.titre || "QCM")}
      <span>${Math.min(i + 1, qs.length)} / ${qs.length}</span></div>
      <div class="quiz-progress"><div style="width:${(i / qs.length) * 100}%"></div></div></div>`;

  function showQuestion() {
    const q = qs[i];
    el.innerHTML = `${head()}<div class="quiz-body">
      <p class="quiz-q">${esc(q.q)}</p>
      <div class="choices">${q.choix
        .map((c, k) => `<button class="choice" data-k="${k}"><span class="letter">${"ABCDEF"[k]}</span><span>${esc(c)}</span></button>`)
        .join("")}</div>
      <div class="slot"></div></div>`;
    typeset(el);
    el.querySelectorAll(".choice").forEach((b) => (b.onclick = () => answer(Number(b.dataset.k))));
  }

  function answer(k) {
    const q = qs[i];
    const ok = k === Number(q.bonne);
    el.querySelectorAll(".choice").forEach((b) => {
      const kk = Number(b.dataset.k);
      b.disabled = true;
      if (kk === Number(q.bonne)) b.classList.add("good");
      else if (kk === k) b.classList.add("bad");
      else b.classList.add("dim");
    });
    if (ok) {
      score++;
      const d = xpData();
      const key = `${hash}:${i}`;
      if (!d.seen[key]) {
        d.seen[key] = 1;
        saveXp(d);
        addXp(10, "bonne réponse");
      }
    } else missed.push(q.q);
    const last = i === qs.length - 1;
    el.querySelector(".slot").innerHTML = `<div class="feedback"><b>${ok ? pick(["✅ Bien joué !", "✅ Exactement !", "✅ Parfait !", "✅ Bravo !"]) : pick(["❌ Pas tout à fait…", "❌ Raté, mais c'est comme ça qu'on apprend !", "❌ Presque !"])}</b>${esc(q.explication || "")}</div>
      <div class="quiz-foot"><button class="btn primary next">${last ? "Voir mon score 🏁" : "Question suivante →"}</button></div>`;
    typeset(el.querySelector(".slot"));
    el.querySelector(".next").onclick = () => {
      i++;
      i < qs.length ? showQuestion() : showEnd();
    };
  }

  function showEnd() {
    const pct = Math.round((score / qs.length) * 100);
    const msg =
      pct === 100 ? ["Sans faute ! 🏆", "Tu maîtrises ce chapitre."]
      : pct >= 70 ? ["Très bien ! 🌸", "Encore un petit effort et c'est parfait."]
      : pct >= 40 ? ["Pas mal ! 🌿", "Revois les points ratés et retente."]
      : ["On s'accroche ! 🌱", "Demande à Zahr de te réexpliquer, puis réessaie."];
    el.innerHTML = `${head().replace(/width:[\d.]+%/, "width:100%")}<div class="quiz-end">
      <div class="score-ring" style="--p:${pct}"><span>${score}/${qs.length}</span></div>
      <h4>${msg[0]}</h4><p>${msg[1]}</p>
      <div class="quiz-foot" style="justify-content:center">
        <button class="btn retry">🔁 Recommencer</button>
        ${missed.length ? `<button class="btn explain">🧠 Réexplique mes erreurs</button>` : ""}
        <button class="btn primary harder">🚀 QCM plus difficile</button>
      </div></div>`;
    if (pct >= 70) confetti();
    el.querySelector(".retry").onclick = () => {
      i = 0; score = 0; missed.length = 0;
      showQuestion();
    };
    el.querySelector(".harder").onclick = () =>
      sendPreset("qcm", `Fais-moi un nouveau QCM plus difficile sur le même sujet (j'ai eu ${score}/${qs.length}).`);
    const ex = el.querySelector(".explain");
    if (ex) ex.onclick = () =>
      sendPreset("explique", `J'ai raté ces questions du QCM, réexplique-moi les notions concernées :\n- ${missed.join("\n- ")}`);
  }
  const pick = (a) => a[(Math.random() * a.length) | 0];
  showQuestion();
  return el;
}

// ---------- Messages ----------
const MODE_LABELS = { explique: "🧠 Explique", fiche: "📝 Fiche", qcm: "🎯 QCM", corrige: "✏️ Corrige" };

function addUserMessage(m) {
  const el = document.createElement("div");
  el.className = "msg user";
  const tags = [
    MODE_LABELS[m.mode] ? `<span class="tag">${MODE_LABELS[m.mode]}</span>` : "",
    ...(m.files || []).map((f) => `<span class="tag">📎 ${esc(f)}</span>`),
  ].join("");
  el.innerHTML = `${tags ? `<div class="tags">${tags}</div>` : ""}${m.text ? `<div class="bubble">${esc(m.text)}</div>` : ""}`;
  $("messages").appendChild(el);
}

function sourcesHtml(blocks) {
  const seen = new Map();
  for (const b of blocks || [])
    for (const c of b.cites || []) {
      const k = `${c.doc}|${c.page}`;
      if (!seen.has(k)) seen.set(k, c);
    }
  if (!seen.size) return "";
  return `<div class="sources">${[...seen.values()]
    .map((c) => `<span class="source" title="« ${esc(c.quote.trim().slice(0, 280))} »">📄 ${esc(c.doc)} · p. ${esc(c.page)}</span>`)
    .join("")}</div>`;
}

function addAssistantMessage(m) {
  const el = document.createElement("div");
  el.className = "msg assistant";
  el.innerHTML = `<div class="mark"><svg viewBox="34 34 188 188"><use href="#petals"/></svg></div>
    <div class="answer">
      <details class="thinking hidden"><summary>💭 Voir le raisonnement</summary><div></div></details>
      <div class="content"></div><div class="src"></div><div class="meta"></div>
    </div>`;
  $("messages").appendChild(el);
  const view = {
    el,
    thinking(on) { el.querySelector(".mark").classList.toggle("thinking", on); },
    setThinking(t) {
      const d = el.querySelector("details");
      d.classList.toggle("hidden", !t);
      d.querySelector("div").textContent = t;
    },
    setText(text, final) { renderRich(el.querySelector(".content"), text, final); },
    setHtml(html) { el.querySelector(".content").innerHTML = html; },
    setSources(blocks) { el.querySelector(".src").innerHTML = sourcesHtml(blocks); },
    setMeta(t) { el.querySelector(".meta").textContent = t; },
  };
  if (m.blocks) {
    view.setThinking(m.thinking || "");
    view.setText(m.blocks.map((b) => b.text).join(""), true);
    view.setSources(m.blocks);
    if (m.cost != null) view.setMeta(`≈ ${m.cost.toFixed(3)} $`);
  }
  return view;
}

function renderConversation() {
  const display = state.conv?.display || [];
  $("welcome").classList.toggle("hidden", display.length > 0);
  $("messages").innerHTML = "";
  for (const m of display) (m.role === "user" ? addUserMessage : addAssistantMessage)(m);
  $("convTitle").textContent = display.length ? state.conv.title : "";
  scrollDown(true);
  renderChips();
}
function scrollDown(force) {
  const s = $("scroller");
  if (force || s.scrollHeight - s.scrollTop - s.clientHeight < 220) s.scrollTop = s.scrollHeight;
}

// ---------- Barre latérale ----------
function renderConvs() {
  const ul = $("convList");
  ul.innerHTML = "";
  for (const c of state.convs) {
    const li = document.createElement("li");
    li.className = state.conv?.id === c.id ? "active" : "";
    li.innerHTML = `<span class="name">${esc(c.title)}</span><button class="del" title="Supprimer">✕</button>`;
    li.onclick = () => openConv(c.id);
    li.querySelector(".del").onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Supprimer la discussion « ${c.title} » ?`)) return;
      await api(`/api/convs/${c.id}`, { method: "DELETE" });
      if (state.conv?.id === c.id) state.conv = null;
      await loadConvs();
      if (!state.conv) await ensureConv();
    };
    ul.appendChild(li);
  }
}

function renderFiles() {
  const ul = $("fileList");
  ul.innerHTML = "";
  $("fileCount").textContent = state.files.length ? `· ${state.files.length}` : "";
  $("noFiles").classList.toggle("hidden", state.files.length > 0);
  for (const f of state.files) {
    const li = document.createElement("li");
    li.title = "Ajouter à la discussion";
    li.innerHTML = `<span class="name">${f.kind === "document" ? "📄" : "🖼️"} ${esc(f.name)}</span><button class="del" title="Supprimer">✕</button>`;
    li.onclick = () => attach(f.id);
    li.querySelector(".del").onclick = async (e) => {
      e.stopPropagation();
      if (!confirm(`Supprimer « ${f.name} » de ta bibliothèque ?`)) return;
      await api(`/api/files/${f.id}`, { method: "DELETE" });
      state.selected.delete(f.id);
      await loadFiles();
    };
    ul.appendChild(li);
  }
}
function attach(id) {
  if (state.conv?.docIds.includes(id)) return toast("Ce document est déjà dans la discussion 👍");
  state.selected.add(id);
  renderChips();
  $("sidebar").classList.remove("open");
  $("question").focus();
}

function renderChips() {
  const sent = state.conv?.docIds || [];
  const byId = Object.fromEntries(state.files.map((f) => [f.id, f]));
  const box = $("attached");
  box.innerHTML = [
    ...sent.filter((id) => byId[id]).map((id) => `<span class="chip sent" title="Déjà lu par Zahr dans cette discussion"><span class="n">✓ ${esc(byId[id].name)}</span></span>`),
    ...[...state.selected].filter((id) => byId[id]).map((id) => `<span class="chip"><span class="n">${byId[id].kind === "document" ? "📄" : "🖼️"} ${esc(byId[id].name)}</span><button data-id="${id}" title="Retirer">✕</button></span>`),
    ...state.uploading.map((n) => `<span class="chip loading"><span class="n">⏳ ${esc(n)}</span></span>`),
  ].join("");
  box.querySelectorAll("button[data-id]").forEach((b) => (b.onclick = () => { state.selected.delete(b.dataset.id); renderChips(); }));
}

async function renderProfile() {
  const me = (state.me = await api("/api/me"));
  $("profile").innerHTML = `<div class="who"><div class="avatar">${esc(me.name[0])}</div>
      <div><strong>${esc(me.name)}</strong>${LEVELS[Math.min(LEVELS.length - 1, Math.floor(xpData().xp / 100))]}</div></div>
    <button class="link" id="logout">Se déconnecter</button>`;
  if (!$("statsCard").classList.contains("hidden")) fillStats(me);
  $("logout").onclick = async () => {
    await api("/api/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    location.reload();
  };
}

// ---------- Chargement ----------
async function loadConvs() {
  state.convs = await api("/api/convs");
  renderConvs();
}
async function loadFiles() {
  state.files = await api("/api/files");
  renderFiles();
  renderChips();
}
async function openConv(id) {
  if (!$("studio").classList.contains("hidden")) closeStudio();
  state.conv = await api(`/api/convs/${id}`);
  state.selected.clear();
  renderConvs();
  renderConversation();
  $("sidebar").classList.remove("open");
}
async function ensureConv() {
  const empty = state.convs.find((c) => c.title === "Nouvelle discussion");
  if (empty) return openConv(empty.id);
  const c = await api("/api/convs", { method: "POST" });
  await loadConvs();
  return openConv(c.id);
}

// ---------- Fichiers ----------
async function uploadFiles(list) {
  const files = [...list];
  if (!files.length) return;
  state.uploading.push(...files.map((f) => f.name));
  renderChips();
  try {
    for (let i = 0; i < files.length; i += 10) {
      const fd = new FormData();
      files.slice(i, i + 10).forEach((f) => fd.append("files", f, f.name));
      const r = await api("/api/files", { method: "POST", body: fd });
      r.added.forEach((f) => state.selected.add(f.id));
      if (r.errors.length) toast(r.errors.join(" · "), 5000);
    }
  } catch (e) {
    toast(e.message, 4000);
  } finally {
    state.uploading = [];
    await loadFiles();
  }
}

// ---------- Envoi d'une question ----------
const WAITING = [
  "Je feuillette ton cours…",
  "Je cherche la meilleure explication…",
  "Je relis les passages importants…",
  "Je prépare quelque chose de clair…",
  "Je vérifie mes calculs…",
  "J'organise mes idées…",
];

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
}
function sendPreset(mode, text) {
  setMode(mode);
  $("question").value = text;
  ask();
}

async function ask() {
  if (state.sending || !state.conv) return;
  if (state.uploading.length) return toast("Patiente, tes fichiers sont en cours d'envoi…");
  const text = $("question").value.trim();
  const fileIds = [...state.selected];
  if (!text && !fileIds.length) return $("question").focus();
  const mode = state.mode;
  const deep = $("deep").checked;

  state.sending = true;
  $("sendBtn").disabled = true;
  $("welcome").classList.add("hidden");
  const byId = Object.fromEntries(state.files.map((f) => [f.id, f]));
  addUserMessage({ text, mode, files: fileIds.map((id) => byId[id]?.name).filter(Boolean) });
  const view = addAssistantMessage({});
  view.thinking(true);
  let w = 0;
  view.setHtml(`<span class="typing">${WAITING[0]}</span>`);
  const waitTimer = setInterval(() => {
    if (!answer) view.setHtml(`<span class="typing">${WAITING[++w % WAITING.length]}</span>`);
  }, 2600);
  $("question").value = "";
  autosize();
  state.selected.clear();
  renderChips();
  scrollDown(true);

  let answer = "";
  let thinking = "";
  let pending = false;
  const repaint = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      view.setThinking(thinking);
      if (answer) view.setText(answer, false);
      scrollDown();
    });
  };

  try {
    const res = await fetch(`${API}/api/convs/${state.conv.id}/ask`, {
      method: "POST",
      credentials: "same-origin",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ text, mode, deep, fileIds }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Erreur ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let finished = false;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (!line.startsWith("data: ")) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === "text") { answer += ev.text; repaint(); }
        else if (ev.type === "thinking") { thinking += ev.text; repaint(); }
        else if (ev.type === "error") throw new Error(ev.error);
        else if (ev.type === "done") {
          finished = true;
          await new Promise(requestAnimationFrame);
          view.setThinking(ev.thinking);
          view.setText(ev.blocks.map((b) => b.text).join(""), true);
          view.setSources(ev.blocks);
          view.setMeta(`≈ ${ev.cost.toFixed(3)} $`);
        }
      }
    }
    if (!finished) throw new Error("La connexion a été coupée avant la fin de la réponse.");
    bumpStreak();
    addXp(2);
    state.conv = await api(`/api/convs/${state.conv.id}`);
    $("convTitle").textContent = state.conv.title;
    renderChips();
    await loadConvs();
  } catch (e) {
    view.setHtml(`<div class="err">⚠️ ${esc(e.message)}</div>`);
    if (text) $("question").value = text;
    fileIds.forEach((id) => state.selected.add(id));
    renderChips();
  } finally {
    clearInterval(waitTimer);
    view.thinking(false);
    state.sending = false;
    $("sendBtn").disabled = false;
    renderProfile().catch(() => {});
  }
}

// ---------- Connexion et démarrage ----------
function showLogin() {
  $("app").classList.add("hidden");
  $("login").classList.remove("hidden");
}
async function start() {
  try {
    await renderProfile();
  } catch {
    return showLogin();
  }
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  const h = new Date().getHours();
  const name = state.me.name.charAt(0).toUpperCase() + state.me.name.slice(1);
  $("greeting").textContent = `${h < 18 && h >= 5 ? "Salut" : "Bonsoir"} ${name} 👋`;
  renderXp();
  await Promise.all([loadConvs(), loadFiles()]);
  await ensureConv();
}

// Connexion en deux temps : prénom + code secret ; un nouveau prénom crée son espace.
let creating = false;
function setCreating(on, name) {
  creating = on;
  $("inviteField").classList.toggle("hidden", !on);
  $("loginInvite").required = on;
  $("loginBack").classList.toggle("hidden", !on);
  $("loginName").readOnly = on;
  $("codeLabel").textContent = on ? "Choisis ton code secret (4 caractères min.)" : "Ton code secret";
  $("loginCode").autocomplete = on ? "new-password" : "current-password";
  $("loginBtn").textContent = on ? "Créer mon espace 🌸" : "Entrer";
  $("loginSub").textContent = on
    ? `Bienvenue ${name} ! C'est ta première fois : crée ton espace perso.`
    : "Ton tuteur IA pour réviser malin.";
  if (on) $("loginInvite").focus();
}
$("loginBack").onclick = () => {
  setCreating(false);
  $("loginError").textContent = "";
  $("loginName").focus();
};
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  const body = { name: $("loginName").value, code: $("loginCode").value };
  if (creating) body.invite = $("loginInvite").value;
  try {
    const r = await api("/api/login", { method: "POST", body });
    if (r.needInvite) return setCreating(true, r.name);
    if (r.token) localStorage.setItem(TOKEN_KEY, r.token);
    setCreating(false);
    await start();
  } catch (err) {
    $("loginError").textContent = err.message;
  }
};
$("newConv").onclick = async () => {
  // Réutilise une discussion encore vide plutôt que d'en empiler.
  const empty = state.convs.find((c) => c.title === "Nouvelle discussion");
  const id = empty ? empty.id : (await api("/api/convs", { method: "POST" })).id;
  await loadConvs();
  await openConv(id);
  $("question").focus();
};
$("menuBtn").onclick = () => $("sidebar").classList.add("open");
$("closeSidebar").onclick = $("scrim").onclick = () => $("sidebar").classList.remove("open");
$("askForm").onsubmit = (e) => { e.preventDefault(); ask(); };

function autosize() {
  const t = $("question");
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 220) + "px";
}
$("question").addEventListener("input", autosize);
$("question").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); }
});
document.querySelectorAll("#modes button").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
document.querySelectorAll("#suggestions button").forEach(
  (b) =>
    (b.onclick = () => {
      setMode(b.dataset.mode);
      $("question").value = b.dataset.text;
      autosize();
      $("question").focus();
      if (!state.selected.size && !(state.conv?.docIds || []).length && b.dataset.mode !== "corrige")
        toast("Ajoute un cours avec ＋ ou précise le sujet, puis envoie !", 3500);
      if (b.dataset.mode === "corrige") $("plusMenu").classList.remove("hidden");
    }),
);

// Menu ＋
$("plusBtn").onclick = (e) => { e.stopPropagation(); $("plusMenu").classList.toggle("hidden"); };
document.addEventListener("click", (e) => { if (!e.target.closest(".plus-wrap")) $("plusMenu").classList.add("hidden"); });
$("uploadBtn").onclick = () => { $("plusMenu").classList.add("hidden"); $("fileInput").click(); };
$("fileInput").onchange = (e) => { uploadFiles(e.target.files); e.target.value = ""; };
$("libraryBtn").onclick = () => {
  $("plusMenu").classList.add("hidden");
  if (!state.files.length) return toast("Ta bibliothèque est vide : importe d'abord un fichier.");
  const sent = new Set(state.conv?.docIds || []);
  $("libraryList").innerHTML = state.files
    .map((f) => `<li><label style="display:flex;gap:.5rem;align-items:center;flex:1;cursor:pointer">
      <input type="checkbox" value="${f.id}" ${state.selected.has(f.id) || sent.has(f.id) ? "checked" : ""} ${sent.has(f.id) ? "disabled" : ""}>
      <span class="name">${f.kind === "document" ? "📄" : "🖼️"} ${esc(f.name)}</span></label></li>`)
    .join("");
  $("libraryDialog").showModal();
};
$("libraryDialog").addEventListener("close", () => {
  if ($("libraryDialog").returnValue !== "ok") return;
  $("libraryList").querySelectorAll("input:not(:disabled)").forEach((i) => (i.checked ? state.selected.add(i.value) : state.selected.delete(i.value)));
  renderChips();
});

// Glisser-déposer et coller une capture
let dragDepth = 0;
document.addEventListener("dragenter", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { dragDepth++; $("dropOverlay").classList.remove("hidden"); } });
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("dropOverlay").classList.add("hidden"); } });
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").classList.add("hidden");
  if (!$("app").classList.contains("hidden")) uploadFiles(e.dataTransfer?.files || []);
});
document.addEventListener("paste", (e) => {
  if ($("app").classList.contains("hidden")) return;
  const images = [...(e.clipboardData?.items || [])]
    .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
    .map((it) => {
      const f = it.getAsFile();
      const stamp = new Date().toLocaleTimeString("fr-FR").replace(/:/g, "h").slice(0, 5);
      return new File([f], `Capture ${stamp}.${f.type.split("/")[1] || "png"}`, { type: f.type });
    });
  if (images.length) { e.preventDefault(); uploadFiles(images); toast("📸 Capture ajoutée !"); }
});

window.addEventListener("load", start);

// ---------- Rubrique : logo ZAHR en 3D ----------
let studio = null;
async function openStudio() {
  $("sidebar").classList.remove("open");
  $("studio").classList.remove("hidden");
  if (studio) return;
  $("studioLoading").classList.remove("hidden");
  $("studioLoading").textContent = "Chargement de la 3D…";
  try {
    const { mount, THEMES } = await import("./logo3d.js");
    studio = mount($("stage"), { onTap: toggleStats });
    $("studioLoading").classList.add("hidden");
    $("tapHint").classList.remove("hidden");
    const box = $("themes");
    box.innerHTML = Object.entries(THEMES)
      .map(([id, t], i) => `<button class="pill${i === 0 ? " on" : ""}" data-theme="${id}"><i style="background:${t.petal};box-shadow:inset -6px 0 0 ${t.tile}"></i>${t.name}</button>`)
      .join("");
    box.querySelectorAll("button").forEach((b) => (b.onclick = () => {
      studio.setTheme(b.dataset.theme);
      box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    }));
  } catch (e) {
    console.error(e);
    $("studioLoading").textContent = "Impossible de charger la 3D (connexion internet ?).";
  }
}
// Appuyer sur le logo révèle (ou cache) les compteurs : questions du jour et budget du mois.
const money = (n) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " $";
function fillStats(me) {
  const left = Math.max(0, me.dailyLimit - me.questionsToday);
  const qPct = Math.min(100, (left / me.dailyLimit) * 100);
  const used = Math.min(100, (me.spentThisMonth / me.monthlyBudget) * 100);
  const remaining = Math.max(0, me.monthlyBudget - me.spentThisMonth);
  const mood =
    left === 0 ? "Plus de questions pour aujourd'hui, repose-toi 😴" :
    left <= 5 ? "Attention, il t'en reste peu aujourd'hui !" : "Tu as de quoi réviser 💪";
  $("statsBody").innerHTML = `
    <div class="stat-block">
      <div class="stat-label">Questions restantes aujourd'hui</div>
      <div class="stat-big">${left}<small> / ${me.dailyLimit}</small></div>
      <div class="meter"><div style="width:${qPct}%"></div></div>
      <div class="stat-note">${mood} · remise à zéro demain</div>
    </div>
    <div class="stat-block">
      <div class="stat-label">Budget utilisé ce mois-ci</div>
      <div class="stat-big">${money(me.spentThisMonth)}<small> / ${money(me.monthlyBudget)}</small></div>
      <div class="meter ${used > 80 ? "warn" : ""}"><div style="width:${used}%"></div></div>
      <div class="stat-note">Il reste ${money(remaining)} · remise à zéro le 1er du mois</div>
    </div>
    ${me.group ? (() => {
      const g = me.group;
      const gUsed = Math.min(100, (g.spentThisMonth / g.monthlyBudget) * 100);
      return `<div class="stat-block">
        <div class="stat-label">Budget du groupe ce mois-ci</div>
        <div class="stat-big">${money(g.spentThisMonth)}<small> / ${money(g.monthlyBudget)}</small></div>
        <div class="meter ${gUsed > 80 ? "warn" : ""}"><div style="width:${gUsed}%"></div></div>
        <div class="stat-note">Partagé par tout le groupe · crédit total utilisé : ${money(g.spentTotal)} / ${money(g.totalBudget)}</div>
      </div>`;
    })() : ""}`;
}
function showStatsCard(on) {
  $("statsCard").classList.toggle("hidden", !on);
  // Sur grand écran, le logo glisse à gauche pour laisser la place à la carte.
  studio?.setOffset(on && innerWidth > 820 ? -3.4 : 0);
}
async function toggleStats() {
  $("tapHint").classList.add("hidden");
  if (!$("statsCard").classList.contains("hidden")) return showStatsCard(false);
  try {
    fillStats((state.me = await api("/api/me")));
    showStatsCard(true);
  } catch (e) {
    toast(e.message);
  }
}
$("closeStats").onclick = (e) => { e.stopPropagation(); showStatsCard(false); };

function closeStudio() {
  $("statsCard").classList.add("hidden");
  $("studio").classList.add("hidden");
  studio?.destroy();
  studio = null;
}
$("openStudio").onclick = openStudio;
$("closeStudio").onclick = closeStudio;
$("toggleTile").onclick = () => {
  if (!studio) return;
  studio.setTile(!studio.tile);
  $("toggleTile").textContent = `◼ Tuile : ${studio.tile ? "oui" : "non"}`;
};
$("snap").onclick = () => {
  if (!studio) return;
  const a = document.createElement("a");
  a.href = studio.snapshot();
  a.download = "zahr-logo-3d.png";
  a.click();
  toast("📸 Image téléchargée !");
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("studio").classList.contains("hidden")) closeStudio(); });
