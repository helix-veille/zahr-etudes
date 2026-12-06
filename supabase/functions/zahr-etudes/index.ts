// ZAHR Études — serveur gratuit (Supabase Edge Function).
// La clé API Claude reste ici, côté serveur : elle n'apparaît jamais dans le site.
//
// Secrets à créer dans Supabase (Edge Functions → Secrets), préfixés ZAHR_ pour ne pas
// se mélanger avec les autres fonctions du projet :
//   ZAHR_ANTHROPIC_API_KEY  la clé sk-ant-… (console.anthropic.com)
//   ZAHR_WORKSPACE_ID       l'identifiant wrkspc_… de l'espace de travail de la clé
//   ZAHR_APP_CODE           le code d'invitation du groupe (inventé par toi)
// Facultatifs : ZAHR_MAX_USERS (4), ZAHR_DAILY_QUESTIONS (30), ZAHR_MONTHLY_BUDGET_USD (50),
//   ZAHR_GROUP_MONTHLY_BUDGET_USD (100), ZAHR_TOTAL_BUDGET_USD (190).
// Réglage de la fonction : décocher « Verify JWT » (l'appli a ses propres comptes).
import Anthropic, { toFile } from "npm:@anthropic-ai/sdk@1.17.0";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string, d = "") => String(Deno.env.get("ZAHR_" + k) ?? Deno.env.get(k) ?? d).trim();
const MODEL = "claude-opus-5-5";
const DAILY_QUESTIONS = Number(env("DAILY_QUESTIONS", "30"));
const MONTHLY_BUDGET_USD = Number(env("MONTHLY_BUDGET_USD", "50"));
const GROUP_MONTHLY_BUDGET_USD = Number(env("GROUP_MONTHLY_BUDGET_USD", "100"));
const TOTAL_BUDGET_USD = Number(env("TOTAL_BUDGET_USD", "190"));
const MAX_USERS = Number(env("MAX_USERS", "4"));
const APP_CODE = env("APP_CODE");
const PRICE = { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 }; // $ par million de tokens
// L'hébergement gratuit coupe une réponse au bout de 150 s : on s'arrête proprement avant.
const TIME_LIMIT_MS = 135_000;

const WORKSPACE_ID = env("WORKSPACE_ID") || env("ANTHROPIC_WORKSPACE_ID");
const client = new Anthropic({
  apiKey: env("ANTHROPIC_API_KEY"),
  ...(WORKSPACE_ID ? { defaultHeaders: { "anthropic-workspace-id": WORKSPACE_ID } } : {}),
});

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

const MODES: Record<string, string> = {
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

// ---------- Stockage : fichiers JSON dans un dossier privé de Supabase Storage ----------
// (sans Supabase, par exemple pour tester sur le PC, ils vont dans un dossier local)
type Json = any;
const BUCKET = "zahr-etudes";
const SB_URL = env("SUPABASE_URL");
// Clé serveur fournie automatiquement par Supabase (nouvelle ou ancienne forme).
function serverKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const k = keys.default || Object.values(keys)[0];
    if (k) return String(k);
  } catch { /* ancienne forme */ }
  return String(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
}
const sb = SB_URL ? createClient(SB_URL, serverKey(), { auth: { persistSession: false } }) : null;
const LOCAL_DIR = env("LOCAL_DATA_DIR", "./local-data");
let bucketReady = false;

async function readJson(name: string, fallback: Json): Promise<Json> {
  if (!sb) {
    try {
      return JSON.parse(await Deno.readTextFile(`${LOCAL_DIR}/${name}`));
    } catch {
      return fallback;
    }
  }
  const { data, error } = await sb.storage.from(BUCKET).download(name);
  if (error || !data) return fallback;
  return JSON.parse(await data.text());
}
async function writeJson(name: string, value: Json) {
  const text = JSON.stringify(value);
  if (!sb) {
    const file = `${LOCAL_DIR}/${name}`;
    await Deno.mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(file, text);
    return;
  }
  if (!bucketReady) {
    await sb.storage.createBucket(BUCKET, { public: false }).catch(() => {});
    bucketReady = true;
  }
  const blob = new Blob([text], { type: "application/json" });
  let { error } = await sb.storage.from(BUCKET).upload(name, blob, { upsert: true });
  if (error && /bucket/i.test(error.message)) {
    await sb.storage.createBucket(BUCKET, { public: false });
    ({ error } = await sb.storage.from(BUCKET).upload(name, blob, { upsert: true }));
  }
  if (error) throw new Error("Stockage : " + error.message);
}

