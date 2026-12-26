/* RESPAWN — Noticias gaming de último momento
   Fuentes RSS en español; cada noticia enlaza a su reportaje oficial. */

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
const CATEGORIES = ["Portada", "Gaming", "Cine", "Redes", "Mundo", "Política", "Deportes"];

const state = { items: [], source: "Portada", query: "", appliedQuery: "" };

const grid = document.getElementById("newsGrid");
const featured = document.getElementById("featuredSection");
const emptyState = document.getElementById("emptyState");
const errorState = document.getElementById("errorState");
const countLabel = document.getElementById("countLabel");
const updatedAt = document.getElementById("updatedAt");

/* Fondo blanco fijo */
document.documentElement.dataset.theme = "light";
localStorage.removeItem("respawn-appearance");

document.getElementById("todayLabel").textContent =
  new Date().toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/* ---------- Utilidades ---------- */
/* Imágenes de noticias: si falla la HD, cae a la miniatura (sin onerror
   inline, para que el CSP pueda prohibir scripts en línea). */
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img?.tagName !== "IMG" || !img.dataset?.fallback) return;
  if (img.src !== img.dataset.fallback) img.src = img.dataset.fallback;
  else img.remove();
}, true);

/* Imágenes de noticias: si falla la HD, cae a la miniatura (sin onerror
   inline, para que el CSP pueda prohibir scripts en línea). */
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img?.tagName !== "IMG" || !img.dataset?.fallback) return;
  if (img.src !== img.dataset.fallback) img.src = img.dataset.fallback;
  else img.remove();
}, true);

/* Solo URLs http/https de los feeds: nada de javascript:/data: en href/src. */
const safeUrl = (url = "") => {
  try { const u = new URL(url); return ["http:", "https:"].includes(u.protocol) ? u.href : "#"; }
  catch { return "#"; }
};
const escapeHtml = (text = "") =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function stripHtml(html = "") {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
}

function firstImage(html = "") {
  // Prefiere la versión más grande del srcset si el feed la trae.
  const srcset = html.match(/srcset=["']([^"']+)["']/i)?.[1];
  if (srcset) {
    const candidates = srcset.split(",").map((part) => {
      const [url, size] = part.trim().split(/\s+/);
      return { url, width: parseInt(size) || 0 };
    }).filter((c) => c.url);
    if (candidates.length) return candidates.sort((a, b) => b.width - a.width)[0].url;
  }
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match ? match[1] : "";
}

/* Muchos feeds entregan miniaturas chicas; pide la versión grande
   cuando la URL trae el tamaño (BBC, WordPress, CDNs con ?w=, etc.). */
