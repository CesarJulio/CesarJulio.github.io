// Envía a Telegram un resumen de visitas del sitio según Google Analytics 4.
// Lo ejecuta .github/workflows/resumen-telegram.yml cada 3 horas.
//
// Secretos que necesita (Settings → Secrets and variables → Actions):
//   GA4_PROPERTY_ID   número de la propiedad de GA4 (ej. 512345678)
//   GA4_CREDENCIALES  el archivo .json completo de la cuenta de servicio
//   TELEGRAM_TOKEN    el token que entrega @BotFather
//   TELEGRAM_CHAT_ID  tu chat_id (lo da @userinfobot)
//
// Prueba sin claves:  node scripts/resumen-telegram.mjs --prueba
// (imprime un mensaje de ejemplo en vez de consultar Google y Telegram)

import { createSign } from "node:crypto";
import { armarTarjeta, renderizar } from "./tarjeta.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const ZONA = "America/Bogota";
const SITIO = "cesarjulio.github.io";
const PRUEBA = process.argv.includes("--prueba");

// La propiedad de GA4 también mide otro sitio (el blog), así que filtramos:
// - informes normales: por dominio (hostName)
// - tiempo real (no tiene dominio): por los títulos de página que envía este sitio
const config = JSON.parse(readFileSync(new URL("../config.json", import.meta.url), "utf8"));
const TITULOS = [config.nombre, ...config.perfiles.map((p) => p.nombre)];
const SOLO_SITIO = { filter: { fieldName: "hostName", stringFilter: { value: SITIO } } };
const SOLO_SITIO_VIVO = { filter: { fieldName: "unifiedScreenName", inListFilter: { values: TITULOS } } };
const y = (...f) => ({ andGroup: { expressions: [SOLO_SITIO, ...f] } });
const evento = (nombre) => ({ filter: { fieldName: "eventName", stringFilter: { value: nombre } } });

// ---------- Google: token de acceso con la cuenta de servicio ----------
const b64url = (x) => Buffer.from(x).toString("base64url");

