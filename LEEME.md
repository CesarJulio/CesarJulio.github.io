# Cesarito & Solo Max: sitio de videos estilo streaming

Sitio estático para GitHub Pages. Se actualiza solo todos los días con los videos
nuevos de tus listas de reproducción de YouTube.

## Publicarlo (una sola vez)
1. Crea en GitHub un repositorio público llamado **`TU-USUARIO.github.io`**
   (así la dirección queda limpia: `https://TU-USUARIO.github.io/`, con HTTPS).
2. Sube todos estos archivos (incluida la carpeta oculta `.github`).
3. En el repositorio: **Settings → Pages → Source: GitHub Actions**.
4. En la pestaña **Actions**, abre "Publicar sitio" y pulsa **Run workflow**.

## Personalizarlo: solo se edita `config.json`
- `nombre`, `descripcion`: lo que se ve en la pestaña y en la vista previa al compartir.
- `urlSitio`: la dirección final del sitio.
- `perfiles`: uno por canal (pantalla de perfiles al entrar). Cada uno tiene nombre,
  idioma, enlace del canal, foto, colores (`acento`, `fondo`) y sus `tematicas`.
- Cada temática es una fila. Usa `playlistId` (lo que va después de `list=` en el
  enlace de la lista) o `channelId` para mostrar los últimos videos del canal.
  El orden de la lista es el orden de las filas.
- Enlaces directos: `/#es` abre Cesarito, `/#en` abre Solo Max, `/#es/descuidos` salta a una fila.

## Actualización automática
Cada día a las 10:00 UTC el sitio vuelve a leer tus listas. Sin configurar nada,
trae los **15 videos más recientes de cada lista**. Para traerlos **todos**, crea una
clave gratuita de la API de YouTube Data v3 en Google Cloud y guárdala en
**Settings → Secrets and variables → Actions** con el nombre `YT_API_KEY`.

## Dominio propio (más adelante)
1. Pon el dominio en `config.json`, campo `dominio` (por ejemplo `"videos.midominio.com"`).
2. En tu proveedor de dominio crea un registro CNAME hacia `TU-USUARIO.github.io`.
3. En **Settings → Pages → Custom domain** escribe el dominio y activa **Enforce HTTPS**.

## Verlo en tu computadora
`node scripts/construir.mjs` y abre `_site/index.html` con un servidor local
(por ejemplo `npx serve _site`).

## Resumen de visitas en Telegram

`.github/workflows/resumen-telegram.yml` envía cada 3 horas (7 a. m. a 10 p. m., hora de Colombia) un resumen de Google Analytics a Telegram: personas activas ahora, visitas de hoy, países, ciudades y el video más reproducido. El primer mensaje del día incluye el total de ayer.

Necesita cuatro secretos del repositorio: `GA4_PROPERTY_ID`, `GA4_CREDENCIALES`, `TELEGRAM_TOKEN` y `TELEGRAM_CHAT_ID`. Para ver un mensaje de ejemplo sin claves: `node scripts/resumen-telegram.mjs --prueba`.

### ¿De dónde llegan?
El resumen agrupa las fuentes de tráfico (WhatsApp, Facebook, Instagram, Google, Directo…). WhatsApp casi nunca avisa de dónde viene la visita, así que suele contar como "Directo". Para que salga como WhatsApp, comparte el enlace así: `https://cesarjulio.github.io/?utm_source=whatsapp` (o `utm_source=facebook`, `utm_source=instagram`, etc.).
