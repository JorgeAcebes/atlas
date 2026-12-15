# Atlas · Hoja de Ruta Futura (`for_the_future.md`)

> Iniciativas estratégicas de salto de categoría pospuestas intencionadamente mientras completamos la estabilidad, seguridad, velocidad y acabado actual de Atlas.

---

## 1. Modo Offline-First para Montaña y Viajes Sin Cobertura
- **Cola local persistente en IndexedDB:** Permitir registrar ascensiones a los 47 Picos, visitas a países, experiencias y borradores aunque el usuario esté en alta montaña o en el extranjero sin señal ni roaming.
- **Compresión y almacenamiento en Web Worker (`OffscreenCanvas`):** Preprocesar fotos sin bloquear la interfaz y guardar los blobs localmente en IndexedDB hasta recuperar conectividad.
- **Captura GPS opcional de cumbre sin conexión:** Guardar las coordenadas del dispositivo en la cima para validar y situar el registro automáticamente.
- **Sincronización silenciosa:** Subida automática en segundo plano al recuperar conexión, con resolución limpia de conflictos y cero pérdida de formularios o fotos.

---

## 2. Registro Mágico Sin Fricción (Drop Photos EXIF + GPX / Strava / Wikiloc)
- **Drop Photos → Auto-Log:** Al arrastrar o seleccionar múltiples fotos del carrete, extraer metadatos **EXIF** (fecha, hora y coordenadas GPS reales) en cliente para:
  - Detectar automáticamente el país, la cumbre (si la foto fue tomada a < 1 km de uno de los 47 Picos) o la ubicación de la experiencia.
  - Rellenar el rango exacto de fechas y proponer las mejores capturas sin que el usuario tenga que rellenar formularios manuales.
- **Integración real de montaña (GPX / Strava / Wikiloc / Garmin):**
  - Importación directa de archivos `.gpx` o vinculación vía Strava OAuth.
  - Renderizado de la traza real del ascenso sobre el mapa topográfico.
  - Cálculo automático de desnivel positivo acumulado (`+D`), distancia (`km`), tiempo en movimiento y perfil altimétrico interactivo dentro del panel de cada pico.

---

## 3. Entidad «Viaje / Expedición» Colaborativa
- Agrupar bajo un mismo viaje (p. ej., *"Japón 2026"* o *"Semana Santa en Picos de Europa"*) los países visitados, cumbres ascendidas y experiencias vividas junto con su ruta cronológica sobre el mapa.
- **Álbum colaborativo compartido entre compañeros:** Unificar las fotos y recuerdos de un viaje compartido entre todos los participantes, superando el límite actual de 4 fotos por fecha suelta sin duplicar registros inconexos.

---

## 4. Cartografía de Siguiente Generación (MapLibre GL JS)
- Sustituir los tiles raster planos de OpenStreetMap (susceptibles a pixelación y límites 429) y el renderizado actual de Leaflet por **MapLibre GL JS** (WebGL a 60–120 fps).
- **Estilo editorial propio de Atlas:** Paleta propia verde bosque / crema / noche obsidian coherente con el diseño tipográfico de la app y etiquetas nítidas a cualquier nivel de zoom.
- **Globo 3D interactivo** para los 196 Países del mundo.
- **Relieve topográfico y terreno 3D real** para visualizar los macizos y vertientes de los 47 Picos de España.

---

## 5. Viralidad Orgánica, «Atlas Wrapped» y Descubrimiento Social
- **Tarjetas visuales descargables (9:16 Stories / 1:1):** Generación con 1 toque de láminas editoriales listas para Instagram Stories o WhatsApp con el mapa coloreado del usuario, su progreso (`X/47 Picos · Y/196 Países`), desnivel acumulado, foto destacada y `@usuario`.
- **Replay animado del mapa:** Reproducir cronológicamente año a año cómo el usuario ha ido conquistando España y el mundo.
- **Descubrimiento y planificación compartida (sin likes ni comentarios tóxicos):**
  - Activar en interfaz la función existente `get_recommended_profiles()` (amigos de amigos).
  - Buscador global de exploradores.
  - Evolución del Mapa Colectivo hacia un planificador de grupo (*"¿Qué país o pico nos falta en común?"*) y retos de temporada entre amigos.

---

## 6. Escalado de Almacenamiento y Catálogos Modulares
- **Superar el tope duro de 9,5 GB en Cloudflare R2:** Migrar a modelo con Custom Domain directo + Cloudflare Image Resizing (o generación automática de miniaturas) para liberar espacio fotográfico a coste marginal (~$1,50/mes por 100 GB con egress $0) y eliminar restricciones por cuota global.
- **Catálogos modulares activables por el usuario:** Añadir paquetes de retos opcionales sin ensuciar la simplicidad base de 47 Picos y 196 Países:
  - Techos de Europa
  - Tresmiles de los Pirineos
  - Parques Nacionales de España (16)
  - Patrimonio de la Humanidad (UNESCO)
  - Desglose territorial opcional por Comunidades Autónomas o estados/prefecturas de grandes países (EE. UU., Japón, Italia, Francia).