const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);
const userFile = (key: string) => `users/${encodeURIComponent(key)}.json`;
const getAccounts = () => readJson("accounts.json", {});
async function getUser(key: string) {
  const u = await readJson(userFile(key), { files: [], convs: [], usage: {} });
  const us = u.usage;
  if (us.day !== today()) Object.assign(us, { day: today(), questions: 0 });
  if (us.month !== thisMonth()) Object.assign(us, { month: thisMonth(), spent: 0 });
  us.total ??= 0;
  return u;
}
async function getGroup() {
  const g = await readJson("group.json", { month: thisMonth(), spent: 0, total: 0 });
  if (g.month !== thisMonth()) Object.assign(g, { month: thisMonth(), spent: 0 });
  return g;
}
// Relit, modifie, réécrit : évite d'écraser un changement fait entre-temps.
async function updateUser(key: string, fn: (u: Json) => void) {
  const u = await getUser(key);
  fn(u);
  await writeJson(userFile(key), u);
  return u;
}
async function charge(key: string, cost: number, question = false) {
  if (cost <= 0 && !question) return;
  await updateUser(key, (u) => {
    u.usage.spent += cost;
    u.usage.total += cost;
    if (question) u.usage.questions += 1;
  });
  const g = await getGroup();
  g.spent += cost;
  g.total += cost;
  await writeJson("group.json", g);
}
function costOf(u: Json = {}) {
  return (
    ((u.input_tokens || 0) * PRICE.input +
      (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite +
      (u.cache_read_input_tokens || 0) * PRICE.cacheRead +
      (u.output_tokens || 0) * PRICE.output) /
    1e6
  );
}
const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_");
};

// ---------- Codes secrets et jetons de connexion ----------
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hashCode(code: string, salt: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 100_000 }, k, 256));
}
let hmacKey: CryptoKey | null = null;
async function sign(text: string) {
  hmacKey ??= await crypto.subtle.importKey(
    "raw",
    enc.encode("zahr-etudes:" + (serverKey() || env("ANTHROPIC_API_KEY"))),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", hmacKey, enc.encode(text)));
}
async function makeToken(key: string) {
  const body = btoa(unescape(encodeURIComponent(JSON.stringify({ k: key, e: Date.now() + 90 * 864e5 }))));
  return `${body}.${await sign(body)}`;
}
async function readToken(token: string | null) {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || (await sign(body)) !== sig) return null;
  try {
    const { k, e } = JSON.parse(decodeURIComponent(escape(atob(body))));
    return e > Date.now() ? (k as string) : null;
  } catch {
    return null;
  }
}
async function sameSecret(a: string, b: string) {
  return (await sign("cmp:" + a)) === (await sign("cmp:" + b));
}
const nameKey = (n: string) =>
  n.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
const attempts = new Map<string, number[]>();
function tooManyAttempts(ip: string) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 10;
}

