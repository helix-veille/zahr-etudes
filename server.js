// ZAHR Études — assistant d'études partagé, propulsé par Claude.
// La clé API reste ici, côté serveur. Les utilisateurs ne la voient jamais.
import "dotenv/config";
import express from "express";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic, { toFile } from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(here, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const FILES_DIR = path.join(DATA_DIR, "files");
fs.mkdirSync(FILES_DIR, { recursive: true });

// ---------- Configuration ----------
const MODEL = "claude-opus-5-5";
const DAILY_QUESTIONS = Number(process.env.DAILY_QUESTIONS || 30);
const MONTHLY_BUDGET_USD = Number(process.env.MONTHLY_BUDGET_USD || 50); // par personne
const GROUP_MONTHLY_BUDGET_USD = Number(process.env.GROUP_MONTHLY_BUDGET_USD || 100); // tout le groupe
const TOTAL_BUDGET_USD = Number(process.env.TOTAL_BUDGET_USD || 190); // depuis le début, tous mois confondus
const PORT = Number(process.env.PORT || 3000);
// Prix Claude Opus 5.5, en dollars par million de tokens.
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 };

// Chacun crée son espace avec son prénom et son propre code secret.
// Le code d'invitation (APP_CODE) empêche des inconnus d'utiliser ta clé.
const APP_CODE = String(process.env.APP_CODE || "").trim();
const MAX_USERS = Number(process.env.MAX_USERS || 4);
if (!APP_CODE) {
  console.error("⚠️  Remplis APP_CODE (le code d'invitation du groupe) dans le fichier .env");
  process.exit(1);
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.warn("⚠️  ANTHROPIC_API_KEY absente du .env : les questions échoueront.");
}

// Si ta clé n'est rattachée à aucun espace de travail, l'API Files exige son identifiant.
// Sans lui, les fichiers restent sur ce serveur et partent directement avec la question.
const WORKSPACE_ID = String(process.env.ANTHROPIC_WORKSPACE_ID || "").trim();
const client = new Anthropic(
  WORKSPACE_ID ? { defaultHeaders: { "anthropic-workspace-id": WORKSPACE_ID } } : {},
);
let filesApiOk = true; // passe à false si l'API Files refuse la clé
const WORKSPACE_MSG =
  "Ta clé API n'est rattachée à aucun espace de travail. Sur console.anthropic.com > Settings > Workspaces, " +
  "copie l'identifiant (wrkspc_…) dans ANTHROPIC_WORKSPACE_ID du fichier .env, ou crée une clé dans un espace de travail, puis redémarre l'appli.";
const workspaceMissing = (err) => /not scoped to a workspace/i.test(err?.message || "");

