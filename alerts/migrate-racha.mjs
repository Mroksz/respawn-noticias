#!/usr/bin/env node
/* Racha Infinita — Migración a su propio Firebase
 *
 * Copia usuarios de Firebase Auth (mismo uid), leaderboard y la parte
 * de juego de users desde el proyecto compartido de RESPAWN al proyecto
 * propio de Racha Infinita. NO borra ni modifica nada del origen.
 * Idempotente: se puede correr varias veces; los usuarios Auth que ya
 * existen en destino se cuentan y se saltan, y los documentos de
 * Firestore se reescriben con el mismo ID y contenido del origen.
 * Ojo: correrlo DESPUÉS del corte sobrescribiría el progreso nuevo del
 * destino con el viejo del origen; úsalo solo para la migración.
 *
 * Se corre en GitHub Actions del repo respawn-noticias con Workload
 * Identity Federation (google-github-actions/auth deja el archivo
 * external_account en GOOGLE_APPLICATION_CREDENTIALS). La cuenta de
 * servicio respawn-alerts necesita datastore.user + firebaseauth.admin
 * en AMBOS proyectos.
 *
 * Uso:
 *   node alerts/migrate-racha.mjs --dry-run   # solo cuenta, no escribe
 *   node alerts/migrate-racha.mjs             # migración real
 *
 * Variables opcionales:
 *   RACHA_SOURCE_PROJECT  (def. respawn-6c32d)
 *   RACHA_DEST_PROJECT    (def. racha-infinita)
 *   FIREBASE_SERVICE_ACCOUNT  JSON/ruta, respaldo local (no hace falta)
 */
import { readFileSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DRY_RUN = process.argv.includes("--dry-run");
const SOURCE = process.env.RACHA_SOURCE_PROJECT || "respawn-6c32d";
const DEST = process.env.RACHA_DEST_PROJECT || "racha-infinita";

/* Solo campos del juego; interests/emailAlerts/email/emailEnc son de
 * RESPAWN y NO viajan. El correo vive solo en Firebase Auth. */
const GAME_USER_FIELDS = [
  "name", "displayName", "guestName", "accountType", "photo",
  "customPhoto", "photoMeta", "customUpdatedAt", "emailHash",
  "progress", "updatedAt",
];

const maskEmail = (e) => {
  const [u, d] = String(e || "").split("@");
  return d ? `${(u || "?")[0]}***@${d}` : "(sin correo)";
};

async function loadGoogle() {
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
    scopes: ["https://www.googleapis.com/auth/datastore",
      "https://www.googleapis.com/auth/firebase",
      "https://www.googleapis.com/auth/cloud-platform"],
  });
  const client = await auth.getClient();

  async function apiFetch(url, project, options = {}) {
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Google no devolvió access token (revisa WIF/ADC)");
    const res = await fetch(url, {
      ...options,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-goog-user-project": project,
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`${options.method || "GET"} ${url.split("?")[0]} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    return res.json();
  }

  const fsBase = (project) =>
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const idBase = (project) =>
    `https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts`;

  return {
    /* Todos los usuarios de Firebase Auth del proyecto (paginado). */
    async listAuthUsers(project) {
      const users = [];
      let nextPageToken = "";
      do {
        const q = new URLSearchParams({ maxResults: "1000" });
        if (nextPageToken) q.set("nextPageToken", nextPageToken);
        const data = await apiFetch(`${idBase(project)}:batchGet?${q}`, project);
        users.push(...(data?.users || []));
        nextPageToken = data?.nextPageToken || "";
      } while (nextPageToken);
      return users;
    },
    /* Crea usuarios conservando uid/proveedor. Devuelve errores por
       índice (batchCreate no falla todo si uno ya existe). */
    async createAuthUsers(project, users) {
      const errors = [];
      for (let i = 0; i < users.length; i += 100) {
        const chunk = users.slice(i, i + 100);
        const data = await apiFetch(`${idBase(project)}:batchCreate`, project, {
          method: "POST",
          body: JSON.stringify({ users: chunk }),
        });
        for (const e of data?.error || []) {
          errors.push({ user: chunk[e.index], message: e.message || "error desconocido" });
        }
      }
      return errors;
    },
    /* Documentos crudos de una colección (fields tal cual, sin convertir,
       para copiar tipos exactos: timestamps, mapas, dataURLs…). */
    async listDocs(project, collection) {
      const docs = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({ pageSize: "100" });
        if (pageToken) q.set("pageToken", pageToken);
        const data = await apiFetch(`${fsBase(project)}/${collection}?${q}`, project);
        docs.push(...(data?.documents || []));
        pageToken = data?.nextPageToken || "";
      } while (pageToken);
      return docs;
    },
    async writeDoc(project, collection, id, fields) {
      await apiFetch(`${fsBase(project)}/${collection}/${encodeURIComponent(id)}`, project, {
        method: "PATCH",
        body: JSON.stringify({ fields }),
      });
    },
  };
}

/* Usuario Auth origen → formato de importación, mismo uid. Conserva
 * correo, nombre, foto y proveedor Google (rawId = sub de Google),
 * incluidos anónimos (solo localId). Sin contraseñas: nadie las usa. */
export function toImportUser(u) {
  const out = { localId: u.localId };
  if (u.email) out.email = u.email;
  if (u.emailVerified != null) out.emailVerified = Boolean(u.emailVerified);
  if (u.displayName) out.displayName = u.displayName;
  if (u.photoUrl) out.photoUrl = u.photoUrl;
  if (u.disabled) out.disabled = true;
  if (u.createdAt) out.createdAt = Number(u.createdAt);
  if (u.lastLoginAt) out.lastLoginAt = Number(u.lastLoginAt);
  if (u.customAttributes) out.customAttributes = u.customAttributes;
  const providers = (u.providerUserInfo || [])
    .filter((p) => p.providerId && p.providerId !== "password")
    .map((p) => ({
      providerId: p.providerId,
      rawId: p.rawId || p.federatedId || "",
      ...(p.email ? { email: p.email } : {}),
      ...(p.displayName ? { displayName: p.displayName } : {}),
      ...(p.photoUrl ? { photoUrl: p.photoUrl } : {}),
    }))
    .filter((p) => p.rawId);
  if (providers.length) out.providerUserInfo = providers;
  return out;
}

const docId = (doc) => (doc?.name || "").split("/").pop();

export function pickGameFields(fields = {}) {
  return Object.fromEntries(
    Object.entries(fields).filter(([k]) => GAME_USER_FIELDS.includes(k)));
}

async function main() {
  console.log(`🚚 Migración Racha Infinita: ${SOURCE} → ${DEST}${DRY_RUN ? " (dry-run)" : ""}`);
  const google = await loadGoogle();
  if (!google) {
    console.log("ℹ️  Sin credenciales de Google (ADC/WIF): no se puede leer ni migrar nada.");
    console.log("   Corre esto en GitHub Actions con WIF, como send-alerts.mjs.");
    if (DRY_RUN) { console.log("✅ Dry-run terminado sin tocar nada."); return; }
    process.exit(1);
  }

  /* 1) Firebase Auth: mismos uid en destino. */
  const [srcAuth, dstAuth] = await Promise.all([
    google.listAuthUsers(SOURCE), google.listAuthUsers(DEST)]);
  const dstUids = new Set(dstAuth.map((u) => u.localId));
  const dstEmails = new Set(dstAuth.map((u) => String(u.email || "").toLowerCase()).filter(Boolean));
  const pending = srcAuth.filter((u) =>
    !dstUids.has(u.localId)
    && !(u.email && dstEmails.has(String(u.email).toLowerCase())));
  const googleCount = srcAuth.filter((u) =>
    (u.providerUserInfo || []).some((p) => p.providerId === "google.com")).length;
  console.log(`👥 Auth origen: ${srcAuth.length} usuarios `
    + `(${googleCount} Google, ${srcAuth.length - googleCount} invitados/anónimos); `
    + `ya en destino: ${srcAuth.length - pending.length}; por crear: ${pending.length}.`);
  let authCreated = 0, authSkipped = srcAuth.length - pending.length;
  if (!DRY_RUN && pending.length) {
    const errors = await google.createAuthUsers(DEST, pending.map(toImportUser));
    const hard = [];
    for (const { user, message } of errors) {
      if (/EXISTS|DUPLICATE/i.test(message)) authSkipped++;
      else hard.push({ user, message });
    }
    authCreated = pending.length - errors.length;
    for (const { user, message } of hard) {
      console.warn(`⚠️  Auth no creado ${maskEmail(user?.email)} `
        + `(uid ${String(user?.localId || "").slice(0, 6)}…): ${message}`);
    }
    if (hard.length) console.warn(`⚠️  ${hard.length} usuarios Auth con error (revisa arriba).`);
  }
  console.log(`👥 Auth: ${DRY_RUN ? "se crearían" : "creados"} ${DRY_RUN ? pending.length : authCreated}, `
    + `ya existían ${authSkipped}.`);

  /* 2) leaderboard completo, mismos IDs. */
  const leaderboard = await google.listDocs(SOURCE, "leaderboard");
  if (!DRY_RUN) {
    for (const doc of leaderboard) {
      await google.writeDoc(DEST, "leaderboard", docId(doc), doc.fields || {});
    }
  }
  console.log(`🏆 leaderboard: ${leaderboard.length} documentos ${DRY_RUN ? "por copiar" : "copiados"}.`);

  /* 3) users solo con campos del juego. */
  const users = await google.listDocs(SOURCE, "users");
  let copied = 0, skipped = 0;
  for (const doc of users) {
    const fields = pickGameFields(doc.fields || {});
    if (!Object.keys(fields).length) { skipped++; continue; } // solo RESPAWN
    if (!DRY_RUN) await google.writeDoc(DEST, "users", docId(doc), fields);
    copied++;
  }
  console.log(`🎮 users: ${copied} documentos de juego ${DRY_RUN ? "por copiar" : "copiados"}, `
    + `${skipped} saltados (solo RESPAWN, sin datos del juego).`);
  console.log("🔒 No se copiaron interests/emailAlerts ni correos; el origen quedó intacto.");
  console.log(DRY_RUN ? "✅ Dry-run terminado sin escribir nada." : "✅ Migración terminada.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error("❌", err.message); process.exit(1); });
}