async function tokenGoogle(cred) {
  const ahora = Math.floor(Date.now() / 1000);
  const cabecera = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const cuerpo = b64url(JSON.stringify({
    iss: cred.client_email,
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: ahora,
    exp: ahora + 3600,
  }));
  const firma = createSign("RSA-SHA256").update(`${cabecera}.${cuerpo}`).sign(cred.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecera}.${cuerpo}.${firma}`,
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error("Google no aceptó la cuenta de servicio: " + JSON.stringify(j));
  return j.access_token;
}

function clienteGA(propiedad, token) {
  return async (metodo, consulta) => {
    const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propiedad}:${metodo}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(consulta),
    });
    const j = await r.json();
    if (!r.ok) {
      const e = new Error(j.error?.message || r.statusText);
      e.status = r.status;
      throw e;
    }
    return (j.rows || []).map((f) => ({
      d: (f.dimensionValues || []).map((v) => v.value),
      m: (f.metricValues || []).map((v) => Number(v.value)),
    }));
  };
}

// ---------- Consultas ----------
const total = (filas, i = 0) => filas.reduce((s, f) => s + f.m[i], 0);
const top = (filas, n = 5) =>
  filas
    .filter((f) => f.d[0] && f.d[0] !== "(not set)")
    .sort((a, b) => b.m[0] - a.m[0])
    .slice(0, n)
    .map((f) => [f.d[0], f.m[0]]);

async function obtenerDatos(ga, incluirAyer) {
  const dia = (fecha) => [{ startDate: fecha, endDate: fecha }];
  const resumenDia = async (fecha) => {
    const [r] = await ga("runReport", {
      dateRanges: dia(fecha),
      metrics: [{ name: "sessions" }, { name: "activeUsers" }, { name: "screenPageViews" }],
      dimensionFilter: SOLO_SITIO,
    });
    return { visitas: r?.m[0] || 0, personas: r?.m[1] || 0, paginas: r?.m[2] || 0 };
  };
  const porDimension = async (dim, fecha = "today") =>
    top(await ga("runReport", {
      dateRanges: dia(fecha),
      dimensions: [{ name: dim }],
      metrics: [{ name: "activeUsers" }],
      dimensionFilter: SOLO_SITIO,
      limit: 20,
    }));
  // ¿De dónde llegan? Se agrupan las fuentes con nombres fáciles (WhatsApp, Facebook…).
  const fuentes = async (fecha = "today") => {
    const filas = await ga("runReport", {
      dateRanges: dia(fecha),
      dimensions: [{ name: "sessionSource" }, { name: "sessionMedium" }],
      metrics: [{ name: "sessions" }],
      dimensionFilter: SOLO_SITIO,
      limit: 50,
    });
    const suma = new Map();
    for (const f of filas) {
      const n = nombreFuente(f.d[0], f.d[1]);
      suma.set(n, (suma.get(n) || 0) + f.m[0]);
    }
    return [...suma].sort((a, b) => b[1] - a[1]).slice(0, 5);
  };
  // Eventos con parámetro propio: necesitan la "dimensión personalizada" creada en GA4.
  const porParametro = async (param) => {
    try {
      return top(await ga("runReport", {
        dateRanges: dia("today"),
        dimensions: [{ name: `customEvent:${param}` }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: y(evento(param === "perfil" ? "elegir_perfil" : "reproducir_video")),
        limit: 20,
      }), 3);
    } catch (e) {
      if (e.status === 400) return null; // dimensión aún no registrada
      throw e;
    }
  };

  const enVivo = (dim) => ga("runRealtimeReport", {
    dimensions: [{ name: dim }],
    metrics: [{ name: "activeUsers" }],
    dimensionFilter: SOLO_SITIO_VIVO,
  });
  const vivo = await enVivo("country");
  const vivoCiudades = await enVivo("city");

  return {
    ahora: { personas: total(vivo), paises: top(vivo, 3), ciudades: top(vivoCiudades, 3) },
    hoy: await resumenDia("today"),
    paises: await porDimension("country"),
    ciudades: await porDimension("city"),
    fuentes: await fuentes(),
    videos: await porParametro("video_title"),
    perfiles: await porParametro("perfil"),
    reproducciones: total(await ga("runReport", {
      dateRanges: dia("today"),
      metrics: [{ name: "eventCount" }],
      dimensionFilter: y(evento("reproducir_video")),
    })),
    ayer: incluirAyer ? { ...(await resumenDia("yesterday")), paises: await porDimension("country", "yesterday"), fuentes: await fuentes("yesterday") } : null,
  };
}

// ---------- Fuentes de tráfico ----------
const FUENTES = [
  [/whatsapp|wa\.me|l\.wl\.co/, "WhatsApp"],
  [/facebook|^fb$|^m\.me$|messenger/, "Facebook"],
  [/instagram|^ig$/, "Instagram"],
  [/tiktok/, "TikTok"],
  [/youtube|youtu\.be/, "YouTube"],
  [/^t\.co$|twitter|^x\.com$|^x$/, "X"],
  [/telegram|^t\.me$/, "Telegram"],
  [/google/, "Google"],
  [/bing|yahoo|duckduckgo|ecosia/, "Otros buscadores"],
];
function nombreFuente(fuente, medio) {
  const f = (fuente || "").toLowerCase();
  if (f === "(direct)" || f === "(not set)" || !f) return "Directo";
  for (const [re, n] of FUENTES) if (re.test(f)) return n;
  return f.replace(/^www\./, "");
}

// ---------- YouTube ----------
// Usa la clave YT_API_KEY (la misma del sitio). El último valor se guarda en
// .estado/youtube.json, que el workflow conserva entre ejecuciones (actions/cache),
// para poder decir cuánto subió desde el mensaje anterior y en 24 horas.
const ESTADO = new URL("../.estado/youtube.json", import.meta.url);
const leerEstado = () => { try { return JSON.parse(readFileSync(ESTADO, "utf8")); } catch { return {}; } };
const guardarEstado = (e) => { mkdirSync(new URL(".", ESTADO), { recursive: true }); writeFileSync(ESTADO, JSON.stringify(e, null, 2)); };

async function yt(ruta, params) {
  const q = new URLSearchParams({ ...params, key: process.env.YT_API_KEY.trim() });
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${ruta}?${q}`);
  const j = await r.json();
  if (!r.ok) throw new Error("YouTube: " + (j.error?.message || r.statusText));
  return j.items || [];
}

