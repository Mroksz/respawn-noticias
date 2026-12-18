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
const escapeHtml = (text = "") =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function stripHtml(html = "") {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
}

function firstImage(html = "") {
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return match ? match[1] : "";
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
    image: item.thumbnail || item.enclosure?.link || firstImage(item.description || item.content || ""),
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
    .map((item) => `<a href="${escapeHtml(item.link)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a>`)
    .join('<span class="ticker-sep">///</span>');
  document.getElementById("tickerTrack").innerHTML = headlines + '<span class="ticker-sep">///</span>' + headlines;
}

function cardHtml(item) {
  return `
  <article class="news-card">
    ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
    <div class="news-body">
      <div class="kicker">
        <span class="source-badge">${escapeHtml(item.source)}</span>
        <time datetime="${item.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(item.date)}</time>
      </div>
      <h3>${escapeHtml(item.title)}</h3>
      ${item.summary ? `<p>${escapeHtml(item.summary)}…</p>` : '<div class="flex-1"></div>'}
      <a class="read-link mt-5" href="${escapeHtml(item.link)}" target="_blank" rel="noopener">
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
      ${first.image ? `<img src="${escapeHtml(first.image)}" alt="" onerror="this.remove()" />` : ""}
      <div class="featured-body">
        <div class="kicker">
          <span class="source-badge">${escapeHtml(first.source)}</span>
          <span class="breaking-badge">Último momento</span>
          <time datetime="${first.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(first.date)}</time>
        </div>
        <h2>${escapeHtml(first.title)}</h2>
        ${first.summary ? `<p>${escapeHtml(first.summary)}…</p>` : ""}
        <a class="read-link" href="${escapeHtml(first.link)}" target="_blank" rel="noopener">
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
  try { return JSON.parse(localStorage.getItem("respawn-interests")) || []; } catch { return []; }
}

function decodeJwt(token) {
  const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(decodeURIComponent(escape(atob(payload))));
}

function profileMenuHtml(profile) {
  const interests = getInterests();
  const topics = CATEGORIES.filter((c) => c !== "Portada");
  return `
    <div id="profileMenu" class="profile-menu hidden" role="menu" aria-label="Mi perfil e intereses">
      <div class="profile-menu-head">
        <img src="${escapeHtml(profile.picture || "")}" alt="" referrerpolicy="no-referrer" />
        <div>
          <strong>${escapeHtml(profile.name || profile.given_name || "Mi cuenta")}</strong>
          <span>${escapeHtml(profile.email || "")}</span>
        </div>
      </div>
      <div class="profile-menu-section">
        <h3><i class="fa-solid fa-bell"></i> Me interesa</h3>
        <p>Toca tus temas para guardarlos en tu perfil.</p>
        <div class="interest-chips">
          ${topics.map((topic) => `
            <button type="button" class="interest-chip ${interests.includes(topic) ? "active" : ""}" data-topic="${escapeHtml(topic)}" aria-pressed="${interests.includes(topic)}">
              <i class="fa-solid ${interests.includes(topic) ? "fa-bell" : "fa-bell-slash"}"></i>
              ${escapeHtml(topic)} · ${interests.includes(topic) ? "Te interesa" : "Me interesa"}
            </button>`).join("")}
        </div>
      </div>
      <button id="signOutBtn" class="profile-signout" type="button">
        <i class="fa-solid fa-right-from-bracket"></i> Cerrar sesión
      </button>
    </div>`;
}

function renderProfile(openMenu = false) {
  const profile = getProfile();
  if (profile) {
    profileArea.innerHTML = `
      <button id="profileBtn" class="profile-chip" type="button" aria-haspopup="true" aria-expanded="${openMenu}" title="Mi perfil y mis intereses">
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
    menu.querySelectorAll(".interest-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const current = getInterests();
        const topic = btn.dataset.topic;
        const next = current.includes(topic)
          ? current.filter((t) => t !== topic)
          : [...current, topic];
        localStorage.setItem("respawn-interests", JSON.stringify(next));
        renderProfile(true);
      });
    });
    document.getElementById("signOutBtn").addEventListener("click", () => {
      localStorage.removeItem("respawn-profile");
      renderProfile();
    });
  } else if (GOOGLE_CLIENT_ID) {
    profileArea.innerHTML = '<div id="googleSignIn"></div>';
    const init = () => {
      if (!window.google?.accounts?.id) return setTimeout(init, 300);
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (response) => {
          const data = decodeJwt(response.credential);
          localStorage.setItem("respawn-profile", JSON.stringify({
            name: data.name, given_name: data.given_name,
            email: data.email, picture: data.picture,
          }));
          renderProfile(true);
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