// ---------- Réponses HTTP ----------
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-zahr-token, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};
const json = (data: Json, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (error: string, status = 400, extra: Json = {}) => json({ error, ...extra }, status);

const ALLOWED: Record<string, string> = {
  "application/pdf": "document",
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
};
const workspaceMissing = (err: Json) => /not scoped to a workspace/i.test(err?.message || "");
const WORKSPACE_MSG =
  "La clé API n'est rattachée à aucun espace de travail : ajoute le secret ZAHR_WORKSPACE_ID (wrkspc_…) dans Supabase.";

function friendlyError(err: Json) {
  if (workspaceMissing(err)) return WORKSPACE_MSG;
  if (err instanceof Anthropic.AuthenticationError) return "Clé API invalide : vérifie le secret ZAHR_ANTHROPIC_API_KEY dans Supabase.";
  if (err instanceof Anthropic.RateLimitError) return "Trop de demandes en même temps. Réessaie dans une minute.";
  if (err instanceof Anthropic.BadRequestError)
    return (
      "Demande refusée par l'API (souvent : documents trop gros pour une seule conversation, ou crédit épuisé). " +
      "Essaie une nouvelle conversation avec moins de documents. Détail : " +
      (err.message || "").slice(0, 300)
    );
  if (err instanceof Anthropic.APIError) return `Erreur de l'API (${err.status}). Réessaie.`;
  return "Erreur inattendue. Réessaie.";
}

// ---------- Routes ----------
async function login(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "?";
  if (tooManyAttempts(ip)) return fail("Trop d'essais. Attends une minute.", 429);
  const b = await req.json().catch(() => ({}));
  const display = String(b?.name || "").trim().replace(/\s+/g, " ").slice(0, 30);
  const key = nameKey(display);
  const code = String(b?.code || "");
  const invite = b?.invite == null ? null : String(b.invite).trim();
  if (!key || !/^[\p{L}][\p{L} '-]*$/u.test(display)) return fail("Écris juste ton prénom (des lettres).");
  const accounts = await getAccounts();
  const account = accounts[key];
  if (account) {
    if ((await hashCode(code, account.salt)) !== account.hash) return fail("Code secret incorrect.", 401);
  } else {
    if (!APP_CODE) return fail("Le secret ZAHR_APP_CODE n'est pas réglé dans Supabase.", 500);
    if (invite === null) return json({ needInvite: true, name: display });
    if (!(await sameSecret(invite, APP_CODE))) return fail("Code d'invitation incorrect.", 401, { needInvite: true });
    if (Object.keys(accounts).length >= MAX_USERS)
      return fail(`Le groupe est complet (${MAX_USERS} personnes maximum).`, 403);
    if (code.length < 4) return fail("Choisis un code secret d'au moins 4 caractères.", 400, { needInvite: true });
    const salt = newId() + newId();
    accounts[key] = { display, salt, hash: await hashCode(code, salt), createdAt: Date.now() };
    await writeJson("accounts.json", accounts);
  }
  return json({ ok: true, token: await makeToken(key) });
}

async function me(key: string, display: string) {
  const u = await getUser(key);
  const g = await getGroup();
  return json({
    name: display,
    key,
    questionsToday: u.usage.questions,
    dailyLimit: DAILY_QUESTIONS,
    spentThisMonth: u.usage.spent,
    monthlyBudget: MONTHLY_BUDGET_USD,
    spentTotal: u.usage.total,
    group: {
      spentThisMonth: g.spent,
      monthlyBudget: GROUP_MONTHLY_BUDGET_USD,
      spentTotal: g.total,
      totalBudget: TOTAL_BUDGET_USD,
    },
  });
}

async function uploadFiles(key: string, req: Request) {
  const form = await req.formData();
  const added: Json[] = [];
  const errors: string[] = [];
  const entries: Json[] = [];
  for (const f of form.getAll("files")) {
    if (!(f instanceof File)) continue;
    const name = f.name || "capture.png";
    if (!ALLOWED[f.type]) {
      errors.push(`${name} : format non pris en charge (PDF, PNG, JPG, GIF, WEBP)`);
      continue;
    }
    try {
      const meta = await client.files.upload({ file: await toFile(new Uint8Array(await f.arrayBuffer()), name, { type: f.type }) });
      const entry = { id: newId(), fileId: meta.id, name, mime: f.type, kind: ALLOWED[f.type], size: f.size, addedAt: Date.now() };
      entries.push(entry);
      const { fileId: _hidden, ...pub } = entry;
      added.push(pub);
    } catch (err) {
      console.error("Échec d'envoi du fichier", name, (err as Json)?.message);
      errors.push(`${name} : ${workspaceMissing(err) ? WORKSPACE_MSG : `envoi impossible (${(err as Json)?.status || "erreur réseau"})`}`);
    }
  }
  if (entries.length) await updateUser(key, (u) => u.files.unshift(...entries.reverse()));
  return json({ added, errors });
}

const convSummary = (c: Json) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt });

async function ask(key: string, convId: string, req: Request) {
  const ud = await getUser(key);
  const conv = ud.convs.find((x: Json) => x.id === convId);
  if (!conv) return fail("Conversation introuvable", 404);
  const b = await req.json().catch(() => ({}));
  const text = String(b?.text || "").trim();
  const mode = MODES[b?.mode] !== undefined ? b.mode : "question";
  const deep = Boolean(b?.deep);
  const wanted: string[] = Array.isArray(b?.fileIds) ? b.fileIds : [];
  if (!text && wanted.length === 0) return fail("Message vide");

  const u = ud.usage;
  const g = await getGroup();
  if (u.questions >= DAILY_QUESTIONS)
    return fail(`Limite de ${DAILY_QUESTIONS} questions par jour atteinte. Reviens demain !`, 429);
  if (g.total >= TOTAL_BUDGET_USD)
    return fail(`Le crédit total prévu (${TOTAL_BUDGET_USD} $) est épuisé. Demande à Redha de recharger.`, 429);
  if (g.spent >= GROUP_MONTHLY_BUDGET_USD)
    return fail(`Le budget du groupe pour ce mois (${GROUP_MONTHLY_BUDGET_USD} $) est atteint. Il se réinitialise le 1er du mois.`, 429);
  if (u.spent >= MONTHLY_BUDGET_USD)
    return fail(`Ton budget du mois est atteint (${MONTHLY_BUDGET_USD} $). Il se réinitialise le 1er du mois.`, 429);

  const newFiles = wanted.map((id) => ud.files.find((f: Json) => f.id === id)).filter((f: Json) => f && !conv.docIds.includes(f.id));
  const content: Json[] = [];
  for (const f of newFiles) {
    if (f.kind === "document")
      content.push({ type: "document", source: { type: "file", file_id: f.fileId }, title: f.name, citations: { enabled: true } });
    else content.push({ type: "image", source: { type: "file", file_id: f.fileId } });
  }
  const finalText =
    [MODES[mode], text].filter(Boolean).join("\n\n") ||
    "Voici de nouveaux documents. Résume-les brièvement et dis-moi ce qu'ils couvrent.";
  content.push({ type: "text", text: finalText });
  const userMessage = { role: "user", content };

  const started = Date.now();
  const body = new ReadableStream({
    async start(ctrl) {
      const send = (obj: Json) => {
        try {
          ctrl.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch { /* navigateur parti */ }
      };
      const live: Json = {};
      let charged = false;
      try {
        const stream = client.beta.messages.stream({
          model: MODEL,
          max_tokens: 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default", // si Opus refuse par erreur, un autre modèle prend le relais
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: deep ? "high" : "medium" },
          cache_control: { type: "ephemeral" }, // relire les PDF coûte ~20× moins cher
          system: SYSTEM_PROMPT,
          messages: [...conv.messages, userMessage],
        } as Json);
        let timedOut = false;
        for await (const event of stream as Json) {
          if (event.type === "message_start") Object.assign(live, event.message.usage);
          else if (event.type === "message_delta" && event.usage) {
            for (const [k, v] of Object.entries(event.usage)) if (typeof v === "number") live[k] = v;
          }
          if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") send({ type: "text", text: event.delta.text });
            else if (event.delta.type === "thinking_delta") send({ type: "thinking", text: event.delta.thinking });
          }
          if (Date.now() - started > TIME_LIMIT_MS) {
            timedOut = true;
            stream.abort();
            break;
          }
        }
        if (timedOut) {
          send({
            type: "error",
            error: "Réponse trop longue pour l'hébergement gratuit (2 min 15 max). Demande une version plus courte, ou découpe ta question en plusieurs.",
          });
          return;
        }
        const msg = await stream.finalMessage();
        const cost = costOf(msg.usage);
        await charge(key, cost, true);
        charged = true;

        const blocks: Json[] = [];
        let thinking = "";
        for (const blk of msg.content as Json[]) {
          if (blk.type === "text") {
            const cites = (blk.citations || [])
              .filter((c: Json) => c.type === "page_location")
              .map((c: Json) => {
                const end = Math.max(c.start_page_number, c.end_page_number - 1); // fin exclusive
                return {
                  doc: c.document_title,
                  page: end === c.start_page_number ? String(end) : `${c.start_page_number}–${end}`,
                  quote: c.cited_text,
                };
              });
            blocks.push({ text: blk.text, cites });
          } else if (blk.type === "thinking" && blk.thinking) thinking += blk.thinking + "\n";
        }
        if (msg.stop_reason === "refusal")
          blocks.push({ text: "\n\n*Claude a refusé de répondre à cette demande. Essaie de la reformuler.*", cites: [] });
        else if (msg.stop_reason === "max_tokens") blocks.push({ text: "\n\n*(Réponse coupée car trop longue.)*", cites: [] });

        let title = conv.title;
        await updateUser(key, (fresh) => {
          const c = fresh.convs.find((x: Json) => x.id === convId);
          if (!c) return;
          c.messages.push(userMessage, { role: "assistant", content: msg.content });
          c.docIds.push(...newFiles.map((f: Json) => f.id));
          c.display.push(
            { role: "user", text, mode, files: newFiles.map((f: Json) => f.name) },
            { role: "assistant", blocks, thinking: thinking.trim(), cost },
          );
          if (c.title === "Nouvelle discussion") c.title = (text || newFiles[0]?.name || "Documents").slice(0, 60);
          c.updatedAt = Date.now();
          title = c.title;
          fresh.convs.sort((a: Json, z: Json) => z.updatedAt - a.updatedAt);
        });
        send({ type: "done", blocks, thinking: thinking.trim(), cost, title });
      } catch (err) {
        console.error("Erreur Claude :", (err as Json)?.status, (err as Json)?.message);
        send({ type: "error", error: friendlyError(err) });
      } finally {
        // Réponse coupée ou en erreur : on compte quand même ce qui a été consommé.
        if (!charged) await charge(key, costOf(live)).catch(() => {});
        try {
          ctrl.close();
        } catch { /* déjà fermé */ }
      }
    },
  });
  return new Response(body, { headers: { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}

async function route(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const i = url.pathname.indexOf("/api/");
  const path = i >= 0 ? url.pathname.slice(i) : "/";
  const m = req.method;

  if (path === "/api/login" && m === "POST") return login(req);
  if (path === "/api/logout" && m === "POST") return json({ ok: true });

  const key = await readToken(req.headers.get("x-zahr-token"));
  const accounts = key ? await getAccounts() : {};
  if (!key || !accounts[key]) return fail("Non connecté", 401);
  const display = accounts[key].display;

  if (path === "/api/me" && m === "GET") return me(key, display);
  if (path === "/api/files" && m === "GET") {
    const u = await getUser(key);
    return json(u.files.map(({ fileId: _hidden, ...f }: Json) => f));
  }
  if (path === "/api/files" && m === "POST") return uploadFiles(key, req);
  let p = path.match(/^\/api\/files\/([\w-]+)$/);
  if (p && m === "DELETE") {
    let gone: Json = null;
    const u = await updateUser(key, (x) => {
      const j = x.files.findIndex((f: Json) => f.id === p![1]);
      if (j >= 0) [gone] = x.files.splice(j, 1);
    });
    if (!gone) return fail("Fichier introuvable", 404);
    // On garde le fichier chez Anthropic s'il sert encore dans une conversation.
    if (!u.convs.some((c: Json) => c.docIds.includes(gone.id))) client.files.delete(gone.fileId).catch(() => {});
    return json({ ok: true });
  }
  if (path === "/api/convs" && m === "GET") return json((await getUser(key)).convs.map(convSummary));
  if (path === "/api/convs" && m === "POST") {
    const c = { id: newId(), title: "Nouvelle discussion", createdAt: Date.now(), updatedAt: Date.now(), docIds: [], messages: [], display: [] };
    await updateUser(key, (u) => u.convs.unshift(c));
    return json(convSummary(c));
  }
  p = path.match(/^\/api\/convs\/([\w-]+)$/);
  if (p && m === "GET") {
    const c = (await getUser(key)).convs.find((x: Json) => x.id === p![1]);
    if (!c) return fail("Conversation introuvable", 404);
    return json({ ...convSummary(c), docIds: c.docIds, display: c.display });
  }
  if (p && m === "DELETE") {
    await updateUser(key, (u) => (u.convs = u.convs.filter((x: Json) => x.id !== p![1])));
    return json({ ok: true });
  }
  p = path.match(/^\/api\/convs\/([\w-]+)\/ask$/);
  if (p && m === "POST") return ask(key, p[1], req);
  return fail("Introuvable", 404);
}

Deno.serve(async (req) => {
  try {
    return await route(req);
  } catch (err) {
    console.error(err);
    return fail("Erreur du serveur : " + ((err as Json)?.message || "inconnue"), 500);
  }
});
