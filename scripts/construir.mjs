// Construye el sitio en _site/: trae los videos de YouTube de cada perfil y
// rellena el título, la descripción y la vista previa al compartir.
// Uso: node scripts/construir.mjs   (YT_API_KEY opcional para traer TODOS los videos)
import { readFile, writeFile, mkdir, cp, rm } from "node:fs/promises";

const config = JSON.parse(await readFile("config.json", "utf8"));
const clave = process.env.YT_API_KEY;
const corto = (t = "") => {
  t = t.replace(/\s+/g, " ").trim();
  return t.length <= 200 ? t : t.slice(0, 200).replace(/\s+\S*$/, "") + "…";
};
const dec = (t) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'");

// Sin clave: feed RSS público (los 15 videos más recientes de la lista o del canal).
async function porRss(t) {
  const q = t.playlistId ? `playlist_id=${t.playlistId}` : `channel_id=${t.channelId}`;
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?${q}`);
  if (!r.ok) throw new Error(`RSS respondió ${r.status}`);
  const xml = await r.text();
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
    id: e.match(/<yt:videoId>(.*?)<\/yt:videoId>/)[1],
    titulo: dec(e.match(/<title>(.*?)<\/title>/)[1]),
    hora: e.match(/<published>(.*?)<\/published>/)[1],
    fecha: e.match(/<published>(.*?)<\/published>/)[1].slice(0, 10),
    desc: corto(dec((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [, ""])[1])),
  }));
}

// Con clave de la API de YouTube: la lista completa (un canal usa su lista de subidas "UU…").
async function porApi(t) {
  const lista = t.playlistId || "UU" + t.channelId.slice(2);
  const videos = [];
  let pagina = "";
  do {
    const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${lista}&key=${clave}${pagina ? "&pageToken=" + pagina : ""}`;
    const r = await (await fetch(url)).json();
    if (r.error) throw new Error(r.error.message);
    for (const it of r.items) {
      if (!it.contentDetails.videoPublishedAt) continue; // privados o eliminados
      videos.push({ id: it.contentDetails.videoId, titulo: it.snippet.title,
        hora: it.contentDetails.videoPublishedAt, fecha: it.contentDetails.videoPublishedAt.slice(0, 10), desc: corto(it.snippet.description) });
    }
    pagina = r.nextPageToken;
  } while (pagina);
  return videos;
}

const anterior = JSON.parse(await readFile("data/videos.json", "utf8"));
const datos = { generado: new Date().toISOString(), perfiles: {} };
for (const p of config.perfiles) {
  datos.perfiles[p.id] = [];
  for (const t of p.tematicas) {
    let videos;
    try {
      videos = clave ? await porApi(t) : await porRss(t);
      // De lo más nuevo a lo más viejo, por fecha y hora exactas de publicación.
      videos.sort((a, b) => (b.hora || b.fecha).localeCompare(a.hora || a.fecha));
      console.log(`✓ ${p.nombre} / ${t.titulo}: ${videos.length} videos`);
    } catch (e) {
      // Si YouTube falla, se conservan los videos de la última vez.
      videos = anterior.perfiles?.[p.id]?.find((x) => x.titulo === t.titulo)?.videos || [];
      console.error(`✗ ${p.nombre} / ${t.titulo}: ${e.message} (se usan ${videos.length} guardados)`);
    }
    datos.perfiles[p.id].push({ titulo: t.titulo, videos });
  }
}

await rm("_site", { recursive: true, force: true });
await mkdir("_site/data", { recursive: true });
await cp("assets", "_site/assets", { recursive: true });
await cp("config.json", "_site/data/config.json");
await writeFile("_site/data/videos.json", JSON.stringify(datos));

// Versión por publicación: obliga al navegador a bajar el CSS y JS nuevos (evita la caché vieja).
const version = Date.now().toString(36);
let url = config.dominio ? `https://${config.dominio}/` : config.urlSitio;
if (!url.endsWith("/")) url += "/";
const html = (await readFile("index.html", "utf8"))
  .replaceAll("{{NOMBRE}}", config.nombre)
  .replaceAll("{{DESCRIPCION}}", config.descripcion)
  .replaceAll("{{URL_SITIO}}", url)
  .replace("assets/estilos.css", `assets/estilos.css?v=${version}`)
  .replace("assets/app.js", `assets/app.js?v=${version}`);
await writeFile("_site/index.html", html);
if (config.dominio) await writeFile("_site/CNAME", config.dominio + "\n");
console.log("Sitio listo en _site/ →", url);
