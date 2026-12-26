#!/usr/bin/env node
/* RESPAWN — Avisos por correo de «Me interesa»
 *
 * Lee usuarios e intereses de Firestore (users/{uid}), trae los mismos
 * feeds RSS del sitio, busca coincidencias y envía un resumen por correo
 * con Resend. Sin claves no envía nada.
 *
 * Uso:
 *   node alerts/send-alerts.mjs --dry-run   # solo imprime qué enviaría
 *   node alerts/send-alerts.mjs             # envío real (requiere claves)
 *
 * Variables de entorno (secretos, nunca en el repo):
 *   RESEND_API_KEY                 clave de Resend
 *   (Firebase) Sin clave privada: en GitHub Actions se usa Workload
 *   Identity Federation (google-github-actions/auth), que deja un
 *   archivo external_account en GOOGLE_APPLICATION_CREDENTIALS.
 *   google-auth-library lo soporta y el script habla con Firestore
 *   por REST (firebase-admin 12 no acepta external_account en ADC).
 *   FIREBASE_SERVICE_ACCOUNT (JSON o ruta) sigue aceptado como respaldo.
 *   RESPAWN_FROM                   remitente, ej. "RESPAWN <avisos@soymr.fun>"
 *   RESPAWN_UNSUBSCRIBE_EMAIL      correo para bajas, ej. avisos@soymr.fun
 *   El correo NO vive en Firestore: la cuenta de servicio necesita el
 *   rol Firebase Authentication Admin para consultar el correo por uid
 *   en Firebase Auth (Identity Toolkit) al momento de enviar.
 * Opcionales:
 *   ALERT_MAX_PER_USER (def. 5)    ALERT_MAX_AGE_HOURS (def. 24)
 */
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DRY_RUN = process.argv.includes("--dry-run");
const MAX_PER_USER = Number(process.env.ALERT_MAX_PER_USER || 5);
const MAX_AGE_MS = Number(process.env.ALERT_MAX_AGE_HOURS || 24) * 3600_000;
const FROM = process.env.RESPAWN_FROM || "RESPAWN <avisos@soymr.fun>";
const UNSUB_EMAIL = process.env.RESPAWN_UNSUBSCRIBE_EMAIL || "avisos@soymr.fun";

/* Mismas fuentes y categorías que script.js del sitio. */
const SOURCES = [
  { name: "Eurogamer", category: "Gaming", feed: "https://www.eurogamer.es/feed" },
  { name: "Vandal", category: "Gaming", feed: "https://vandal.elespanol.com/rss" },
  { name: "Nintenderos", category: "Gaming", feed: "https://www.nintenderos.com/feed/" },
  { name: "Hobby Consolas", category: "Gaming", feed: "https://www.hobbyconsolas.com/rss" },
  { name: "Marca", category: "Deportes", feed: "https://e00-marca.uecdn.es/rss/portada.xml" },
  { name: "El País", category: "Política", feed: "https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada" },
  { name: "El Mundo", category: "Política", feed: "https://e00-elmundo.uecdn.es/elmundo/rss/portada.xml" },
  { name: "BBC Mundo", category: "Mundo", feed: "https://feeds.bbci.co.uk/mundo/rss.xml" },
  { name: "Xataka", category: "Redes", feed: "https://www.xataka.com/feedburner.xml" },
  { name: "Genbeta", category: "Redes", feed: "https://www.genbeta.com/feedburner.xml" },
  { name: "Hipertextual", category: "Redes", feed: "https://hipertextual.com/feed" },
  { name: "Espinof", category: "Cine", feed: "https://www.espinof.com/feedburner.xml" },
  { name: "SensaCine", category: "Cine", feed: "https://www.sensacine.com/rss/noticias.xml" },
];

/* Palabras clave extra por tema, además del nombre del tema y su categoría. */
const TOPIC_KEYWORDS = {
  gaming: ["xbox", "playstation", "nintendo", "videojuego", "gaming"],
  cine: ["cine", "película", "serie", "estreno", "netflix"],
  redes: ["tiktok", "instagram", "youtube", "inteligencia artificial", "redes sociales"],
  mundo: ["mundo", "internacional"],
  política: ["elecciones", "gobierno", "congreso", "presidente"],
  deportes: ["fútbol", "champions", "liga", "gol"],
};