async function ytCompleto(ruta, params) {
  const q = new URLSearchParams({ ...params, key: process.env.YT_API_KEY.trim() });
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${ruta}?${q}`);
  const j = await r.json();
  if (!r.ok) throw new Error("YouTube: " + (j.error?.message || r.statusText));
  return j;
}
// "PT1M5S" → 65
const segundos = (d) => {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || "") || [];
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
};

// ---------- Vistas en las primeras 24 y 48 horas ----------
// En cada ejecución (cada 3 h) se guarda la última cifra de vistas de los videos
// de menos de 3 días. Cuando un video cumple 24 o 48 h, se calcula cuántas vistas
// tenía justo en ese momento (interpolando entre las dos mediciones más cercanas)
// y se guarda en estado.historial para saber qué día y hora funcionan mejor.
const HITOS = [24, 48];
const MAX_HUECO = 12 * 3600e3; // si no hubo medición en 12 h, el dato no sería fiable

function franjaDe(iso) {
  const h = Number(new Date(iso).toLocaleString("en-US", { timeZone: ZONA, hour: "numeric", hour12: false })) % 24;
  return h >= 6 && h < 11 ? "6–11 a. m." : h >= 11 && h < 14 ? "11 a. m.–2 p. m." : h >= 14 && h < 17 ? "2–5 p. m." : h >= 17 && h < 21 ? "5–9 p. m." : "9 p. m.–6 a. m.";
}

async function seguirVideos(canalId, nombre, estado, t) {
  estado.seguimiento ||= {}; estado.historial ||= [];
  const r = await ytCompleto("playlistItems", { part: "contentDetails", playlistId: "UU" + canalId.slice(2), maxResults: 10 });
  const ids = (r.items || []).filter((it) => t - Date.parse(it.contentDetails.videoPublishedAt) < 72 * 3600e3)
    .map((it) => it.contentDetails.videoId);
  const nuevos = [];
  if (ids.length) {
    for (const v of await yt("videos", { part: "snippet,statistics", id: ids.join(",") })) {
      const pub = Date.parse(v.snippet.publishedAt);
      const vistas = Number(v.statistics.viewCount || 0);
      // Si es la primera vez que lo vemos, el punto de partida es la subida con 0 vistas.
      const e = (estado.seguimiento[v.id] ||= { canal: nombre, titulo: v.snippet.title, publicado: v.snippet.publishedAt, ult: { t: pub, v: 0 } });
      e.titulo = v.snippet.title;
      for (const H of HITOS) {
        const meta = pub + H * 3600e3;
        if (e["h" + H] !== undefined || t < meta) continue;
        if (t - e.ult.t > MAX_HUECO || e.ult.t > meta) { e["h" + H] = null; continue; }
        e["h" + H] = Math.round(e.ult.v + (vistas - e.ult.v) * (meta - e.ult.t) / Math.max(1, t - e.ult.t));
        nuevos.push({ titulo: e.titulo, publicado: e.publicado, horas: H, vistas: e["h" + H] });
      }
      e.ult = { t, v: vistas };
    }
  }
  // Los videos que ya cumplieron 48 h pasan al historial.
  for (const [id, e] of Object.entries(estado.seguimiento)) {
    if (t - Date.parse(e.publicado) < 50 * 3600e3) continue;
    if (e.canal === nombre && !estado.historial.some((x) => x.id === id))
      estado.historial.push({ id, canal: e.canal, titulo: e.titulo, publicado: e.publicado, h24: e.h24 ?? null, h48: e.h48 ?? null });
    if (e.canal === nombre) delete estado.seguimiento[id];
  }
  return nuevos;
}

// Promedio de vistas a las 48 h por franja horaria (cuando ya hay suficientes datos).
function mejoresFranjas(historial, nombre) {
  const datos = historial.filter((x) => x.canal === nombre && typeof x.h48 === "number");
  if (datos.length < 6) return { total: datos.length, franjas: [] };
  const g = {};
  for (const x of datos) (g[franjaDe(x.publicado)] ||= []).push(x.h48);
  const franjas = Object.entries(g).map(([f, v]) => [f, Math.round(v.reduce((a, b) => a + b, 0) / v.length), v.length])
    .sort((a, b) => b[1] - a[1]);
  return { total: datos.length, franjas };
}

async function obtenerYouTube(conDetalle) {
  const estado = leerEstado();
  estado.ultimo ||= {}; estado.dia ||= {};
  const canales = [];
  for (const p of config.perfiles) {
    const handle = (p.canalUrl.match(/@[\w.-]+/) || [])[0];
    if (!handle) continue;
    const [c] = await yt("channels", { part: "statistics", forHandle: handle });
    if (!c) continue;
    const ahora = { subs: Number(c.statistics.subscriberCount), vistas: Number(c.statistics.viewCount) };
    const antes = estado.ultimo[c.id];
    const dia = estado.dia[c.id];
    const canal = {
      nombre: p.nombre,
      ...ahora,
      dSubs: antes ? ahora.subs - antes.subs : null,
      dVistas: antes ? ahora.vistas - antes.vistas : null,
      d24Subs: conDetalle && dia ? ahora.subs - dia.subs : null,
      d24Vistas: conDetalle && dia ? ahora.vistas - dia.vistas : null,
      recientes: [],
    };
    if (conDetalle) {
      // Videos de los últimos 90 días (para la monetización) y los 3 más recientes.
      const limite = Date.now() - 90 * 864e5;
      const ids = [];
      let pagina;
      for (let i = 0; i < 4; i++) {
        const r = await ytCompleto("playlistItems", { part: "contentDetails", playlistId: "UU" + c.id.slice(2), maxResults: 50, ...(pagina && { pageToken: pagina }) });
        const items = r.items || [];
        for (const it of items) if (Date.parse(it.contentDetails.videoPublishedAt) >= limite || ids.length < 3) ids.push(it.contentDetails.videoId);
        pagina = r.nextPageToken;
        if (!pagina || items.some((it) => Date.parse(it.contentDetails.videoPublishedAt) < limite)) break;
      }
      const videos = [];
      for (let i = 0; i < ids.length; i += 50)
        videos.push(...await yt("videos", { part: "snippet,statistics,contentDetails", id: ids.slice(i, i + 50).join(",") }));
      videos.sort((a, b) => Date.parse(b.snippet.publishedAt) - Date.parse(a.snippet.publishedAt));
      canal.recientes = videos.slice(0, 3)
        .map((v) => [v.snippet.title, Number(v.statistics.viewCount || 0), v.snippet.publishedAt]);
      const en90 = videos.filter((v) => Date.parse(v.snippet.publishedAt) >= limite);
      canal.meta = {
        videos90: en90.length,
        // Aproximado: vistas totales de los Shorts (≤ 3 min) publicados en 90 días.
        vistasShorts90: en90.filter((v) => segundos(v.contentDetails.duration) <= 180)
          .reduce((t, v) => t + Number(v.statistics.viewCount || 0), 0),
      };
      if (!process.env.SOLO_PRUEBA_DETALLE) estado.dia[c.id] = ahora;
    }
    try {
      canal.hitos = await seguirVideos(c.id, p.nombre, estado, Date.now());
      if (conDetalle) canal.franjas = mejoresFranjas(estado.historial, p.nombre);
    } catch (e) { console.error("No se pudo seguir los videos nuevos:", e.message); }
    estado.ultimo[c.id] = ahora;
    canales.push(canal);
  }
  guardarEstado(estado);
  return canales;
}

// ---------- Mensaje ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const lista = (pares) => pares.map(([n, v]) => `${esc(n)} ${v}`).join(" · ");
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const num = (n) => n.toLocaleString("es-CO");
// "lun 15 dic, 6:30 p. m." en hora de Colombia
const fechaCorta = (iso) => {
  const d = new Date(iso);
  const dia = d.toLocaleDateString("es-CO", { timeZone: ZONA, weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
  const hora = d.toLocaleTimeString("es-CO", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true });
  return `${dia}, ${hora}`;
};
const corto = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })} M` : n >= 1e3 ? `${(n / 1e3).toLocaleString("es-CO", { maximumFractionDigits: 1 })} K` : String(n));
const signo = (n) => `${n >= 0 ? "+" : ""}${num(n)}`;
const mas = (n) => (n === null || n === undefined ? "" : ` (${signo(n)})`);

