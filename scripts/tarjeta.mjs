// Tarjeta-imagen del resumen (tipo panel), con los colores del sitio.
// armarTarjeta() devuelve el HTML; renderizar() lo convierte en PNG con Chrome.
import { createRequire } from "node:module";

const ZONA = "America/Bogota";
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const num = (n) => Number(n).toLocaleString("es-CO");
const corto = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString("es-CO", { maximumFractionDigits: 1 })}\u00a0M`
  : n >= 1e4 ? `${(n / 1e3).toLocaleString("es-CO", { maximumFractionDigits: 1 })}\u00a0K` : num(n));
const delta = (n) => (n === null || n === undefined ? "" : `<i class="${n < 0 ? "neg" : ""}">${n >= 0 ? "+" : ""}${num(n)}</i>`);
const NOMBRES = { "United States": "EE. UU.", Spain: "España", Mexico: "México", Peru: "Perú", Panama: "Panamá" };
const pais = (p) => NOMBRES[p] || p;

function lista(titulo, filas, traducir = (x) => x) {
  const f = filas.slice(0, 3);
  const cuerpo = f.length
    ? f.map(([n, v]) => `<div class="l"><span>${esc(traducir(n))}</span><span>${num(v)}</span></div>`).join("")
    : `<div class="l vacio"><span>Sin datos todavía</span></div>`;
  return `<div><h2>${titulo}</h2>${cuerpo}</div>`;
}

function barra(etiqueta, v, meta, texto) {
  const p = Math.max(0, Math.min(100, (v / meta) * 100));
  return `<div class="bl"><span>${etiqueta}</span><span>${texto}</span></div>
    <div class="bar"><div style="width:${Math.max(p, 1.5)}%;${p >= 100 ? "background:#6fd18a" : ""}"></div></div>`;
}

export function armarTarjeta(d, fecha, config) {
  const dia = fecha.toLocaleDateString("es-CO", { timeZone: ZONA, weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "").replace(",", "");
  const hora = fecha.toLocaleTimeString("es-CO", { timeZone: ZONA, hour: "numeric", minute: "2-digit", hour12: true });
  const cuando = `${dia} · ${hora}`;
  const kpis = [
    ["Ahora", d.ahora.personas],
    ["Visitas hoy", d.hoy.visitas],
    d.ayer ? ["Visitas ayer", d.ayer.visitas] : ["Personas hoy", d.hoy.personas],
    ["Videos vistos", d.reproducciones],
  ].map(([t, v]) => `<div class="k"><small>${t}</small><b>${num(v)}</b></div>`).join("");

  const yt = (d.youtube || []).map((c) => `<div><h2>YouTube · ${esc(c.nombre)}</h2>
    <div class="kpis dos"><div class="k"><small>Suscriptores</small><b>${num(c.subs)}</b>${delta(c.dSubs)}</div>
    <div class="k"><small>Vistas</small><b>${corto(c.vistas)}</b>${delta(c.dVistas)}</div></div></div>`).join("");

  const mon = (d.youtube || []).map((c) => `<div class="mon"><div class="canal">${esc(c.nombre)}</div>
    ${barra("Suscriptores", c.subs, 500, `${num(c.subs)} / 500`)}
    ${c.meta ? barra("Videos en 90 días", c.meta.videos90, 3, `${c.meta.videos90} / 3`) +
      barra("Vistas de Shorts 90 d (aprox.)", c.meta.vistasShorts90, 3e6, `${corto(c.meta.vistasShorts90)} / 3 M`) : ""}
  </div>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.gstatic.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}body{margin:0;background:#0b1619;font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif;width:560px}
.card{color:#e8eef0;padding:22px 24px 18px}
.top{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.top h1{margin:0;font-size:20px;font-weight:800;color:#f5b335;letter-spacing:.4px;text-transform:uppercase}.top span{font-size:12px;color:#8fa3a8;white-space:nowrap}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0 4px}.kpis.dos{grid-template-columns:1fr 1fr;margin:0}
.k{background:#13252a;border-radius:10px;padding:10px 12px}.k small{display:block;font-size:10.5px;color:#8fa3a8;text-transform:uppercase;letter-spacing:.6px}
.k{white-space:nowrap}.k b{font-size:24px;font-weight:800;color:#fff}.k i{font-style:normal;font-size:12px;color:#6fd18a;margin-left:5px}.k i.neg{color:#ff8a7a}
.row{display:grid;grid-template-columns:1fr 1fr;gap:16px}
h2{font-size:11.5px;color:#f5b335;text-transform:uppercase;letter-spacing:.8px;margin:16px 0 6px;font-weight:600}
.l{display:flex;justify-content:space-between;font-size:13.5px;padding:4px 0;border-bottom:1px solid #1b3036}.l.vacio{color:#5d7378}
.mon{margin-top:4px}.canal{font-size:13px;font-weight:600;margin:8px 0 2px}
.bl{display:flex;justify-content:space-between;font-size:12px;color:#c4d0d3}
.bar{height:7px;background:#1b3036;border-radius:4px;margin:3px 0 7px}.bar div{height:100%;border-radius:4px;background:#f5b335}
.pie{margin-top:12px;font-size:11px;color:#5d7378;text-align:right}
</style></head><body><div class="card" id="tarjeta">
<div class="top"><h1>${esc(config.nombre)}</h1><span>${esc(cuando)}</span></div>
<div class="kpis">${kpis}</div>
<div class="row">${lista("De dónde", d.paises, pais)}${lista("Llegan por", d.fuentes || [])}</div>
${yt ? `<div class="row">${yt}</div>` : ""}
${mon ? `<h2>Camino a la monetización</h2><div class="row">${mon}</div>` : ""}
<div class="pie">cesarjulio.github.io · el detalle completo va en el siguiente mensaje</div>
</div></body></html>`;
}

// Usa Playwright con el Chrome del sistema (en GitHub Actions ya viene instalado).
export async function renderizar(html) {
  const require = createRequire(import.meta.url);
  let pw;
  for (const m of ["playwright-core", "playwright"]) { try { pw = require(m); break; } catch {} }
  if (!pw) throw new Error("Falta playwright-core");
  const opciones = process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {};
  const navegador = await pw.chromium.launch(opciones);
  try {
    const pagina = await navegador.newPage({ viewport: { width: 560, height: 400 }, deviceScaleFactor: 2 });
    await pagina.setContent(html, { waitUntil: "networkidle", timeout: 20000 }).catch(() => {});
    return await pagina.locator("#tarjeta").screenshot();
  } finally {
    await navegador.close();
  }
}