const norm = (s = "") =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const escapeHtml = (s = "") =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const decodeEntities = (s = "") =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const stripTags = (s = "") => decodeEntities(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1].trim() : "";
}

async function fetchSource(source) {
  const res = await fetch(source.feed, {
    headers: { "user-agent": "RESPAWN-Alerts/1.0 (+https://respawn.soymr.fun)" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const blocks = xml.match(/<(?:item|entry)[\s>][\s\S]*?<\/(?:item|entry)>/gi) || [];
  return blocks.map((block) => {
    const link = stripTags(tag(block, "link")) ||
      (block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] || "");
    const date = new Date(tag(block, "pubDate") || tag(block, "published") || tag(block, "updated"));
    return {
      title: stripTags(tag(block, "title")),
      link: decodeEntities(link),
      source: source.name,
      category: source.category,
      date,
      summary: stripTags(tag(block, "description") || tag(block, "summary")).slice(0, 220),
    };
  }).filter((i) => i.title && i.link && !Number.isNaN(i.date.getTime())
    && Date.now() - i.date.getTime() < MAX_AGE_MS);
}

async function loadNews() {
  const results = await Promise.allSettled(SOURCES.map(fetchSource));
  results.forEach((r, i) => {
    if (r.status === "rejected") console.warn(`⚠️  ${SOURCES[i].name}: ${r.reason.message}`);
  });
  const seen = new Set();
  return results.filter((r) => r.status === "fulfilled").flatMap((r) => r.value)
    .sort((a, b) => b.date - a.date)
    .filter((i) => (seen.has(i.link) ? false : seen.add(i.link)));
}

function matchesInterests(item, interests) {
  const haystack = norm(`${item.title} ${item.summary}`);
  return interests.some((raw) => {
    const topic = norm(String(raw).trim());
    if (!topic) return false;
    if (topic === norm(item.category)) return true;
    const keywords = [topic, ...(TOPIC_KEYWORDS[topic] || []).map(norm)];
    return keywords.some((k) => haystack.includes(k));
  });
}

function emailHtml(user, items) {
  const rows = items.map((i) => `
    <div style="border-top:1px solid #ddd;padding:16px 0">
      <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7c3aed;font-weight:bold">
        ${escapeHtml(i.source)} · ${escapeHtml(i.category)}</div>
      <h2 style="font-family:Georgia,serif;font-size:22px;line-height:1.25;margin:6px 0">
        <a href="${escapeHtml(i.link)}" style="color:#111;text-decoration:none">${escapeHtml(i.title)}</a></h2>
      ${i.summary ? `<p style="color:#444;line-height:1.5;margin:0 0 8px">${escapeHtml(i.summary)}…</p>` : ""}
      <a href="${escapeHtml(i.link)}" style="color:#111;font-weight:bold">Leer reportaje oficial →</a>
    </div>`).join("");
  const unsub = `mailto:${UNSUB_EMAIL}?subject=${encodeURIComponent("Baja de avisos RESPAWN")}&body=${encodeURIComponent(`Quiero dejar de recibir avisos de RESPAWN.`)}`;
  return `<!doctype html><html lang="es"><body style="margin:0;background:#fff;color:#111">
  <div style="max-width:640px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif">
    <div style="border-bottom:3px double #111;padding-bottom:12px">
      <span style="background:#7c3aed;color:#fff;font-family:Georgia,serif;font-size:26px;padding:2px 10px">R</span>
      <span style="font-family:Georgia,serif;font-size:30px;font-weight:bold;letter-spacing:2px"> RESPAWN</span>
    </div>
    <p>Hola${user.name ? `, ${escapeHtml(user.name.split(" ")[0])}` : ""}. Esto coincide con tus temas de «Me interesa»:</p>
    ${rows}
    <p style="border-top:1px solid #ddd;padding-top:14px;color:#666;font-size:13px">
      Recibes este correo porque marcaste temas en <a href="https://respawn.soymr.fun">respawn.soymr.fun</a>.
      <a href="${unsub}">Dejar de recibir avisos</a>.</p>
  </div></body></html>`;
}

/* ---------- Firestore por REST ----------
 * firebase-admin 12.7 applicationDefault() rechaza el archivo
 * external_account que genera WIF («Invalid contents in the credentials
 * file»). google-auth-library sí lo soporta: de ahí sacamos el access
 * token y hablamos con la API REST de Firestore directamente. */

export function fromFirestoreValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return new Date(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromFirestoreValue);
  if ("mapValue" in v) return fromFirestoreFields(v.mapValue.fields || {});
  if ("bytesValue" in v || "referenceValue" in v || "geoPointValue" in v) {
    return v.bytesValue ?? v.referenceValue ?? v.geoPointValue;
  }
  return null;
}

export function fromFirestoreFields(fields = {}) {
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, fromFirestoreValue(v)]));
}