// Detalle completo en texto: cada sección en un bloque que se abre con un toque.
function armarMensaje(d, fecha) {
  const hora = fecha.toLocaleTimeString("es-CO", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true });
  const out = [`<b>Detalle del resumen</b> · <i>${esc(hora)}</i>`];
  const seccion = (titulo, lineas) => {
    const ls = lineas.filter((x) => x || x === "");
    if (ls.some(Boolean)) out.push("", `<b>${titulo}</b>`, `<blockquote expandable>${ls.join("\n").trim()}</blockquote>`);
  };

  seccion("Ahora mismo (últimos 30 min)", [
    plural(d.ahora.personas, "persona", "personas"),
    d.ahora.paises.length && `Países: ${lista(d.ahora.paises)}`,
    d.ahora.ciudades?.length && `Ciudades: ${lista(d.ahora.ciudades)}`,
  ]);

  seccion("Hoy hasta ahora", [
    `${plural(d.hoy.visitas, "visita", "visitas")} · ${plural(d.hoy.personas, "persona", "personas")} · ${plural(d.hoy.paginas, "página vista", "páginas vistas")}`,
    d.paises.length && `Países: ${lista(d.paises)}`,
    d.ciudades.length && `Ciudades: ${lista(d.ciudades)}`,
    d.fuentes?.length && `Llegan de: ${lista(d.fuentes)}`,
    `Videos reproducidos: ${d.reproducciones}`,
    d.videos === null ? `<i>Para ver qué video gustó más, falta crear la dimensión «video_title» en GA4.</i>`
      : d.videos.length && `Más visto: <b>${esc(d.videos[0][0])}</b> (${d.videos[0][1]})` +
        (d.videos.length > 1 ? `\nLe siguen: ${lista(d.videos.slice(1))}` : ""),
    d.perfiles?.length && `Perfiles: ${lista(d.perfiles)}`,
  ]);

  if (d.ayer) seccion("Ayer completo", [
    `${plural(d.ayer.visitas, "visita", "visitas")} · ${plural(d.ayer.personas, "persona", "personas")}`,
    d.ayer.paises.length && `Países: ${lista(d.ayer.paises)}`,
    d.ayer.fuentes?.length && `Llegaron de: ${lista(d.ayer.fuentes)}`,
  ]);

  for (const c of d.youtube || []) {
    seccion(`YouTube · ${esc(c.nombre)}`, [
      `${num(c.subs)} suscriptores${mas(c.dSubs)} · ${num(c.vistas)} vistas${mas(c.dVistas)}`,
      c.d24Vistas !== null && `En 24 h: ${signo(c.d24Subs)} suscriptores · ${signo(c.d24Vistas)} vistas`,
      ...(c.hitos || []).map((h) => `<b>${esc(h.titulo)}</b> cumplió ${h.horas} h: ${num(h.vistas)} vistas · subido ${fechaCorta(h.publicado)}`),
      ...(c.recientes.length ? ["", "<b>Recientes</b>", ...c.recientes.map(([t, v, f]) => `• ${esc(t)}: ${num(v)} vistas` + (f ? ` · ${fechaCorta(f)}` : ""))] : []),
    ]);
    if (c.meta) seccion(`Monetización · ${esc(c.nombre)}`, [
      `Suscriptores: ${num(c.subs)} de 500 (${pct(c.subs, 500)})`,
      `Videos en 90 días: ${c.meta.videos90} de 3 ${c.meta.videos90 >= 3 ? "✓" : `(${pct(c.meta.videos90, 3)})`}`,
      `Vistas de Shorts en 90 días: ${corto(c.meta.vistasShorts90)} de 3 M (${pct(c.meta.vistasShorts90, 3e6)}, aprox.)`,
    ]);
    if (c.franjas) seccion(`Mejor hora para subir · ${esc(c.nombre)}`, c.franjas.franjas.length
      ? [`Promedio de vistas a las 48 h (${c.franjas.total} videos):`, ...c.franjas.franjas.map(([f, prom, n]) => `${esc(f)}: ${num(prom)} vistas (${plural(n, "video", "videos")})`)]
      : [`<i>Midiendo vistas a las 48 h: ${c.franjas.total} de 6 videos para comparar horarios.</i>`]);
  }

  out.push("", `<i>Google Analytics tarda unas horas en sumar las visitas del día.</i>`);
  return out.join("\n");
}
const pct = (v, meta) => {
  const p = (v / meta) * 100;
  return `${p >= 100 ? "100" : p < 1 ? p.toLocaleString("es-CO", { maximumFractionDigits: 2 }) : Math.floor(p)} %`;
};