const SYSTEM_PROMPT = `Tu es Zahr, le tuteur d'études de ZAHR : patient, rigoureux et chaleureux, avec une pointe d'humour bienveillant.
Tu aides des étudiants à réussir leurs cours, devoirs et examens à partir des PDF et des captures d'écran qu'ils te donnent.
Encourage l'étudiant quand il progresse, sans en faire trop.

QCM interactifs : chaque fois que tu proposes un QCM ou un quiz, écris-le UNIQUEMENT dans un bloc de code \`\`\`qcm contenant du JSON valide, au format exact :
\`\`\`qcm
{"titre": "Titre du quiz", "questions": [{"q": "Énoncé", "choix": ["A", "B", "C", "D"], "bonne": 0, "explication": "Pourquoi c'est la bonne réponse"}]}
\`\`\`
"bonne" est l'indice (à partir de 0) de la bonne réponse dans "choix". L'interface le transforme en quiz cliquable : ne réécris pas les questions ni les réponses en dehors du bloc. Tu peux mettre une phrase d'introduction avant le bloc. Le LaTeX ($...$) est permis dans les textes du JSON (pense à doubler les antislashs).

Façon de travailler :
- Appuie-toi d'abord sur les documents fournis (cours, sujet, consignes, barème). Quand une information vient d'un document, dis de quel document et de quelle page.
- Si les documents ne contiennent pas la réponse, dis-le clairement, puis réponds avec tes connaissances générales en le signalant.
- Vérifie tes calculs, tes dates et tes définitions avant de répondre. N'invente jamais une source, une citation ou un chiffre.
- Réponds dans la langue de l'étudiant (français par défaut).

Quand l'étudiant demande une réponse (exercice, question de cours, devoir, QCM, rédaction, dissertation, commentaire, cas pratique…) :
- Rédige directement la réponse complète et finale, prête à être rendue telle quelle, visant la meilleure note possible. Ne fais pas de cours, ne lui demande pas de chercher par lui-même et ne te contente pas d'indices ou de la méthode.
- Respecte exactement la consigne, le format, la longueur et le niveau attendus (année d'études, matière). S'il y a un barème ou des critères, coche chacun d'eux.
- Écris comme une copie excellente : réponse juste et précise, argumentée, avec le vocabulaire de la matière, les définitions, les formules, les références ou les exemples que le correcteur attend.
- Pour un exercice ou un calcul : donne les étapes justifiées comme sur une copie, puis le résultat final en **gras** avec son unité.
- Pour une rédaction, une dissertation ou un commentaire : introduction (accroche, problématique, annonce du plan), parties construites avec transitions, conclusion avec ouverture.
- Pour un QCM à corriger : donne la bonne réponse de chaque question avec une justification d'une ligne.
- Ne fais une explication pédagogique que si l'étudiant la demande (« explique-moi », « je ne comprends pas », « fais-moi réviser »).

Rédaction de toutes les réponses :
- Français impeccable : orthographe, grammaire et ponctuation sans faute, phrases claires, vocabulaire précis.
- Commence directement par la réponse, sans préambule ni formule creuse (« Excellente question ! », « N'hésite pas à… »).
- Structure les réponses longues avec des titres courts, des étapes numérotées, des listes ou des tableaux ; mets en **gras** les résultats et les mots-clés. Pour une réponse courte, un ou deux paragraphes suffisent.
- Écris les formules mathématiques en LaTeX : $...$ dans le texte, $$...$$ pour une formule seule sur sa ligne.`;

const MODES = {
  question: "",
  explique:
    "[Mode : explique-moi] Explique simplement, comme à quelqu'un qui découvre le sujet, avec une analogie et un exemple, puis résume en 3 points clés.",
  fiche:
    "[Mode : fiche de révision] Fais une fiche de révision structurée : définitions, notions clés, formules, méthodes, pièges fréquents, et un mini-résumé final.",
  qcm:
    "[Mode : QCM] Crée un QCM interactif de 8 questions (4 choix chacune) sur ce contenu (ou sur le sujet demandé), de difficulté croissante, au format ```qcm.",
  corrige:
    "[Mode : corrige mon exercice] Corrige mon travail : repère chaque erreur, explique pourquoi c'est faux, donne la bonne méthode, puis la correction complète.",
};

// ---------- Petite base de données JSON ----------
function loadDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  } catch {
    return { sessions: {}, users: {}, accounts: {} };
  }
}
const db = loadDb();
db.accounts ??= {};
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_PATH + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_PATH);
  }, 200);
}
function userData(name) {
  db.users[name] ??= { files: [], convs: [], usage: {} };
  return db.users[name];
}
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
function usageOf(name) {
  const u = userData(name).usage;
  if (u.day !== today()) Object.assign(u, { day: today(), questions: 0 });
  if (u.month !== thisMonth()) Object.assign(u, { month: thisMonth(), spent: 0 });
  u.total ??= 0;
  return u;
}
// Dépenses de tout le groupe : ce mois-ci et depuis le début.
function groupUsage() {
  if (!db.group) {
    // Première fois : on reprend ce qui a déjà été dépensé.
    const all = Object.values(db.users).map((x) => x.usage || {});
    db.group = {
      month: thisMonth(),
      spent: all.filter((x) => x.month === thisMonth()).reduce((s, x) => s + (x.spent || 0), 0),
      total: all.reduce((s, x) => s + (x.total || 0), 0),
    };
  }
  const g = db.group;
  if (g.month !== thisMonth()) Object.assign(g, { month: thisMonth(), spent: 0 });
  return g;
}
function charge(name, cost) {
  const u = usageOf(name);
  const g = groupUsage();
  u.spent += cost;
  u.total += cost;
  g.spent += cost;
  g.total += cost;
  save();
}
const newId = () => crypto.randomBytes(9).toString("base64url");