export function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isInteger(value)
      ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toFirestoreValue) } };
  }
  if (typeof value === "object") {
    return { mapValue: { fields: toFirestoreFields(value) } };
  }
  return { stringValue: String(value) };
}

export function toFirestoreFields(obj = {}) {
  return Object.fromEntries(
    Object.entries(obj).map(([k, v]) => [k, toFirestoreValue(v)]));
}

export function docToObject(doc) {
  const name = doc?.name || "";
  return { uid: name.split("/").pop(), ...fromFirestoreFields(doc?.fields || {}) };
}

async function loadFirestore() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  const hasAdc = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  if (!raw && !hasAdc) return null;

  let GoogleAuth;
  try {
    ({ GoogleAuth } = await import("google-auth-library"));
  } catch {
    console.error("❌ Falta google-auth-library. Corre: cd alerts && npm install");
    process.exit(1);
  }

  let credentials = null;
  if (raw) {
    credentials = existsSync(raw) ? JSON.parse(readFileSync(raw, "utf8")) : JSON.parse(raw);
  }
  const projectId = process.env.FIREBASE_PROJECT_ID
    || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT
    || credentials?.project_id || "respawn-6c32d";
  const auth = new GoogleAuth({
    ...(credentials ? { credentials } : {}),
    projectId,
    scopes: ["https://www.googleapis.com/auth/datastore",
      "https://www.googleapis.com/auth/firebase",
      "https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}`
    + "/databases/(default)/documents";

  async function fsFetch(path, options = {}) {
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Google no devolvió access token (revisa WIF/ADC)");
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore REST ${res.status} en ${path}: ${(await res.text()).slice(0, 300)}`);
    }
    return res.json();
  }

  return {
    async listUsers() {
      const users = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({ pageSize: "100" });
        if (pageToken) q.set("pageToken", pageToken);
        const data = await fsFetch(`/users?${q}`);
        users.push(...(data?.documents || []).map(docToObject));
        pageToken = data?.nextPageToken || "";
      } while (pageToken);
      return users;
    },
    async alertExists(id) {
      return Boolean(await fsFetch(`/alertLog/${encodeURIComponent(id)}`));
    },
    /* Migración: borra email/emailEnc heredados (updateMask los incluye
       pero fields los omite) y deja solo emailHash si se conoce. */
    async purgeUserEmail(uid, emailHash) {
      const q = new URLSearchParams();
      ["email", "emailEnc", ...(emailHash ? ["emailHash"] : [])]
        .forEach((f) => q.append("updateMask.fieldPaths", f));
      await fsFetch(`/users/${encodeURIComponent(uid)}?${q}`, {
        method: "PATCH",
        body: JSON.stringify({
          fields: emailHash ? toFirestoreFields({ emailHash }) : {} }),
      });
    },
    /* Correo por uid directo en Firebase Auth (no se guarda en Firestore).
       Requiere rol Firebase Authentication Admin en la cuenta de servicio. */
    async lookupEmail(uid) {
      return lookupEmailByUid(uid, async () => (await client.getAccessToken()).token);
    },
    async writeAlert(id, fields) {
      await fsFetch(`/alertLog/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ fields: toFirestoreFields(fields) }),
      });
    },
  };
}


/* ---------- Correo protegido ----------
 * En Firestore solo vive emailHash; el correo se consulta por uid en
 * Firebase Auth al enviar y nunca se imprime completo en logs. */
export const maskEmail = (e) => {
  const [u, d] = String(e || "").split("@");
  return d ? `${(u || "?")[0]}***@${d}` : "(sin correo)";
};
export const emailHashOf = (e) =>
  createHash("sha256").update(String(e || "").trim().toLowerCase()).digest("hex");

