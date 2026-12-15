/* RESPAWN — Noticias gaming de último momento
   Fuentes RSS en español; cada noticia enlaza a su reportaje oficial. */

const SOURCES = [
  { name: "Eurogamer", feed: "https://www.eurogamer.es/feed" },
  { name: "Vandal", feed: "https://vandal.elespanol.com/rss" },
  { name: "Nintenderos", feed: "https://www.nintenderos.com/feed/" },
  { name: "Hobby Consolas", feed: "https://www.hobbyconsolas.com/rss" },
];

const state = { items: [], source: "Todas", query: "" };

const grid = document.getElementById("newsGrid");
const featured = document.getElementById("featuredSection");
const emptyState = document.getElementById("emptyState");
const errorState = document.getElementById("errorState");
const countLabel = document.getElementById("countLabel");
const updatedAt = document.getElementById("updatedAt");

/* ---------- Tema de color (como en el portafolio SoyMr) ---------- */
const themes = ["theme-purple", "theme-blue", "theme-emerald", "theme-crimson"];
let themeIndex = Math.max(0, themes.indexOf(localStorage.getItem("respawn-theme")));
document.body.classList.remove(...themes);
document.body.classList.add(themes[themeIndex]);

function cycleTheme() {
  document.body.classList.remove(themes[themeIndex]);
  themeIndex = (themeIndex + 1) % themes.length;
  document.body.classList.add(themes[themeIndex]);
  localStorage.setItem("respawn-theme", themes[themeIndex]);
}
document.getElementById("bgToggle")?.addEventListener("click", cycleTheme);
document.getElementById("bgToggleMobile")?.addEventListener("click", cycleTheme);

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
  <article class="glass-panel news-card">
    ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" loading="lazy" onerror="this.remove()" />` : ""}
    <div class="p-6 flex flex-col flex-1 font-inter">
      <div class="flex items-center justify-between mb-3">
        <span class="source-badge">${escapeHtml(item.source)}</span>
        <time datetime="${item.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(item.date)}</time>
      </div>
      <h3 class="text-lg font-bold leading-snug text-white">${escapeHtml(item.title)}</h3>
      ${item.summary ? `<p class="mt-3 text-sm text-gray-400 leading-relaxed font-light flex-1">${escapeHtml(item.summary)}…</p>` : '<div class="flex-1"></div>'}
      <a class="read-link mt-5" href="${escapeHtml(item.link)}" target="_blank" rel="noopener">
        Leer reportaje oficial <i class="fa-solid fa-arrow-up-right-from-square text-xs"></i>
      </a>
    </div>
  </article>`;
}

function render() {
  const query = state.query.toLowerCase();
  const filtered = state.items.filter((item) =>
    (state.source === "Todas" || item.source === state.source) &&
    (!query || `${item.title} ${item.summary}`.toLowerCase().includes(query))
  );

  const [first, ...rest] = filtered;
  featured.innerHTML = first ? `
    <article class="glass-panel news-card md:grid md:grid-cols-2">
      ${first.image ? `<img src="${escapeHtml(first.image)}" alt="" class="h-full" onerror="this.remove()" />` : ""}
      <div class="p-8 md:p-12 flex flex-col justify-center font-inter">
        <div class="flex items-center gap-3 mb-4">
          <span class="source-badge">${escapeHtml(first.source)}</span>
          <span class="text-xs font-bold uppercase tracking-widest text-white bg-red-600 rounded px-2 py-0.5">Último momento</span>
          <time datetime="${first.date.toISOString()}" class="text-xs text-gray-500">${timeAgo(first.date)}</time>
        </div>
        <h2 class="text-2xl md:text-4xl font-bold leading-tight text-white">${escapeHtml(first.title)}</h2>
        ${first.summary ? `<p class="mt-4 text-gray-400 leading-relaxed font-light">${escapeHtml(first.summary)}…</p>` : ""}
        <a class="read-link mt-7 text-base" href="${escapeHtml(first.link)}" target="_blank" rel="noopener">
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
["Todas", ...SOURCES.map((s) => s.name)].forEach((name) => {
  const btn = document.createElement("button");
  btn.className = "filter-chip" + (name === "Todas" ? " active" : "");
  btn.textContent = name;
  btn.addEventListener("click", () => {
    state.source = name;
    filtersBox.querySelectorAll(".filter-chip").forEach((chip) => chip.classList.toggle("active", chip === btn));
    render();
  });
  filtersBox.appendChild(btn);
});

document.getElementById("searchInput").addEventListener("input", (event) => {
  state.query = event.target.value.trim();
  render();
});

document.getElementById("refreshBtn")?.addEventListener("click", loadNews);
document.getElementById("retryBtn")?.addEventListener("click", loadNews);
document.getElementById("year").textContent = new Date().getFullYear();

loadNews();
setInterval(loadNews, 10 * 60 * 1000); // refresca cada 10 minutos