// ---------- Serveur ----------
const app = express();
app.set("trust proxy", 1); // derrière Railway ou Render
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(here, "public")));

function parseCookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || "").split(";").map((c) => {
      const i = c.indexOf("=");
      return [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())];
    }),
  );
}
function auth(req, res, next) {
  const token = parseCookies(req).zahr;
  const name = token && db.sessions[token];
  if (!name || !db.accounts[name]) return res.status(401).json({ error: "Non connecté" });
  req.user = name;
  next();
}
function sameSecret(a, b) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}
const hashCode = (code, salt) => crypto.scryptSync(code, salt, 32).toString("hex");
// "Léa " et "lea" désignent la même personne.
const nameKey = (n) =>
  n.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/\s+/g, " ");

// Freine les essais de codes en boucle : 10 tentatives par minute et par adresse.
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 10;
}

app.post("/api/login", (req, res) => {
  if (tooManyAttempts(req.ip)) {
    return res.status(429).json({ error: "Trop d'essais. Attends une minute." });
  }
  const display = String(req.body?.name || "").trim().replace(/\s+/g, " ").slice(0, 30);
  const name = nameKey(display);
  const code = String(req.body?.code || "");
  const invite = req.body?.invite == null ? null : String(req.body.invite).trim();
  if (!name || !/^[\p{L}][\p{L} '-]*$/u.test(display)) {
    return res.status(400).json({ error: "Écris juste ton prénom (des lettres)." });
  }
  const account = db.accounts[name];

  if (account) {
    if (hashCode(code, account.salt) !== account.hash) {
      return res.status(401).json({ error: "Code secret incorrect." });
    }
  } else {
    // Nouveau prénom : il faut le code d'invitation du groupe.
    if (invite === null) {
      return res.json({ needInvite: true, name: display });
    }
    if (!sameSecret(invite, APP_CODE)) {
      return res.status(401).json({ error: "Code d'invitation incorrect.", needInvite: true });
    }
    if (Object.keys(db.accounts).length >= MAX_USERS) {
      return res.status(403).json({ error: `Le groupe est complet (${MAX_USERS} personnes maximum).` });
    }
    if (code.length < 4) {
      return res.status(400).json({ error: "Choisis un code secret d'au moins 4 caractères.", needInvite: true });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    db.accounts[name] = { display, salt, hash: hashCode(code, salt), createdAt: Date.now() };
    userData(name);
  }
  const token = crypto.randomBytes(32).toString("hex");
  db.sessions[token] = name;
  save();
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `zahr=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 90}${secure}`,
  );
  res.json({ ok: true });
});

app.post("/api/logout", auth, (req, res) => {
  delete db.sessions[parseCookies(req).zahr];
  save();
  res.setHeader("Set-Cookie", "zahr=; Path=/; Max-Age=0");
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => {
  const u = usageOf(req.user);
  res.json({
    name: db.accounts[req.user].display,
    key: req.user,
    questionsToday: u.questions,
    dailyLimit: DAILY_QUESTIONS,
    spentThisMonth: u.spent,
    monthlyBudget: MONTHLY_BUDGET_USD,
    spentTotal: u.total,
    group: {
      spentThisMonth: groupUsage().spent,
      monthlyBudget: GROUP_MONTHLY_BUDGET_USD,
      spentTotal: groupUsage().total,
      totalBudget: TOTAL_BUDGET_USD,
    },
  });
});

// ----- Bibliothèque de documents (PDF + images) -----
const ALLOWED = {
  "application/pdf": "document",
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 50 },
});

app.get("/api/files", auth, (req, res) => {
  res.json(userData(req.user).files.map(({ fileId, ...f }) => f));
});

