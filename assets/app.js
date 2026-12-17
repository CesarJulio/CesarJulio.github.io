(async function () {
  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const slug = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const norm = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // Quita la coletilla "| cesarito" y similares de los títulos de YouTube.
  const limpio = (t) => t.replace(/\s*\|\s*#?cesarito\s*$/i, "").trim();
  // Para la portada: sin emojis, y "14 de diciembre – Amigo secreto" se parte en antetítulo + título.
  const sinEmoji = (t) => t.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
  const partes = (t) => { const m = sinEmoji(limpio(t)).split(/\s[–-]\s/); return m.length > 1 ? [m[0], m.slice(1).join(" – ")] : ["", m[0]]; };
  const poster = (id) => `https://i.ytimg.com/vi/${id}/oar2.jpg`;
  const respaldo = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const TXT = {
    es: { ver: "Ver ahora", mas: "Más en YouTube", nuevo: "Nuevo", lo: "Lo más reciente", buscar: "Buscar…",
          cambiar: "Cambiar canal", videos: "videos", res: "Resultados para", nada: "No encontré videos con esa búsqueda.",
          abrir: "Abrir en YouTube", sub: "Suscribirse al canal", fecha: (f) => new Date(f + "T12:00").toLocaleDateString("es", { day: "numeric", month: "long" }) },
    en: { ver: "Watch now", mas: "More on YouTube", nuevo: "New", lo: "Latest episode", buscar: "Search…",
          cambiar: "Switch channel", videos: "videos", res: "Results for", nada: "No videos match your search.",
          abrir: "Open on YouTube", sub: "Subscribe to the channel", fecha: (f) => new Date(f + "T12:00").toLocaleDateString("en", { month: "long", day: "numeric" }) },
  };

  const [config, datos] = await Promise.all([
    fetch("data/config.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/videos.json", { cache: "no-cache" }).then((r) => r.json()),
  ]);

  // ---------- Google Analytics con aviso de cookies ----------
  // Modo de consentimiento: no se guardan cookies hasta que el visitante acepta.
  const AVISO = {
    es: { txt: "Contamos las visitas de forma anónima, sin cookies. ¿Nos permites usar cookies de Google Analytics para medir mejor?", si: "Aceptar", no: "No, gracias" },
    en: { txt: "We count visits anonymously, without cookies. May we use Google Analytics cookies to measure better?", si: "Accept", no: "No, thanks" },
  };
  const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { dataLayer.push(arguments); };
  const medir = (nombre, datos) => config.analytics && gtag("event", nombre, datos);
  if (config.analytics) {
    const ok = leer("cookies") === "si";
    // Sin permiso se mide igual, pero sin guardar cookies ni nada en el navegador:
    // cada visita usa un identificador al azar que se pierde al cerrar la página.
    gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
    gtag("js", new Date());
    gtag("config", config.analytics, ok ? {} : {
      client_storage: "none",
      client_id: Math.floor(Math.random() * 1e10) + "." + Math.floor(Date.now() / 1000),
      allow_google_signals: false,
    });
    const s = document.createElement("script");
    s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + config.analytics;
    document.head.appendChild(s);
  }
  function aviso(lang) {
    if (!config.analytics || leer("cookies")) return;
    const t = AVISO[lang] || AVISO.es;
    let a = $("#aviso");
    if (!a) {
      a = document.createElement("div"); a.id = "aviso"; a.className = "aviso"; a.setAttribute("role", "region");
      document.body.appendChild(a);
      a.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        // La visita actual ya se contó de forma anónima; las cookies se usan desde la próxima.
        guardar("cookies", b.dataset.r === "si" ? "si" : "no");
        a.remove();
      });
    }
    a.setAttribute("aria-label", "Cookies");
    a.innerHTML = `<p>🍪 ${t.txt}</p><div><button data-r="no">${t.no}</button><button data-r="si" class="aviso__si">${t.si}</button></div>`;
  }
  aviso((navigator.language || "es").startsWith("es") ? "es" : "en");

  // ---------- Pantalla de perfiles ----------
  $("#lista-perfiles").innerHTML = config.perfiles.map((p) => `
    <a class="perfil" href="#${p.id}" style="--c:${p.acento}">
      <span class="perfil__img">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" onerror="this.replaceWith('${esc(p.nombre[0])}')">` : esc(p.nombre[0])}</span>
      <span class="perfil__nombre">${esc(p.nombre)}</span>
      <span class="perfil__idioma">${esc(p.idioma)}</span>
    </a>`).join("");

  // ---------- Tarjetas ----------
  const hoy = Date.now();
  const tarjeta = (v, t) => `
    <button class="tarjeta" data-id="${v.id}" data-titulo="${esc(limpio(v.titulo))}" title="${esc(limpio(v.titulo))}">
      <img src="${poster(v.id)}" onerror="this.onerror=null;this.src='${respaldo(v.id)}'" alt="" loading="lazy">
      ${hoy - new Date(v.fecha) < 7 * 864e5 ? `<span class="tarjeta__nuevo">${t.nuevo}</span>` : ""}
      <span class="tarjeta__play" aria-hidden="true">▶</span>
      <span class="tarjeta__titulo">${esc(limpio(v.titulo))}</span>
    </button>`;

  let perfil = null;
  function mostrar(p) {
    perfil = p;
    aviso(p.lang);
    const t = TXT[p.lang] || TXT.es;
    const filas = (datos.perfiles[p.id] || []).filter((f) => f.videos.length);
    document.documentElement.lang = p.lang;
    document.body.style.setProperty("--acento", p.acento);
    document.body.style.setProperty("--fondo", p.fondo);
    document.querySelector('meta[name="theme-color"]').content = p.fondo;

    $("#logo").textContent = p.nombre;
    $("#nav").innerHTML = filas.map((f) => `<a href="#${p.id}/${slug(f.titulo)}">${esc(f.titulo)}</a>`).join("");
    $("#buscar").placeholder = t.buscar; $("#buscar").value = "";
    $("#cambiar-img").src = p.avatar || ""; $("#cambiar-txt").textContent = t.cambiar;

    // Portada: el video más reciente del canal.
    const ultimo = filas.flatMap((f) => f.videos).sort((a, b) => (b.hora || b.fecha).localeCompare(a.hora || a.fecha))[0];
    if (ultimo) {
      const [ante, titulo] = partes(ultimo.titulo);
      $("#portada").innerHTML = `
        <div class="portada__fondo" style="background-image:url('${poster(ultimo.id)}'),url('${respaldo(ultimo.id)}')"></div>
        <div class="portada__in">
          <div>
            <span class="etiqueta">${t.lo} · ${t.fecha(ultimo.fecha)}</span>
            <h1 class="portada__titulo">${ante ? `<small>${esc(ante)}</small>` : ""}${esc(titulo)}</h1>
            ${ultimo.desc ? `<p class="portada__desc">${esc(ultimo.desc)}</p>` : ""}
            <div class="botones">
              <button class="btn btn--ver" data-id="${ultimo.id}" data-titulo="${esc(limpio(ultimo.titulo))}">▶ ${t.ver}</button>
              <a class="btn btn--mas" href="${esc(p.canalUrl)}" target="_blank" rel="noopener">${t.mas}</a>
            </div>
          </div>
          <button class="portada__poster" data-id="${ultimo.id}" data-titulo="${esc(limpio(ultimo.titulo))}" aria-label="${t.ver}">
            <img src="${poster(ultimo.id)}" onerror="this.onerror=null;this.src='${respaldo(ultimo.id)}'" alt="">
          </button>
        </div>`;
    }

    $("#filas").innerHTML = filas.map((f) => `
      <section class="fila" id="${p.id}/${slug(f.titulo)}">
        <h2 class="fila__titulo">${esc(f.titulo)} <small>${f.videos.length} ${t.videos}</small></h2>
        <div class="fila__marco">
          <button class="flecha flecha--izq" aria-label="←">‹</button>
          <div class="carril">${f.videos.map((v) => tarjeta(v, t)).join("")}</div>
          <button class="flecha flecha--der" aria-label="→">›</button>
        </div>
      </section>`).join("");

    const otros = config.perfiles.map((x) => `<a href="${esc(x.canalUrl)}" target="_blank" rel="noopener">${esc(x.nombre)} · YouTube</a>`).join("");
    $("#pie").innerHTML = `${otros}<span>© ${new Date().getFullYear()} ${esc(config.nombre)}</span>`;

    $("#resultados").hidden = true; $("#filas").hidden = false; $("#portada").hidden = false;
    $("#perfiles").hidden = true; $("#app").hidden = false;
  }

  // ---------- Navegación por enlace (#es, #en, #es/descuidos) ----------
  function ruta() {
    const [id] = location.hash.slice(1).split("/");
    const p = config.perfiles.find((x) => x.id === id);
    if (!p) { $("#app").hidden = true; $("#perfiles").hidden = false; document.body.style.removeProperty("--fondo"); scrollTo(0, 0); return; }
    if (perfil !== p) {
      mostrar(p); scrollTo(0, 0);
      medir("elegir_perfil", { perfil: p.nombre });
      if (config.analytics) gtag("event", "page_view", { page_title: p.nombre, page_location: location.href });
    }
    const fila = location.hash.includes("/") && document.getElementById(location.hash.slice(1));
    if (fila) fila.scrollIntoView({ behavior: "smooth" });
  }
  addEventListener("hashchange", ruta);
  $("#cambiar").onclick = () => { location.hash = ""; };
  $("#logo").onclick = (e) => { e.preventDefault(); scrollTo({ top: 0, behavior: "smooth" }); };
  ruta();

  // Barra sólida al bajar
  addEventListener("scroll", () => $("#barra").classList.toggle("solida", scrollY > 40), { passive: true });

  // Flechas de las filas
  document.addEventListener("click", (e) => {
    const f = e.target.closest(".flecha");
    if (!f) return;
    const c = f.parentElement.querySelector(".carril");
    c.scrollBy({ left: (f.classList.contains("flecha--der") ? 1 : -1) * c.clientWidth * 0.85, behavior: "smooth" });
  });

  // ---------- Reproductor ----------
  const visor = $("#visor"), marco = $("#marco");
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-id]");
    if (!b) return;
    const t = TXT[perfil?.lang] || TXT.es;
    marco.src = `https://www.youtube-nocookie.com/embed/${b.dataset.id}?autoplay=1&rel=0&playsinline=1`;
    $("#visor-titulo").textContent = b.dataset.titulo;
    $("#visor-yt").textContent = t.abrir + " ↗";
    $("#visor-yt").href = `https://www.youtube.com/shorts/${b.dataset.id}`;
    visor.showModal();
    medir("reproducir_video", { video_id: b.dataset.id, video_title: b.dataset.titulo, video_provider: "youtube",
      video_url: `https://www.youtube.com/shorts/${b.dataset.id}`, perfil: perfil?.nombre,
      fila: b.closest(".fila")?.querySelector(".fila__titulo")?.firstChild?.textContent.trim() || (b.closest(".portada") ? "Portada" : "Búsqueda") });
  });
  $("#cerrar").onclick = () => visor.close();
  visor.addEventListener("click", (e) => { if (e.target === visor) visor.close(); });
  visor.addEventListener("close", () => { marco.src = "about:blank"; });

  // ---------- Búsqueda ----------
  $("#buscar").addEventListener("input", (e) => {
    const q = norm(e.target.value.trim());
    const t = TXT[perfil.lang] || TXT.es;
    const hay = !!q;
    $("#filas").hidden = hay; $("#portada").hidden = hay; $("#resultados").hidden = !hay;
    if (!hay) return;
    const vistos = new Set();
    const lista = (datos.perfiles[perfil.id] || []).flatMap((f) => f.videos)
      .filter((v) => !vistos.has(v.id) && vistos.add(v.id) && norm(v.titulo + " " + (v.desc || "")).includes(q));
    $("#resultados").innerHTML = `<h2>${t.res} “${esc(e.target.value.trim())}”</h2>` +
      (lista.length ? `<div class="rejilla">${lista.map((v) => tarjeta(v, t)).join("")}</div>` : `<p>${t.nada}</p>`);
  });
})();
