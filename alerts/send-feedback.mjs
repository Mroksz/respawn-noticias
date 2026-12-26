#!/usr/bin/env node
/* Racha Infinita — Feedback de jugadores por correo
 *
 * Lee la colección `feedback` de Firestore del proyecto racha-infinita,
 * toma los documentos sin `sentAt` y manda UN correo resumen con Resend
 * a Jaret. Solo marca `sentAt` en cada documento si Resend acepta el
 * envío; si falla, quedan pendientes para la próxima corrida.
 * Sin feedback nuevo no manda nada.
 *
 * Uso:
 *   node alerts/send-feedback.mjs --dry-run   # solo imprime qué enviaría
 *   node alerts/send-feedback.mjs             # envío real (requiere claves)
 *
 * Variables de entorno (secretos, nunca en el repo):
 *   RESEND_API_KEY   clave de Resend (la misma de los avisos RESPAWN)
 *   (Firebase) Sin clave privada: en GitHub Actions se usa Workload
 *   Identity Federation (google-github-actions/auth), que deja un
 *   archivo external_account en GOOGLE_APPLICATION_CREDENTIALS.
 *   google-auth-library lo soporta y el script habla con Firestore
 *   por REST, con x-goog-user-project: racha-infinita (la cuenta de
 *   servicio respawn-alerts tiene datastore.user en ese proyecto).
 *   FIREBASE_SERVICE_ACCOUNT (JSON o ruta) sigue aceptado como respaldo.
 * Opcionales:
 *   RACHA_FEEDBACK_TO    destinatario (def. okmr50422@gmail.com)
 *   RACHA_FEEDBACK_FROM  remitente (def. "Racha Infinita <avisos@soymr.fun>")
 *   RACHA_PROJECT_ID     proyecto Firestore (def. racha-infinita)
 */
import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DRY_RUN = process.argv.includes("--dry-run");
const PROJECT_ID = process.env.RACHA_PROJECT_ID || "racha-infinita";
const TO = process.env.RACHA_FEEDBACK_TO || "okmr50422@gmail.com";
const FROM = process.env.RACHA_FEEDBACK_FROM || "Racha Infinita <avisos@soymr.fun>";

const escapeHtml = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- Firestore por REST (mismo patrón que send-alerts.mjs) ---------- */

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
  return { id: name.split("/").pop(), ...fromFirestoreFields(doc?.fields || {}) };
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
  const auth = new GoogleAuth({
    ...(credentials ? { credentials } : {}),
    projectId: PROJECT_ID,
    scopes: ["https://www.googleapis.com/auth/datastore",
      "https://www.googleapis.com/auth/firebase",
      "https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();
  const base = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}`
    + "/databases/(default)/documents";

  async function fsFetch(path, options = {}) {
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Google no devolvió access token (revisa WIF/ADC)");
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-goog-user-project": PROJECT_ID,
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
    async listFeedback() {
      const docs = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({ pageSize: "100" });
        if (pageToken) q.set("pageToken", pageToken);
        const data = await fsFetch(`/feedback?${q}`);
        docs.push(...(data?.documents || []).map(docToObject));
        pageToken = data?.nextPageToken || "";
      } while (pageToken);
      return docs;
    },
    /* Marca sentAt sin tocar los demás campos (updateMask solo sentAt). */
    async markSent(id, when) {
      const q = new URLSearchParams();
      q.append("updateMask.fieldPaths", "sentAt");
      await fsFetch(`/feedback/${encodeURIComponent(id)}?${q}`, {
        method: "PATCH",
        body: JSON.stringify({ fields: toFirestoreFields({ sentAt: when }) }),
      });
    },
  };
}

/* ---------- Correo ---------- */

function feedbackDate(f) {
  const d = f.createdAt instanceof Date ? f.createdAt
    : (f.createdAt ? new Date(f.createdAt) : null);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

const fmtDate = (d) => d
  ? d.toLocaleString("es-MX", { timeZone: "America/Merida", dateStyle: "medium", timeStyle: "short" })
  : "sin fecha";

function emailHtml(items) {
  const rows = items.map((f) => `
    <div style="border-top:1px solid #ddd;padding:16px 0">
      <div style="font-size:13px;color:#666">
        <strong style="color:#111">${escapeHtml(f.name || "Jugador")}</strong>
        · ${escapeHtml(fmtDate(feedbackDate(f)))}</div>
      <p style="color:#111;line-height:1.5;margin:8px 0 0;white-space:pre-wrap">${escapeHtml(f.text || "")}</p>
    </div>`).join("");
  return `<!doctype html><html lang="es"><body style="margin:0;background:#fff;color:#111">
  <div style="max-width:640px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif">
    <div style="border-bottom:3px double #111;padding-bottom:12px">
      <span style="font-size:26px">🔥</span>
      <span style="font-family:Georgia,serif;font-size:28px;font-weight:bold;letter-spacing:1px"> Racha Infinita</span>
    </div>
    <p>${items.length === 1
      ? "Llegó un comentario nuevo de un jugador:"
      : `Llegaron ${items.length} comentarios nuevos de jugadores:`}</p>
    ${rows}
    <p style="border-top:1px solid #ddd;padding-top:14px;color:#666;font-size:13px">
      Feedback enviado desde <a href="https://racha.soymr.fun">racha.soymr.fun</a>.</p>
  </div></body></html>`;
}

async function main() {
  const db = await loadFirestore();
  if (!db) {
    console.log("ℹ️  Sin credenciales de Firebase (ADC/WIF): no se lee feedback ni se envía nada.");
    if (DRY_RUN) console.log("✅ Dry-run terminado sin enviar correos.");
    return;
  }

  const all = await db.listFeedback();
  const pending = all
    .filter((f) => !f.sentAt && String(f.text || "").trim())
    .sort((a, b) => (feedbackDate(a)?.getTime() || 0) - (feedbackDate(b)?.getTime() || 0));
  console.log(`💬 ${pending.length} feedback nuevo(s) de ${all.length} en total.`);
  if (!pending.length) {
    console.log("— Sin feedback nuevo: no se manda correo.");
    return;
  }

  if (DRY_RUN) {
    console.log(`📧 [dry-run] Se enviaría un correo con ${pending.length} feedback:`);
    pending.forEach((f) => console.log(
      `   · ${f.name || "Jugador"} (${fmtDate(feedbackDate(f))}): ${String(f.text).slice(0, 120)}`));
    console.log("✅ Dry-run terminado sin enviar correos ni marcar sentAt.");
    return;
  }
  if (!process.env.RESEND_API_KEY) {
    console.error("❌ Falta RESEND_API_KEY: no se envió nada ni se marcó sentAt.");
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
      to: [TO],
      subject: pending.length === 1
        ? "🔥 Racha Infinita: nuevo feedback de un jugador"
        : `🔥 Racha Infinita: ${pending.length} feedback nuevos`,
      html: emailHtml(pending),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    // No se marca sentAt: se reintenta en la próxima corrida.
    console.error(`❌ Resend ${res.status}: ${await res.text()}`);
    process.exit(1);
  }

  const sentAt = new Date();
  let marked = 0;
  for (const f of pending) {
    try {
      await db.markSent(f.id, sentAt);
      marked += 1;
    } catch (err) {
      console.warn(`⚠️  Correo enviado pero no se pudo marcar sentAt en ${f.id}: ${err.message}`);
    }
  }
  console.log(`✅ Correo enviado con ${pending.length} feedback; sentAt marcado en ${marked}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error("❌", err.message); process.exit(1); });
}