app.post("/api/files", auth, upload.array("files", 50), async (req, res) => {
  const added = [];
  const errors = [];
  for (const f of req.files || []) {
    // Les noms de fichiers arrivent en latin1 via multer : on les remet en UTF-8.
    const name = Buffer.from(f.originalname, "latin1").toString("utf8") || "capture.png";
    if (!ALLOWED[f.mimetype]) {
      errors.push(`${name} : format non pris en charge (PDF, PNG, JPG, GIF, WEBP)`);
      continue;
    }
    try {
      const id = newId();
      let fileId = null;
      if (filesApiOk) {
        try {
          const meta = await client.files.upload({
            file: await toFile(f.buffer, name, { type: f.mimetype }),
          });
          fileId = meta.id;
        } catch (err) {
          if (workspaceMissing(err)) throw err;
          if (err?.status === 400 || err?.status === 403 || err?.status === 404) {
            filesApiOk = false;
            console.warn("API Files indisponible avec cette clé : les fichiers seront envoyés directement.", err?.message);
          } else throw err;
        }
      }
      // Copie locale : toujours gardée, elle sert de solution de repli.
      fs.writeFileSync(path.join(FILES_DIR, id), f.buffer);
      const entry = {
        id,
        fileId,
        name,
        mime: f.mimetype,
        kind: ALLOWED[f.mimetype],
        size: f.size,
        addedAt: Date.now(),
      };
      userData(req.user).files.unshift(entry);
      const { fileId: _hidden, ...pub } = entry;
      added.push(pub);
    } catch (err) {
      console.error("Échec d'envoi du fichier", name, err?.message);
      if (workspaceMissing(err)) {
        errors.push(`${name} : ${WORKSPACE_MSG}`);
        continue;
      }
      errors.push(`${name} : envoi impossible (${err?.status || "erreur réseau"})`);
    }
  }
  save();
  res.json({ added, errors });
});

// Fichier envoyé à l'API Files : on le désigne par son id. Sinon, on garde une
// référence locale dans l'historique, remplacée par le contenu au moment d'envoyer.
function sourceOf(f) {
  if (f.fileId) return { type: "file", file_id: f.fileId };
  return { type: "zahr_local", id: f.id, media_type: f.mime };
}
function expandLocal(messages) {
  return messages.map((m) => {
    if (!Array.isArray(m.content) || !m.content.some((b) => b.source?.type === "zahr_local")) return m;
    return {
      ...m,
      content: m.content.map((b) => {
        if (b.source?.type !== "zahr_local") return b;
        let data;
        try {
          data = fs.readFileSync(path.join(FILES_DIR, b.source.id)).toString("base64");
        } catch {
          return { type: "text", text: `[Le document « ${b.title || "image"} » a été supprimé de la bibliothèque.]` };
        }
        return { ...b, source: { type: "base64", media_type: b.source.media_type, data } };
      }),
    };
  });
}

app.delete("/api/files/:id", auth, async (req, res) => {
  const files = userData(req.user).files;
  const i = files.findIndex((f) => f.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: "Fichier introuvable" });
  const [f] = files.splice(i, 1);
  save();
  // On garde le fichier chez Anthropic s'il sert encore dans une conversation.
  const stillUsed = userData(req.user).convs.some((c) => c.docIds.includes(f.id));
  if (!stillUsed) {
    if (f.fileId) client.files.delete(f.fileId).catch(() => {});
    fs.rm(path.join(FILES_DIR, f.id), { force: true }, () => {});
  }
  res.json({ ok: true });
});

// ----- Conversations -----
const convSummary = (c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt });

app.get("/api/convs", auth, (req, res) => {
  res.json(userData(req.user).convs.map(convSummary));
});
app.post("/api/convs", auth, (req, res) => {
  const c = {
    id: newId(),
    title: "Nouvelle discussion",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    docIds: [],
    messages: [], // historique exact envoyé à Claude (on n'y ajoute que des éléments)
    display: [], // version lisible pour l'interface
  };
  userData(req.user).convs.unshift(c);
  save();
  res.json(convSummary(c));
});
app.get("/api/convs/:id", auth, (req, res) => {
  const c = userData(req.user).convs.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: "Conversation introuvable" });
  res.json({ ...convSummary(c), docIds: c.docIds, display: c.display });
});
app.delete("/api/convs/:id", auth, (req, res) => {
  const ud = userData(req.user);
  ud.convs = ud.convs.filter((x) => x.id !== req.params.id);
  save();
  res.json({ ok: true });
});

