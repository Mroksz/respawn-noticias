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
 *   Identity Federation (google-github-actions/auth) y el script toma
 *   las credenciales por defecto (ADC). FIREBASE_SERVICE_ACCOUNT (JSON
 *   o ruta) sigue aceptado como respaldo, pero ya no es necesario.
 *   RESPAWN_FROM                   remitente, ej. "RESPAWN <avisos@soymr.fun>"
 *   RESPAWN_UNSUBSCRIBE_EMAIL      correo para bajas, ej. avisos@soymr.fun
 * Opcionales:
 *   ALERT_MAX_PER_USER (def. 5)    ALERT_MAX_AGE_HOURS (def. 24)
 */
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";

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
  const unsub = `mailto:${UNSUB_EMAIL}?subject=${encodeURIComponent("Baja de avisos RESPAWN")}&body=${encodeURIComponent(`Quiero dejar de recibir avisos de RESPAWN (${user.email}).`)}`;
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

async function loadFirestore() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  // ADC: google-github-actions/auth (WIF) deja GOOGLE_APPLICATION_CREDENTIALS
  // apuntando a un archivo de credenciales federadas, sin clave privada.
  const hasAdc = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS)
    || process.env.GITHUB_ACTIONS === "true";
  if (!raw && !hasAdc) return null;
  let admin;
  try {
    admin = (await import("firebase-admin")).default;
  } catch {
    console.error("❌ Falta firebase-admin. Corre: cd alerts && npm install");
    process.exit(1);
  }
  if (!admin.apps.length) {
    if (raw) {
      const credentials = existsSync(raw) ? JSON.parse(readFileSync(raw, "utf8")) : JSON.parse(raw);
      admin.initializeApp({ credential: admin.credential.cert(credentials) });
    } else {
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId: process.env.FIREBASE_PROJECT_ID
          || process.env.GOOGLE_CLOUD_PROJECT || "respawn-6c32d",
      });
    }
  }
  return admin.firestore();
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

  const snap = await db.collection("users").get();
  const users = snap.docs.map((d) => ({ uid: d.id, ...d.data() }))
    .filter((u) => u.email && Array.isArray(u.interests) && u.interests.length
      && u.emailAlerts !== false && !u.unsubscribed);
  console.log(`👥 ${users.length} usuarios con correo e intereses.`);

  for (const user of users) {
    const matched = news.filter((i) => matchesInterests(i, user.interests));
    const fresh = [];
    for (const item of matched) {
      if (fresh.length >= MAX_PER_USER) break;
      const ref = db.collection("alertLog").doc(logId(user.uid, item.link));
      if (!(await ref.get()).exists) fresh.push({ item, ref });
    }
    if (!fresh.length) { console.log(`— ${user.email}: sin novedades`); continue; }

    const items = fresh.map((f) => f.item);
    if (DRY_RUN) {
      console.log(`📧 [dry-run] Para ${user.email} (${user.interests.join(", ")}):`);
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
      console.error(`❌ Resend ${res.status} para ${user.email}: ${await res.text()}`);
      continue; // no se marca como enviado: se reintenta en la próxima corrida
    }
    const batch = db.batch();
    fresh.forEach(({ item, ref }) => batch.set(ref, {
      uid: user.uid, email: user.email, link: item.link, title: item.title,
      source: item.source, sentAt: new Date(),
    }));
    await batch.commit();
    console.log(`✅ Enviado a ${user.email}: ${items.length} noticias`);
  }
  console.log(DRY_RUN ? "✅ Dry-run terminado sin enviar correos." : "✅ Corrida terminada.");
}

main().catch((err) => { console.error("❌", err.message); process.exit(1); });