export async function lookupEmailByUid(uid, getToken, fetchImpl = fetch) {
  const token = await getToken();
  if (!token) throw new Error("Google no devolvió access token (revisa WIF/ADC)");
  const res = await fetchImpl(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-goog-user-project": process.env.FIREBASE_PROJECT_ID || "respawn-6c32d",
      },
      body: JSON.stringify({ localId: [uid] }),
      signal: AbortSignal.timeout(20_000),
    });
  if (!res.ok) {
    throw new Error(`Identity Toolkit ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  const user = (data.users || []).find((u) => u.localId === uid) || data.users?.[0];
  return String(user?.email || "").trim().toLowerCase();
}

const logId = (uid, link) => createHash("sha256").update(`${uid}|${link}`).digest("hex");

async function main() {
  const news = await loadNews();
  console.log(`📰 ${news.length} noticias recientes de ${SOURCES.length} fuentes.`);

  const db = await loadFirestore();
  if (!db) {
    console.log("ℹ️  Sin credenciales de Firebase (ADC/WIF): no se leen usuarios ni se envía nada.");
    console.log("   Configura los secretos según alerts/README.md y vuelve a correr.");
    if (DRY_RUN) console.log("✅ Dry-run terminado sin enviar correos.");
    return;
  }

  const allUsers = await db.listUsers();
  // Migración: borrar email/emailEnc heredados; en Firestore solo emailHash.
  for (const u of allUsers) {
    if (u.email || u.emailEnc) {
      try {
        await db.purgeUserEmail(u.uid, u.email ? emailHashOf(u.email) : (u.emailHash || ""));
        console.log(`🔒 Correo retirado de Firestore: ${maskEmail(u.email)}`);
      } catch (err) {
        console.warn(`⚠️  No se pudo retirar el correo de ${maskEmail(u.email)}: ${err.message}`);
      }
      delete u.email; delete u.emailEnc;
    }
  }
  const candidates = allUsers.filter((u) =>
    Array.isArray(u.interests) && u.interests.length
    && u.emailAlerts !== false && !u.unsubscribed);
  const users = [];
  for (const u of candidates) {
    try {
      const email = await db.lookupEmail(u.uid);
      if (email) users.push({ ...u, email });
      else console.warn(`⚠️  Sin correo en Firebase Auth para uid ${String(u.uid).slice(0, 6)}…: se salta`);
    } catch (err) {
      console.warn(`⚠️  Lookup de correo falló para uid ${String(u.uid).slice(0, 6)}…: ${err.message}; se salta`);
    }
  }
  console.log(`👥 ${users.length} usuarios con correo e intereses.`);

  for (const user of users) {
    const matched = news.filter((i) => matchesInterests(i, user.interests));
    const fresh = [];
    for (const item of matched) {
      if (fresh.length >= MAX_PER_USER) break;
      const id = logId(user.uid, item.link);
      if (!(await db.alertExists(id))) fresh.push({ item, id });
    }
    if (!fresh.length) { console.log(`— ${maskEmail(user.email)}: sin novedades`); continue; }

    const items = fresh.map((f) => f.item);
    if (DRY_RUN) {
      console.log(`📧 [dry-run] Para ${maskEmail(user.email)} (${user.interests.join(", ")}):`);
      items.forEach((i) => console.log(`   · [${i.source}] ${i.title}\n     ${i.link}`));
      continue;
    }
    if (!process.env.RESEND_API_KEY) {
      console.error("❌ Falta RESEND_API_KEY: no se envió nada. Ver alerts/README.md");
      process.exit(1);
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: FROM,
        to: [user.email],
        subject: items.length === 1
          ? `RESPAWN: ${items[0].title}`
          : `RESPAWN: ${items.length} noticias de tus temas`,
        html: emailHtml(user, items),
        headers: { "List-Unsubscribe": `<mailto:${UNSUB_EMAIL}?subject=Baja%20de%20avisos%20RESPAWN>` },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.error(`❌ Resend ${res.status} para ${maskEmail(user.email)}: ${await res.text()}`);
      continue; // no se marca como enviado: se reintenta en la próxima corrida
    }
    for (const { item, id } of fresh) {
      await db.writeAlert(id, {
        uid: user.uid, emailHash: emailHashOf(user.email), link: item.link, title: item.title,
        source: item.source, sentAt: new Date(),
      });
    }
    console.log(`✅ Enviado a ${maskEmail(user.email)}: ${items.length} noticias`);
  }
  console.log(DRY_RUN ? "✅ Dry-run terminado sin enviar correos." : "✅ Corrida terminada.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error("❌", err.message); process.exit(1); });
}