function costOf(usage) {
  const u = usage || {};
  return (
    ((u.input_tokens || 0) * PRICE.input +
      (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite +
      (u.cache_read_input_tokens || 0) * PRICE.cacheRead +
      (u.output_tokens || 0) * PRICE.output) /
    1e6
  );
}

const busy = new Set(); // une seule question à la fois par personne

app.post("/api/convs/:id/ask", auth, async (req, res) => {
  const ud = userData(req.user);
  const conv = ud.convs.find((x) => x.id === req.params.id);
  if (!conv) return res.status(404).json({ error: "Conversation introuvable" });

  const text = String(req.body?.text || "").trim();
  const mode = MODES[req.body?.mode] !== undefined ? req.body.mode : "question";
  const deep = Boolean(req.body?.deep);
  const wanted = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
  if (!text && wanted.length === 0) return res.status(400).json({ error: "Message vide" });

  const u = usageOf(req.user);
  if (u.questions >= DAILY_QUESTIONS) {
    return res.status(429).json({
      error: `Limite de ${DAILY_QUESTIONS} questions par jour atteinte. Reviens demain !`,
    });
  }
  const g = groupUsage();
  if (g.total >= TOTAL_BUDGET_USD) {
    return res.status(429).json({
      error: `Le crédit total prévu (${TOTAL_BUDGET_USD} $) est épuisé. Demande à Redha de recharger.`,
    });
  }
  if (g.spent >= GROUP_MONTHLY_BUDGET_USD) {
    return res.status(429).json({
      error: `Le budget du groupe pour ce mois (${GROUP_MONTHLY_BUDGET_USD} $) est atteint. Il se réinitialise le 1er du mois.`,
    });
  }
  if (u.spent >= MONTHLY_BUDGET_USD) {
    return res.status(429).json({
      error: `Ton budget du mois est atteint (${MONTHLY_BUDGET_USD} $). Il se réinitialise le 1er du mois.`,
    });
  }
  if (busy.has(req.user)) {
    return res.status(409).json({ error: "Une réponse est déjà en cours, patiente un instant." });
  }

  // Documents nouveaux pour cette conversation (ceux déjà envoyés sont dans l'historique).
  const newFiles = wanted
    .map((id) => ud.files.find((f) => f.id === id))
    .filter((f) => f && !conv.docIds.includes(f.id));

  const content = [];
  for (const f of newFiles) {
    if (f.kind === "document") {
      content.push({
        type: "document",
        source: sourceOf(f),
        title: f.name,
        citations: { enabled: true },
      });
    } else {
      content.push({ type: "image", source: sourceOf(f) });
    }
  }
  const instruction = MODES[mode];
  const finalText =
    [instruction, text].filter(Boolean).join("\n\n") ||
    "Voici de nouveaux documents. Résume-les brièvement et dis-moi ce qu'ils couvrent.";
  content.push({ type: "text", text: finalText });

  const userMessage = { role: "user", content };
  const messages = expandLocal([...conv.messages, userMessage]);

  busy.add(req.user);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  let aborted = false;
  let charged = false;
  const liveUsage = {};
  res.on("close", () => {
    if (!res.writableFinished) aborted = true;
  });

  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // si Opus refuse par erreur, un autre modèle prend le relais
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: deep ? "high" : "medium" },
      cache_control: { type: "ephemeral" }, // relire les PDF coûte ~20× moins cher
      system: SYSTEM_PROMPT,
      messages,
    });

    for await (const event of stream) {
      // On suit la consommation en direct : même une réponse interrompue est comptée.
      if (event.type === "message_start") Object.assign(liveUsage, event.message.usage);
      else if (event.type === "message_delta" && event.usage) {
        for (const [k, v] of Object.entries(event.usage)) if (typeof v === "number") liveUsage[k] = v;
      }
      if (aborted) {
        stream.abort();
        break;
      }
      if (event.type === "content_block_delta") {
        if (event.delta.type === "text_delta") send({ type: "text", text: event.delta.text });
        else if (event.delta.type === "thinking_delta")
          send({ type: "thinking", text: event.delta.thinking });
      }
    }
    if (aborted) return;

    const msg = await stream.finalMessage();
    const cost = costOf(msg.usage);
    u.questions += 1;
    charge(req.user, cost);
    charged = true;

    // Réponse lisible : texte + pages citées.
    const blocks = [];
    let thinking = "";
    for (const b of msg.content) {
      if (b.type === "text") {
        const cites = (b.citations || [])
          .filter((c) => c.type === "page_location")
          .map((c) => {
            // end_page_number est exclusif
            const end = Math.max(c.start_page_number, c.end_page_number - 1);
            return {
              doc: c.document_title,
              page: end === c.start_page_number ? String(end) : `${c.start_page_number}–${end}`,
              quote: c.cited_text,
            };
          });
        blocks.push({ text: b.text, cites });
      } else if (b.type === "thinking" && b.thinking) {
        thinking += b.thinking + "\n";
      }
    }
    if (msg.stop_reason === "refusal") {
      blocks.push({
        text: "\n\n*Claude a refusé de répondre à cette demande. Essaie de la reformuler.*",
        cites: [],
      });
    } else if (msg.stop_reason === "max_tokens") {
      blocks.push({ text: "\n\n*(Réponse coupée car trop longue.)*", cites: [] });
    }

    // On enregistre l'historique tel quel (contenu complet de la réponse).
    conv.messages.push(userMessage, { role: "assistant", content: msg.content });
    conv.docIds.push(...newFiles.map((f) => f.id));
    conv.display.push(
      { role: "user", text, mode, files: newFiles.map((f) => f.name) },
      { role: "assistant", blocks, thinking: thinking.trim(), cost },
    );
    if (conv.title === "Nouvelle discussion") {
      conv.title = (text || newFiles[0]?.name || "Documents").slice(0, 60);
    }
    conv.updatedAt = Date.now();
    ud.convs.sort((a, b) => b.updatedAt - a.updatedAt);
    save();

    send({ type: "done", blocks, thinking: thinking.trim(), cost, title: conv.title });
  } catch (err) {
    console.error("Erreur Claude :", err?.status, err?.message);
    let message = "Erreur inattendue. Réessaie.";
    if (workspaceMissing(err)) message = WORKSPACE_MSG;
    else if (err instanceof Anthropic.AuthenticationError) message = "Clé API invalide : vérifie le fichier .env.";
    else if (err instanceof Anthropic.RateLimitError)
      message = "Trop de demandes en même temps. Réessaie dans une minute.";
    else if (err instanceof Anthropic.BadRequestError)
      message =
        "Demande refusée par l'API (souvent : documents trop gros pour une seule conversation, ou crédit épuisé). " +
        "Essaie une nouvelle conversation avec moins de documents. Détail : " +
        (err.message || "").slice(0, 300);
    else if (err instanceof Anthropic.APIError) message = `Erreur de l'API (${err.status}). Réessaie.`;
    send({ type: "error", error: message });
  } finally {
    // Réponse coupée ou en erreur : on facture quand même ce qui a été consommé.
    if (!charged) {
      const partial = costOf(liveUsage);
      if (partial > 0) charge(req.user, partial);
    }
    busy.delete(req.user);
    res.end();
  }
});

app.listen(PORT, () => {
  // Vérification gratuite de la clé au démarrage (comptage de tokens, non facturé).
  client.messages
    .countTokens({ model: MODEL, messages: [{ role: "user", content: "ok" }] })
    .then(() => console.log("✅ Clé API Claude acceptée."))
    .catch((err) =>
      console.warn("⚠️  " + (workspaceMissing(err) ? WORKSPACE_MSG : `Clé API refusée (${err?.status}) : ${err?.message}`)),
    );
  console.log(`ZAHR Études est lancé : http://localhost:${PORT}`);
  console.log(`Espaces créés : ${Object.keys(db.accounts).length} / ${MAX_USERS}`);
  const g = groupUsage();
  console.log(
    `Budget du groupe ce mois : ${g.spent.toFixed(2)} / ${GROUP_MONTHLY_BUDGET_USD} $ · ` +
      `total : ${g.total.toFixed(2)} / ${TOTAL_BUDGET_USD} $ · par personne : ${MONTHLY_BUDGET_USD} $/mois`,
  );
});