// ---------- Telegram ----------
async function enviarTelegram(token, chatId, texto) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: texto, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const j = await r.json();
  if (!j.ok) throw new Error("Telegram rechazó el mensaje: " + j.description);
}

async function enviarFoto(token, chatId, png, caption) {
  const f = new FormData();
  f.append("chat_id", chatId);
  f.append("caption", caption);
  f.append("parse_mode", "HTML");
  f.append("photo", new Blob([png], { type: "image/png" }), "resumen.png");
  const r = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, { method: "POST", body: f });
  const j = await r.json();
  if (!j.ok) throw new Error("Telegram rechazó la imagen: " + j.description);
}

// ---------- Principal ----------
const ahora = new Date();
const horaLocal = Number(ahora.toLocaleString("en-US", { timeZone: ZONA, hour: "numeric", hour12: false }));
const hoyLocal = ahora.toLocaleDateString("en-CA", { timeZone: ZONA });
// El primer mensaje del día (desde las 6 a. m.) trae el resumen de ayer y el detalle de YouTube,
// aunque GitHub lo envíe tarde. Se anota en .estado para no repetirlo.
const incluirAyer = horaLocal >= 6 && leerEstado().detalleDia !== hoyLocal;

if (PRUEBA) {
  const ejemplo = {
    ahora: { personas: 2, paises: [["Colombia", 2]], ciudades: [["Bogota", 1], ["Cali", 1]] },
    hoy: { visitas: 23, personas: 18, paginas: 41 },
    paises: [["Colombia", 12], ["México", 3], ["United States", 2], ["Spain", 1]],
    ciudades: [["Bogota", 7], ["Medellin", 3], ["Cali", 2]],
    fuentes: [["WhatsApp", 9], ["Directo", 6], ["Facebook", 4], ["Google", 2]],
    reproducciones: 15,
    videos: [["Cesarito y el tamal de diciembre", 6], ["Descuidos: la olla", 4], ["Liz y la novena", 2]],
    perfiles: [["Cesarito", 15], ["Solo Max", 3]],
    ayer: { visitas: 31, personas: 25, paises: [["Colombia", 20], ["México", 4]], fuentes: [["WhatsApp", 14], ["Facebook", 8], ["Directo", 5]] },
    youtube: [
      { nombre: "Cesarito", subs: 48, meta: { videos90: 3, vistasShorts90: 10400 }, vistas: 45600, dSubs: 2, dVistas: 320, d24Subs: 10, d24Vistas: 2140,
        hitos: [{ titulo: "Primera novena", horas: 24, vistas: 812, publicado: "2026-12-16T12:00:00Z" }],
        franjas: { total: 9, franjas: [["6–11 a. m.", 1340, 4], ["2–5 p. m.", 980, 2], ["11 a. m.–2 p. m.", 310, 3]] },
        recientes: [["Cesarito y el tamal de diciembre", 1200, "2026-12-15T23:30:00Z"], ["Descuidos: la olla", 860, "2026-12-14T17:05:00Z"], ["Liz y la novena", 410, "2026-12-12T01:00:00Z"]] },
      { nombre: "Solo Max", subs: 85, meta: { videos90: 5, vistasShorts90: 2300 }, vistas: 3100, dSubs: 0, dVistas: 45, d24Subs: 1, d24Vistas: 210,
        hitos: [{ titulo: "Hold On!", horas: 48, vistas: 1120, publicado: "2026-12-16T23:00:00Z" }],
        franjas: { total: 2, franjas: [] },
        recientes: [["Max and the snowman", 140, "2026-12-16T14:00:00Z"]] },
    ],
  };
  console.log(armarMensaje(ejemplo, ahora));
  writeFileSync("tarjeta-prueba.png", await renderizar(armarTarjeta(ejemplo, ahora, config)));
  console.error("Tarjeta de ejemplo: tarjeta-prueba.png");
} else {
  const falta = ["GA4_PROPERTY_ID", "GA4_CREDENCIALES", "TELEGRAM_TOKEN", "TELEGRAM_CHAT_ID"].filter((k) => !process.env[k]);
  if (falta.length) {
    console.error("Faltan estos secretos en GitHub: " + falta.join(", "));
    process.exit(1);
  }
  const cred = JSON.parse(process.env.GA4_CREDENCIALES);
  const ga = clienteGA(process.env.GA4_PROPERTY_ID.trim(), await tokenGoogle(cred));
  const datos = await obtenerDatos(ga, incluirAyer);
  if (process.env.YT_API_KEY) {
    try { datos.youtube = await obtenerYouTube(incluirAyer || !!process.env.SOLO_PRUEBA_DETALLE); }
    catch (e) { console.error("No se pudo leer YouTube:", e.message); }
  }
  const token = process.env.TELEGRAM_TOKEN.trim(), chat = process.env.TELEGRAM_CHAT_ID.trim();
  // 1) La tarjeta-imagen; si no se puede dibujar, se sigue solo con el texto.
  try {
    const png = await renderizar(armarTarjeta(datos, ahora, config));
    const top = datos.videos?.[0];
    await enviarFoto(token, chat, png, top ? `🏆 Más visto hoy: <b>${esc(top[0])}</b>` : `Resumen de ${SITIO}`);
  } catch (e) { console.error("No se pudo enviar la tarjeta:", e.message); }
  // 2) El detalle completo en texto plegable.
  await enviarTelegram(token, chat, armarMensaje(datos, ahora));
  if (incluirAyer) { const e = leerEstado(); e.detalleDia = hoyLocal; guardarEstado(e); }
  console.log("Resumen enviado a Telegram.");
}