function hiResImage(url = "") {
  if (!url) return "";
  let out = url.replace(/&amp;/g, "&");
  out = out.replace(/(ichef\.bbci\.co\.uk\/ace\/(?:ws|standard)\/)\d+\//i, "$11024/");
  out = out.replace(/([?&])(w|width)=\d+/gi, "$1$2=1600");
  out = out.replace(/([?&])(h|height)=\d+/gi, "$1$2=900");
  out = out.replace(/([?&])(q|quality)=\d+/gi, "$1$2=95");
  out = out.replace(/([?&])resize=\d+(?:%2C|,)\d+/gi, "$1resize=1600%2C900");
  out = out.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)(?:[?#]|$))/i, "");
  out = out.replace(/\/(?:resize|thumb|thumbnail)\/\d+x\d+\//i, "/");
  return out;
}

function timeAgo(date) {
  const seconds = Math.max(1, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 3600) return `hace ${Math.max(1, Math.floor(seconds / 60))} min`;
  if (seconds < 86400) return `hace ${Math.floor(seconds / 3600)} h`;
  return `hace ${Math.floor(seconds / 86400)} d`;
}

/* ---------- Carga de fuentes ---------- */
async function fetchSource(source) {
  const url = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(source.feed)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.status !== "ok" || !Array.isArray(data.items)) throw new Error("Feed inválido");

  return data.items.map((item) => ({
    title: stripHtml(item.title),
    link: item.link,
    source: source.name,
    category: source.category,
    date: new Date(item.pubDate.replace(" ", "T")),
    image: hiResImage(item.enclosure?.link || firstImage(item.content || item.description || "") || item.thumbnail || ""),
    imageFallback: item.thumbnail || item.enclosure?.link || "",
    summary: stripHtml(item.description || "").slice(0, 220),
  })).filter((item) => item.title && item.link && !Number.isNaN(item.date.getTime()));
}

async function loadNews() {
  const refreshBtn = document.getElementById("refreshBtn");
  refreshBtn?.classList.add("spinning");
  errorState.classList.add("hidden");
  grid.innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton"></div>').join("");
  featured.innerHTML = "";

  const results = await Promise.allSettled(SOURCES.map(fetchSource));
  const items = results
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => r.value)
    .sort((a, b) => b.date - a.date);

  refreshBtn?.classList.remove("spinning");

  if (!items.length) {
    grid.innerHTML = "";
    errorState.classList.remove("hidden");
    return;
  }

  // Sin duplicados por enlace
  const seen = new Set();
  state.items = items.filter((item) => (seen.has(item.link) ? false : seen.add(item.link)));
  updatedAt.textContent = `Actualizado ${new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}`;
  renderTicker();
  render();
}

/* ---------- Render ---------- */
function renderTicker() {
  const headlines = state.items.slice(0, 10)
    .map((item) => `<a href="${escapeHtml(safeUrl(item.link))}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>`)
    .join('<span class="ticker-sep">///</span>');
  document.getElementById("tickerTrack").innerHTML = headlines + '<span class="ticker-sep">///</span>' + headlines;
}

function cardHtml(item) {
  return `
  <article class="news-card">
    ${item.image ? `<img src="${escapeHtml(safeUrl(item.image))}" data-fallback="${escapeHtml(item.imageFallback || "")}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />` : ""}
    <div class="news-body">
      <div class="kicker">
        <span class="source-badge">${escapeHtml(item.source)}</span>
        <time datetime="${item.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(item.date)}</time>
      </div>
      <h3>${escapeHtml(item.title)}</h3>
      ${item.summary ? `<p>${escapeHtml(item.summary)}…</p>` : '<div class="flex-1"></div>'}
      <a class="read-link mt-5" href="${escapeHtml(safeUrl(item.link))}" target="_blank" rel="noopener">
        Leer reportaje oficial <i class="fa-solid fa-arrow-up-right-from-square text-xs"></i>
      </a>
    </div>
  </article>`;
}

function render() {
  const banner = document.getElementById("searchBanner");
  if (state.appliedQuery) {
    banner.innerHTML = `Todo lo relacionado con <strong>«${escapeHtml(state.appliedQuery)}»</strong>
      <button id="clearSearch" class="clear-search" type="button">Limpiar búsqueda</button>`;
    banner.classList.remove("hidden");
    document.getElementById("clearSearch").addEventListener("click", () => applySearch(""));
  } else {
    banner.classList.add("hidden");
    banner.innerHTML = "";
  }
  const query = state.query.toLowerCase();
  const filtered = state.items.filter((item) =>
    (state.source === "Portada" || item.category === state.source) &&
    (!query || `${item.title} ${item.summary}`.toLowerCase().includes(query))
  );

  const [first, ...rest] = filtered;
  featured.innerHTML = first ? `
    <article class="featured-card">
      ${first.image ? `<img src="${escapeHtml(safeUrl(first.image))}" data-fallback="${escapeHtml(first.imageFallback || "")}" alt="" fetchpriority="high" decoding="async" referrerpolicy="no-referrer" />` : ""}
      <div class="featured-body">
        <div class="kicker">
          <span class="source-badge">${escapeHtml(first.source)}</span>
          <span class="breaking-badge">Último momento</span>
          <time datetime="${first.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(first.date)}</time>
        </div>
        <h2>${escapeHtml(first.title)}</h2>
        ${first.summary ? `<p>${escapeHtml(first.summary)}…</p>` : ""}
        <a class="read-link" href="${escapeHtml(safeUrl(first.link))}" target="_blank" rel="noopener">
          Leer reportaje oficial <i class="fa-solid fa-arrow-up-right-from-square text-xs"></i>
        </a>
      </div>
    </article>` : "";

  grid.innerHTML = rest.map(cardHtml).join("");
  emptyState.classList.toggle("hidden", filtered.length > 0);
  countLabel.textContent = filtered.length ? `${filtered.length} noticias` : "";
}

/* ---------- Filtros y búsqueda ---------- */
const filtersBox = document.getElementById("sourceFilters");
CATEGORIES.forEach((name) => {
  const btn = document.createElement("button");
  btn.className = "filter-chip" + (name === "Portada" ? " active" : "");
  btn.textContent = name;
  btn.addEventListener("click", () => {
    state.source = name;
    filtersBox.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("active", chip === btn));
    render();
  });
  filtersBox.appendChild(btn);
});

const searchInput = document.getElementById("searchInput");
const suggestionsBox = document.getElementById("searchSuggestions");
let suggestionIndex = -1;

function applySearch(value) {
  state.query = value.trim();
  state.appliedQuery = state.query;
  searchInput.value = value;
  hideSuggestions();
  render();
}
function hideSuggestions() {
  suggestionsBox.classList.add("hidden");
  suggestionsBox.innerHTML = "";
  searchInput.setAttribute("aria-expanded", "false");
  suggestionIndex = -1;
}
function buildSuggestions(term) {
  const needle = term.toLowerCase();
  const popular = ["Xbox", "PlayStation", "Nintendo", "Fútbol", "Champions League", "Inteligencia artificial", "TikTok", "Instagram", "Elecciones", "México"]
    .filter((word) => word.toLowerCase().includes(needle) && word.toLowerCase() !== needle)
    .slice(0, 4)
    .map((word) => ({ label: word, value: word, hint: "Búsqueda frecuente" }));
  const fromTitles = state.items
    .filter((item) => item.title.toLowerCase().includes(needle))
    .slice(0, 6)
    .map((item) => ({ label: item.title, value: term, hint: item.source }));
  return [...popular, ...fromTitles].slice(0, 8);
}
function showSuggestions() {
  const term = searchInput.value.trim();
  if (term.length < 2) return hideSuggestions();
  const suggestions = buildSuggestions(term);
  if (!suggestions.length) return hideSuggestions();
  suggestionsBox.innerHTML = suggestions.map((sug, i) => `
    <button type="button" role="option" class="suggestion" data-index="${i}" data-value="${escapeHtml(sug.value)}">
      <i class="fa-solid fa-magnifying-glass"></i>
      <span class="suggestion-label">${escapeHtml(sug.label)}</span>
      <span class="suggestion-hint">${escapeHtml(sug.hint)}</span>
    </button>`).join("");
  suggestionsBox.classList.remove("hidden");
  searchInput.setAttribute("aria-expanded", "true");
  suggestionIndex = -1;
  suggestionsBox.querySelectorAll(".suggestion").forEach((btn) => {
    btn.addEventListener("click", () => applySearch(btn.dataset.value));
  });
}
searchInput.addEventListener("input", () => {
  state.query = searchInput.value.trim();
  if (!state.query) state.appliedQuery = "";
  showSuggestions();
  render();
});
searchInput.addEventListener("keydown", (event) => {
  const options = [...suggestionsBox.querySelectorAll(".suggestion")];
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!options.length) return;
    event.preventDefault();
    suggestionIndex = event.key === "ArrowDown"
      ? Math.min(suggestionIndex + 1, options.length - 1)
      : Math.max(suggestionIndex - 1, 0);
    options.forEach((opt, i) => opt.classList.toggle("active", i === suggestionIndex));
  } else if (event.key === "Enter") {
    event.preventDefault();
    const chosen = options[suggestionIndex];
    applySearch(chosen ? chosen.dataset.value : searchInput.value);
  } else if (event.key === "Escape") {
    hideSuggestions();
  }
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".search-wrap")) hideSuggestions();
});

document.getElementById("refreshBtn")?.addEventListener("click", loadNews);
document.getElementById("retryBtn")?.addEventListener("click", loadNews);
document.getElementById("year").textContent = new Date().getFullYear();

loadNews();
setInterval(loadNews, 10 * 60 * 1000); // refresca cada 10 minutos

/* ---------- Cuenta de Google y perfil ---------- */
// Pega aquí el Client ID de Google Cloud (OAuth) para activar el inicio de sesión.
const GOOGLE_CLIENT_ID = "842445496017-dlvf3adtqjch8gm1domqkjgdee4vkhuk.apps.googleusercontent.com";

const profileArea = document.getElementById("profileArea");

function getProfile() {
  try { return JSON.parse(localStorage.getItem("respawn-profile")); } catch { return null; }
}
function getInterests() {
  try { const v = JSON.parse(localStorage.getItem("respawn-interests")); return Array.isArray(v) ? v : []; } catch { return []; }
}
function setInterests(list) { localStorage.setItem("respawn-interests", JSON.stringify(list)); }
function getEmailAlerts() { return localStorage.getItem("respawn-email-alerts") !== "false"; }
function setEmailAlerts(on) { localStorage.setItem("respawn-email-alerts", String(!!on)); }
const INTEREST_CATEGORIES = ["Gaming", "Cine", "Redes", "Mundo", "Política", "Deportes"];

function decodeJwt(token) {
  const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(decodeURIComponent(escape(atob(payload))));
}


/* ---------- Firebase: perfil en la nube (users/{uid}) ---------- */
// Config pública del proyecto respawn-6c32d (no es una contraseña).
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCHF-HAS2xBkTGIgLEXYoxRv4hFr40p5Tw",
  authDomain: "respawn-6c32d.firebaseapp.com",
  projectId: "respawn-6c32d",
  storageBucket: "respawn-6c32d.firebasestorage.app",
  messagingSenderId: "147432865743",
  appId: "1:147432865743:web:4d0a58741f1e1f0adc5cba",
  measurementId: "G-ZT22W7M6DM",
};

/* ---------- Correo protegido (anti-hack) ----------
 * En Firestore NO se guarda el correo en ninguna forma recuperable:
 * solo emailHash (SHA-256, para verificar identidad). El motor de
 * avisos consulta el correo por uid en Firebase Auth al enviar. */
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function emailHashOnly(email) {
  const clean = String(email || "").trim().toLowerCase();
  return clean ? sha256Hex(clean) : "";
}

let firebasePromise = null;
let freshGoogleCredential = null; // solo en memoria, nunca se guarda

function firebaseReady() {
  if (!firebasePromise) {
    firebasePromise = (async () => {
      const [appMod, authMod, fsMod] = await Promise.all([
        import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
        import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
      ]);
      const app = appMod.initializeApp(FIREBASE_CONFIG);
      const auth = authMod.getAuth(app);
      const authReady = new Promise((resolve) => {
        const unsub = authMod.onAuthStateChanged(auth, (u) => { unsub(); resolve(u); },
          () => resolve(null));
        setTimeout(() => resolve(auth.currentUser), 6000);
      });
      return { auth, db: fsMod.getFirestore(app), authMod, fsMod, authReady };
    })().catch(() => null);
  }
  return firebasePromise;
}

/* Autentica en Firebase con la credencial de Google Identity Services
   y guarda/actualiza el perfil en Firestore users/{uid}. Si algo falla
   (sin red, credencial vencida), el sitio sigue con el perfil local. */
async function firebaseUserFor(profile) {
  const fb = await firebaseReady();
  if (!fb) return null;
  await fb.authReady;
  let user = fb.auth.currentUser;
  const email = String(profile?.email || "").toLowerCase();
  if (user && !user.isAnonymous && String(user.email || "").toLowerCase() === email) return { fb, user };
  if (freshGoogleCredential) {
    try {
      const credential = fb.authMod.GoogleAuthProvider.credential(freshGoogleCredential);
      ({ user } = await fb.authMod.signInWithCredential(fb.auth, credential));
      if (String(user.email || "").toLowerCase() === email) return { fb, user };
    } catch { /* credencial de otro proyecto: se ofrece reconectar */ }
  }
  return { fb, user: null };
}

async function writeProfileDoc(profile) {
  const session = await firebaseUserFor(profile);
  if (!session?.user) return false;
  const { fb, user } = session;
  const emailHash = await emailHashOnly(profile.email || user.email || "");
  await fb.fsMod.setDoc(fb.fsMod.doc(fb.db, "users", user.uid), {
    name: profile.name || user.displayName || "",
    email: fb.fsMod.deleteField(), // borra correo en claro de datos viejos
    emailEnc: fb.fsMod.deleteField(), // y cualquier cifrado anterior
    emailHash,
    picture: profile.picture || user.photoURL || "",
    interests: getInterests(),
    emailAlerts: getEmailAlerts(),
    updatedAt: fb.fsMod.serverTimestamp(),
  }, { merge: true });
  return true;
}

async function syncProfileToFirebase(profile) {
  if (!profile) return false;
  try { return await writeProfileDoc(profile); } catch { return false; }
}

/* Guarda intereses + interruptor de correo en Firestore. Si no hay sesión
   Firebase utilizable, devuelve false y la UI ofrece «Conectar Google». */
async function syncInterestsToFirebase() {
  const profile = getProfile();
  if (!profile) return false;
  try { return await writeProfileDoc(profile); } catch { return false; }
}

/* Reconexión directa con Firebase (popup) para poder guardar en la nube. */
async function reconnectFirebase() {
  const profile = getProfile();
  const fb = await firebaseReady();
  if (!fb || !profile) return false;
  const provider = new fb.authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const { user } = await fb.authMod.signInWithPopup(fb.auth, provider);
  if (String(user.email || "").toLowerCase() !== String(profile.email || "").toLowerCase()) {
    await fb.authMod.signOut(fb.auth).catch(() => {});
    throw new Error("otra-cuenta");
  }
  return writeProfileDoc(profile);
}

async function signOutFirebase() {
  freshGoogleCredential = null;
  try {
    const fb = await firebaseReady();
    if (fb) await fb.authMod.signOut(fb.auth);
  } catch { /* sin red: la sesión local ya se cerró */ }
}

function profileMenuHtml(profile) {
  const interests = getInterests();
  const custom = interests.filter((i) => !INTEREST_CATEGORIES.includes(i));
  const chip = (name) => `
    <button type="button" class="interest-chip${interests.includes(name) ? " active" : ""}"
      data-interest="${escapeHtml(name)}" aria-pressed="${interests.includes(name)}">
      ${interests.includes(name) ? '<i class="fa-solid fa-check"></i>' : ""}${escapeHtml(name)}
    </button>`;
  return `
    <div id="profileMenu" class="profile-menu hidden" role="menu" aria-label="Mi perfil">
      <div class="profile-menu-head">
        <img src="${escapeHtml(profile.picture || "")}" alt="" referrerpolicy="no-referrer" />
        <div>
          <strong>${escapeHtml(profile.name || profile.given_name || "Mi cuenta")}</strong>
          <span>${escapeHtml(profile.email || "")}</span>
        </div>
      </div>
      <section class="profile-menu-section" aria-label="Me interesa">
        <h3><i class="fa-solid fa-heart"></i>Me interesa</h3>
        <p>Recibe por correo las noticias de tus temas. Elige categorías o agrega palabras clave.</p>
        <div class="interest-chips">${INTEREST_CATEGORIES.map(chip).join("")}</div>
        ${custom.length ? `<div class="interest-chips custom-chips">${custom.map((name) => `
          <button type="button" class="interest-chip active" data-interest="${escapeHtml(name)}"
            aria-pressed="true" title="Quitar">${escapeHtml(name)} <i class="fa-solid fa-xmark"></i></button>`).join("")}</div>` : ""}
        <form id="interestForm" class="interest-form">
          <input id="interestInput" type="text" maxlength="40" autocomplete="off"
            placeholder="Palabra clave: ej. Xbox, Bad Bunny…" aria-label="Agregar palabra clave" />
          <button type="submit">Agregar</button>
        </form>
        <label class="email-alerts-toggle">
          <span><strong>Avisos por correo</strong><small>Un resumen con lo nuevo de tus temas.</small></span>
          <input id="emailAlertsToggle" type="checkbox" ${getEmailAlerts() ? "checked" : ""} />
          <span class="switch" aria-hidden="true"></span>
        </label>
        <p id="interestStatus" class="interest-status" role="status"></p>
        <button id="reconnectBtn" class="reconnect-btn hidden" type="button">
          <i class="fa-brands fa-google"></i> Conectar Google para guardar
        </button>
      </section>
      <button id="signOutBtn" class="profile-signout" type="button">
        <i class="fa-solid fa-right-from-bracket"></i> Cerrar sesión
      </button>
    </div>`;
}

function bindInterests(menu) {
  const status = menu.querySelector("#interestStatus");
  const reconnectBtn = menu.querySelector("#reconnectBtn");
  const refresh = () => renderProfile(true);
  const save = async () => {
    status.textContent = "Guardando…";
    const ok = await syncInterestsToFirebase();
    if (ok) {
      status.textContent = "✅ Guardado. Te llegarán por correo las noticias de tus temas.";
      reconnectBtn.classList.add("hidden");
    } else {
      status.textContent = "Guardado en este navegador. Conecta Google para activar los correos.";
      reconnectBtn.classList.remove("hidden");
    }
  };
  menu.querySelectorAll("[data-interest]").forEach((btn) => btn.addEventListener("click", () => {
    const name = btn.dataset.interest;
    const list = getInterests();
    setInterests(list.includes(name) ? list.filter((i) => i !== name) : [...list, name]);
    refresh();
    const newMenu = document.getElementById("profileMenu");
    newMenu?.querySelector("#interestStatus")?.replaceChildren();
    saveInto(newMenu);
  }));
  function saveInto(m) {
    if (!m) return;
    const st = m.querySelector("#interestStatus");
    const rb = m.querySelector("#reconnectBtn");
    st.textContent = "Guardando…";
    syncInterestsToFirebase().then((ok) => {
      st.textContent = ok
        ? "✅ Guardado. Te llegarán por correo las noticias de tus temas."
        : "Guardado en este navegador. Conecta Google para activar los correos.";
      rb.classList.toggle("hidden", ok);
    });
  }
  menu.querySelector("#interestForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = menu.querySelector("#interestInput");
    const value = input.value.trim().replace(/\s+/g, " ");
    if (!value) return;
    const list = getInterests();
    if (!list.some((i) => i.toLowerCase() === value.toLowerCase())) setInterests([...list, value]);
    refresh();
    saveInto(document.getElementById("profileMenu"));
  });
  menu.querySelector("#emailAlertsToggle")?.addEventListener("change", (event) => {
    setEmailAlerts(event.target.checked);
    save();
  });
  reconnectBtn?.addEventListener("click", async () => {
    reconnectBtn.disabled = true;
    status.textContent = "Conectando con Google…";
    try {
      const ok = await reconnectFirebase();
      status.textContent = ok
        ? "✅ Conectado y guardado. Te llegarán por correo las noticias de tus temas."
        : "No se pudo guardar. Inténtalo de nuevo.";
      if (ok) reconnectBtn.classList.add("hidden");
    } catch (err) {
      status.textContent = err?.message === "otra-cuenta"
        ? "Esa es otra cuenta de Google. Elige la misma de tu perfil."
        : "No se completó la conexión. Inténtalo de nuevo.";
    } finally { reconnectBtn.disabled = false; }
  });
}

function renderProfile(openMenu = false) {
  const profile = getProfile();
  if (profile) {
    profileArea.innerHTML = `
      <button id="profileBtn" class="profile-chip" type="button" aria-haspopup="true" aria-expanded="${openMenu}" title="Mi perfil">
        <img src="${escapeHtml(profile.picture || "")}" alt="" referrerpolicy="no-referrer" />
        <span>${escapeHtml(profile.given_name || profile.name || "Mi cuenta")}</span>
        <i class="fa-solid fa-chevron-down profile-chevron"></i>
      </button>
      ${profileMenuHtml(profile)}`;
    const menu = document.getElementById("profileMenu");
    if (openMenu) menu.classList.remove("hidden");
    document.getElementById("profileBtn").addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = menu.classList.contains("hidden");
      menu.classList.toggle("hidden", !willOpen);
      event.currentTarget.setAttribute("aria-expanded", String(willOpen));
    });
    menu.addEventListener("click", (event) => event.stopPropagation());
    bindInterests(menu);
    document.getElementById("signOutBtn").addEventListener("click", () => {
      localStorage.removeItem("respawn-profile");
      signOutFirebase();
      renderProfile();
    });
  } else if (GOOGLE_CLIENT_ID) {
    profileArea.innerHTML = `
      <button id="interestsGuestBtn" class="interests-guest-btn" type="button"
        title="Me interesa: inicia sesión con Google para guardar tus temas y recibirlos por correo">
        <i class="fa-solid fa-heart"></i><span>Me interesa</span>
      </button>
      <div id="googleSignIn"></div>
      <div id="interestsGuestHint" class="interests-guest-hint hidden" role="status">
        Inicia sesión con Google para guardar tus temas y recibir por correo las noticias que te interesan.
      </div>`;
    document.getElementById("interestsGuestBtn").addEventListener("click", (event) => {
      event.stopPropagation();
      document.getElementById("interestsGuestHint").classList.toggle("hidden");
    });
    const init = () => {
      if (!window.google?.accounts?.id) return setTimeout(init, 300);
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => {
          const data = decodeJwt(response.credential);
          const profile = {
            name: data.name, given_name: data.given_name,
            email: data.email, picture: data.picture,
          };
          localStorage.setItem("respawn-profile", JSON.stringify(profile));
          freshGoogleCredential = response.credential;
          renderProfile(true);
          syncProfileToFirebase(profile);
        },
      });
      const isMobile = window.matchMedia("(max-width: 720px)").matches;
      google.accounts.id.renderButton(document.getElementById("googleSignIn"), {
        type: isMobile ? "icon" : "standard",
        theme: "outline",
        size: "large", text: "signin_with", shape: "pill", locale: "es",
      });
    };
    init();
  } else {
    profileArea.innerHTML = "";
  }
}

document.addEventListener("click", () => {
  const menu = document.getElementById("profileMenu");
  const btn = document.getElementById("profileBtn");
  if (menu && !menu.classList.contains("hidden")) {
    menu.classList.add("hidden");
    btn?.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  document.getElementById("profileMenu")?.classList.add("hidden");
  document.getElementById("profileBtn")?.setAttribute("aria-expanded", "false");
});

renderProfile();
if (getProfile()) syncProfileToFirebase(getProfile());
