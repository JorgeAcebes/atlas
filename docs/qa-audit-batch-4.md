# Auditoría QA — Lote 4: Fallos Verificados y Mejoras Recomendadas

- **Fecha:** 2026-12-31
- **Alcance:** Auditoría completa del repositorio tras el commit `ee6ac90` (`fix: resolve QA batch 3 UI/dark mode, frontend state, API and migration 043`) en cuatro frentes paralelos: Backend/Seguridad/API/SW, Base de datos/RLS/Privacidad/Datos, Estado Frontend/Caché/Vistas y Mapas/UI/Accesibilidad/Modales.
- **Estado:** Solo documentación. No se ha modificado código de aplicación, migraciones ni tests.

## Resumen ejecutivo

| Severidad | Cantidad |
| :--- | :---: |
| Críticos | 2 |
| Altos | 13 |
| Medios | 20 |
| Bajos | 6 |
| **Total de fallos** | **41** |
| **Mejoras recomendadas** | **10** |

> Cada entrada incluye una **Versión técnica** (con rutas, líneas, causa raíz y forma de reproducción) seguida inmediatamente de su **Versión no técnica** en lenguaje llano.

---

## Parte 1: Fallos Verificados

### Críticos

#### BUG-01 — Políticas RLS duplicadas de `022` anulan el control de propiedad de `category_id` en `custom_experiences`
- **Severidad:** Crítica
- **Archivos y líneas:**
  - `supabase/migrations/022_audit_security_and_integrity_fixes.sql:40-63`
  - `supabase/migrations/038_rls_performance_and_trigger_hardening.sql:140-152, 176-188`
  - `supabase/migrations/040_security_hardening_qa.sql:269-299`
- **Versión técnica:** La migración `022` creó 6 políticas permisivas llamadas `"Users can insert/update/delete own custom experiences"` y `"Users can insert/update/delete own experience records"`. Las migraciones `038` y `040` ejecutaron `DROP POLICY IF EXISTS "Users can insert/update/delete their own ..."` (añadiendo la palabra `"their"`), por lo que las 6 políticas originales de `022` siguen activas. Como PostgreSQL combina las políticas permisivas del mismo comando con un `OR` lógico, las políticas supervivientes de `022` en `public.custom_experiences` (que solo validan `auth.uid() = user_id`) permiten saltarse por completo la comprobación de propiedad de `category_id` introducida en `040:270-299`. Además, las 6 políticas antiguas evalúan `auth.uid()` sin envolverlo en `(select auth.uid())`, anulando la optimización initplan de `038` en escrituras. *Reproducción:* enviar un `INSERT` o `UPDATE` por PostgREST a `public.custom_experiences` con `user_id = auth.uid()` y el `category_id` de otro usuario; Postgres lo acepta vía la política de `022`.
- **Versión no técnica:** Un candado de seguridad antiguo se quedó puesto por un pequeño error en su nombre al intentar sustituirlo. Por culpa de ese candado viejo, un usuario malintencionado podría colar sus experiencias personalizadas dentro de las categorías de otro usuario y, de paso, hace que algunas operaciones de guardado en la base de datos vayan un poco más lentas.

#### BUG-02 — Corrupción de caché entre usuarios al cambiar `targetId` en `useTrackerData`
- **Severidad:** Crítica
- **Archivos y líneas:**
  - `components/tracker/hooks/use-tracker-data.ts:192-275`
- **Versión técnica:** Cuando `targetId` cambia (p. ej., de `undefined` a `userA` al iniciar sesión, o de `userA` a `userB` al cambiar de cuenta), React realiza el *commit* mientras `ascents`, `photos`, `experienceRecords`, `customExperiences`, `customCategories` e `hiddenItems` aún conservan los valores del usuario anterior. El Efecto 1 (`L203-221`) se ejecuta primero, muta `prevTargetIdRef.current = targetId` y encola los `setState` para el siguiente render. En esa **misma** fase de *commit*, los Efectos 2–7 (`L223-275`) se disparan porque `targetId` está en sus dependencias; su guarda `if (targetId && prevTargetIdRef.current === targetId)` ya evalúa a `true`, por lo que escriben el estado **viejo** dentro de `cachedAscentsByUser[newTargetId]` y programan su escritura en `localStorage` (`scheduleLocalCacheWrite`) si `!isReadOnly`. Si `cachedTrackerLastFetched[targetId]` sigue dentro del TTL de 60 s o viene precargado por `initialTrackerData`, `loadProgress()` ve `isFresh === true` y omite la recarga. *Reproducción:* abrir `/` sin sesión (`ascents = []`), iniciar sesión en una cuenta con caché o datos SSR y observar cómo el Efecto 2 escribe `[]` en `cachedAscentsByUser[userId]` y en `localStorage`.
- **Versión no técnica:** Al iniciar sesión o cambiar de cuenta, la app guarda durante un instante los datos de la sesión anterior (o una lista vacía si venías sin iniciar sesión) encima de la memoria local de la cuenta nueva. Esto puede hacer que los mapas y registros parezcan vacíos o muestren datos de otra persona hasta que se recargan desde el servidor.

---

### Altos

#### BUG-03 — RLS de `INSERT` en `record_companions` (`040`) rompe el enlace mutuo de compañeros y reeditar viajes con compañeros aceptados
- **Severidad:** Alta
- **Archivos y líneas:**
  - `supabase/migrations/040_security_hardening_qa.sql:132-152`
  - `components/tracker/hooks/use-record-mutations.ts:531-565`
  - `lib/companions.ts:602-695` (`syncMutualTripInvitationsBatch`)
- **Versión técnica:** La política `"Insert record companions policy"` de `040` exige `status = 'pending'` en `FOR INSERT WITH CHECK`. Sin embargo, `use-record-mutations.ts:534,563` ejecuta `.upsert(rowsToUpsert, { onConflict: "trip_group_id,companion_id" })` incluyendo filas con `status: "accepted"` (en enlaces mutuos detectados por `syncMutualTripInvitationsBatch` y al editar viajes que ya tienen compañeros aceptados). En PostgreSQL, `INSERT ... ON CONFLICT DO UPDATE` evalúa el `WITH CHECK` de `INSERT` para todas las filas propuestas antes de resolver conflictos, por lo que rechaza el lote completo con error `42501`. Como `use-record-mutations.ts:563` no comprueba el error devuelto por el upsert, el fallo es silencioso y también se pierden los nuevos compañeros añadidos en la misma edición. *Reproducción:* (1) A invita a B y B guarda el mismo viaje seleccionando a A (`status: "accepted"`); (2) A edita un viaje donde B ya aceptó y añade a C.
- **Versión no técnica:** Cuando dos personas coinciden en añadirse mutuamente al mismo viaje, o cuando editas un viaje donde un amigo ya había aceptado para añadir a un tercero, la base de datos rechaza el guardado en silencio. El usuario cree que se guardó correctamente, pero los compañeros no quedan vinculados.

#### BUG-04 — `acceptTripInvitation()` muta `trip_group_id` inmutable (`043`), fallando la aceptación con estado parcial corrupto
- **Severidad:** Alta
- **Archivos y líneas:**
  - `supabase/migrations/043_protect_record_companions_immutable.sql:19-26` (`protect_record_companions_update`)
  - `lib/companions.ts:143-177, 372-405` (`acceptTripInvitation`)
- **Versión técnica:** El trigger `protect_record_companions_update` (`043`) bloquea que los usuarios autenticados modifiquen `record_companions.trip_group_id`. Aun así, `acceptTripInvitation()` recalcula `effectiveTripGroupId` a partir del registro actual del invitador (`L144-177`) y envía `trip_group_id: effectiveTripGroupId` en el `.update(...)` de `record_companions` (`L377`). Además, modifica primero `ascents`/`experience_records` y `summit_photos` (`L179-370`) y ejecuta `dupCleanupQuery` (`L384-401`) **antes** de comprobar `if (updErr)` en `L403`. Si el `trip_group_id` del invitador cambió tras enviar la invitación (p. ej., al sincronizarse con un tercer usuario), el update lanza `'Cannot modify immutable trip invitation participants, group, or item'`, dejando la invitación en `pending` mientras el registro, las fotos y las invitaciones duplicadas ya se alteraron o borraron.
- **Versión no técnica:** Si quien te invitó a un viaje lo agrupó con otro amigo antes de que tú aceptes, al pulsar «Aceptar» la operación falla a mitad de camino. La invitación sigue apareciendo como pendiente, pero tu registro y tus fotos ya se modificaron y otras invitaciones relacionadas pueden haber desaparecido.

#### BUG-05 — `profiles.share_notes = false` oculta mapas y registros completos en cliente (RLS) mientras SSR los hidrata
- **Severidad:** Alta
- **Archivos y líneas:**
  - `supabase/migrations/041_qa_fixes_rls_is_test.sql:7-27` (`"Public and connections can read ascents"`)
  - `supabase/migrations/040_security_hardening_qa.sql:225-245` (`"Public and connections can read experience records"`)
  - `lib/profile-server.ts:98, 136-143` (`getServerInitialProfileData`)
  - `components/profile-settings.tsx:497-512`
- **Versión técnica:** Las políticas `SELECT` de `ascents` y `experience_records` exigen `profiles.share_notes = true` a nivel de fila para devolver cualquier registro a terceros. En cambio, la opción de UI es «Mostrar mis notas» y el SSR (`lib/profile-server.ts`, usando `service_role`) devuelve todas las filas poniendo únicamente `notes: null`. Al desactivar `share_notes`, `/perfil/<username>` muestra primero el mapa hidratado por SSR y segundos después la consulta cliente lo sobrescribe con 0 registros; también desaparecen del feed y para seguidores aceptados.
- **Versión no técnica:** Si un usuario apaga la opción «Mostrar mis notas» esperando ocultar solo sus textos privados, en realidad se ocultan también todos sus países, picos, experiencias y publicaciones del feed para el resto de la gente. Al abrir su perfil, el mapa aparece un segundo y luego se queda vacío.

#### BUG-06 — DoS de cuota global de 9.5 GB y bypass del tope de R2 mediante `upload_intents` sin límite por usuario y `staging/*` sin limpieza
- **Severidad:** Alta
- **Archivos y líneas:**
  - `lib/atlas-service.ts:1486-1636` (`createPhotoUploadIntent`)
  - `supabase/migrations/040_security_hardening_qa.sql:348-379` (`upload_intents`, `get_total_photos_storage_bytes`)
  - `app/api/keepalive/route.ts:8-38`
- **Versión técnica:** `createPhotoUploadIntent` no impone ningún límite por usuario de `upload_intents` pendientes, y `countExistingRecordPhotos` solo cuenta filas ya confirmadas en `summit_photos`. Sin embargo, `get_total_photos_storage_bytes()` suma `declared_bytes` de todos los intents activos (`status IN ('pending','confirming') AND expires_at > now()`) a nivel global. Un único usuario o API key con `photos:write` pidiendo 120 req/min de `POST /api/v1/photos/upload-intent` con `file_size: 15728640` (15 MB) reserva 1.8 GB/min y agota la cuota global de 9.5 GB en ~5.3 minutos sin subir un solo byte, devolviendo `507 storage_limit_exceeded` a todos los usuarios. Además, los archivos subidos a `staging/<userId>/...` en R2 que nunca se confirman en `/api/v1/photos/confirm` no se eliminan por ningún cron (`keepalive` solo hace `SELECT id FROM ascents LIMIT 1`), y al expirar los 10 minutos dejan de contabilizarse, permitiendo esquivar el límite gratuito de R2 indefinidamente.
- **Versión no técnica:** Una sola cuenta podría reservar espacio «falso» para subir fotos una y otra vez hasta bloquear la subida de fotos para toda la comunidad durante varios minutos, sin ni siquiera subir archivos reales. Además, si alguien sube archivos temporales y abandona la subida a medias, esos archivos se quedan ocupando espacio en el almacén de fotos sin que nadie los borre.

#### BUG-07 — Crecimiento ilimitado de la tabla `public.rate_limit_hits`
- **Severidad:** Alta
- **Archivos y líneas:**
  - `supabase/migrations/040_security_hardening_qa.sql:387-445` (`rate_limit_hits`, `check_rate_limit`)
  - `lib/rate-limit.ts:125-153` (`checkDistributedRateLimit`)
  - `app/api/keepalive/route.ts:8-38`
- **Versión técnica:** `check_rate_limit` solo borra filas caducadas para la clave exacta consultada (`DELETE FROM public.rate_limit_hits WHERE key = p_key AND hit_at <= v_window_start`). No existe ningún proceso periódico que purgue claves que no vuelven a repetirse (IPs rotativas `api:*`, `geo:*`, `resize:*`, `login-ip:*`, o nombres de usuario aleatorios `login-user:*`). La tabla y su índice `idx_rate_limit_hits_key_time` crecen sin límite, poniendo en riesgo el límite de 500 MB del plan gratuito de Supabase ante scraping o ataques de fuerza bruta.
- **Versión no técnica:** El registro que usa la app para frenar abusos (como demasiados intentos de acceso) nunca borra las entradas antiguas de visitantes o usuarios que no vuelven. Con el tiempo o ante un ataque, ese historial crece sin parar y puede llenar la base de datos.

#### BUG-08 — Subida de foto + `auto_create_record` no atómica deja fotos huérfanas al fallar la validación
- **Severidad:** Alta
- **Archivos y líneas:**
  - `lib/atlas-service.ts:1249-1444` (`uploadUserPhotoBuffer`)
  - `lib/atlas-service.ts:1486-1671` (`createPhotoUploadIntent`)
  - `lib/atlas-service.ts:1876-1966` (`confirmPhotoUploadIntent`)
- **Versión técnica:** Ni `uploadUserPhotoBuffer` ni `createPhotoUploadIntent` validan las longitudes máximas (`notes` <= 5000, `link_name`/`link_name_2`/`location_name` <= 200) mediante `validateMaxLength` antes de subir. Ambos suben la imagen a R2 e insertan la fila en `summit_photos` (y en `confirmPhotoUploadIntent` borran el objeto de `staging` y marcan el intent como `confirmed`) **antes** de invocar `upsertUserRecord` (`L1426`, `L1948`). Si `upsertUserRecord` lanza `AtlasServiceError(400, "field_too_long")`, la API responde HTTP 400 indicando fallo, pero la foto ya ha quedado persistida sin registro padre; cada reintento duplica la foto hasta agotar el límite de 4 fotos.
- **Versión no técnica:** Si subes una foto por la API o un asistente automático creando el registro a la vez, y alguno de los textos (como las notas) es demasiado largo, la app te dice que la subida ha fallado, pero en realidad la foto sí se guardó suelta. Si lo vuelves a intentar, acabas con fotos repetidas y ocupando tu límite de 4 fotos por registro.

#### BUG-09 — Experiencias co-localizadas atrapadas permanentemente en clusters no clicables (`WorldMap` y `CollectiveMap`)
- **Severidad:** Alta
- **Archivos y líneas:**
  - `components/world-map.tsx:378, 434-441, 1194`
  - `components/collective-map.tsx:398, 536-566, 1266`
- **Versión técnica:** Ambos `<MapContainer>` limitan `maxZoom` a `12` en modo países/experiencias (`world-map.tsx:1194`, `collective-map.tsx:1266`). Sin embargo, `clusterExperienceRecords` se configura con `maxClusterZoom: 13`, y el manejador de clic del cluster solo abre un registro si `map.getZoom() >= 13`; en caso contrario llama a `map.setView(..., 14)`, que Leaflet vuelve a recortar a `12`. Como resultado, cuando 2 o más experiencias están a `< 0.002°` (~200 m) entre sí (por ejemplo, dos usuarios registrando el mismo sitio en `CollectiveMap`), el grupo nunca se separa y hacer clic en él no produce ningún efecto.
- **Versión no técnica:** Si hay dos o más experiencias en el mismo sitio (o muy cerca), se agrupan en una bolita numérica en el mapa. Al hacer todo el zoom posible y pulsar esa bolita, el mapa no deja acercarse más ni abre las experiencias, así que quedan inaccesibles desde el mapa.

#### BUG-10 — `computeRecordsFingerprint` omite `setAscents` cuando se editan registros existentes
- **Severidad:** Alta
- **Archivos y líneas:**
  - `lib/tracker-cache.ts:53-65` (`computeRecordsFingerprint`)
  - `components/tracker/hooks/use-tracker-data.ts:513-560` (`loadProgress`)
- **Versión técnica:** `computeRecordsFingerprint` solo inspecciona `items.length`, `items[0]` e `items[len - 1]` usando `id`/`summit_id` y `updated_at`/`created_at`/`achieved_on`. Además, `use-tracker-data.ts:516` ni siquiera selecciona `updated_at` ni `created_at` de la tabla `ascents`. Por tanto, cualquier edición de `notes`, `end_date`, `link`, `link_2`, `trip_group_id` o `is_wishlist` en cualquier fila —o cualquier cambio en las filas intermedias `1..len-2`— produce la misma huella. En `L556` se omite `setAscents(nextData)` aunque la caché en memoria sí se actualice, dejando la UI desactualizada hasta que cambie el número de registros o se recargue toda la página.
- **Versión no técnica:** Si modificas una nota, enlace o fecha de un pico o país desde otro dispositivo o pestaña, al volver a la app es posible que siga mostrando el texto antiguo aunque ya haya descargado los datos nuevos, hasta que añadas/borres otro registro o recargues la página entera.

#### BUG-11 — `FeedTab` se queda atascado indefinidamente en el spinner al cambiar de pestaña durante precarga
- **Severidad:** Alta
- **Archivos y líneas:**
  - `components/feed-tab.tsx:246-326` (`FeedTab`, `loadFeed`)
- **Versión técnica:** Cuando `FeedTab` se monta inactivo (`isActive = false`), un temporizador de 1100 ms (`L317`) lanza `loadFeed(true)` y pone el booleano global `isFetchingFeed = true`. Si el usuario cambia a la pestaña Social mientras `fetchCombinedFeed(200)` está en vuelo, la limpieza del efecto previo pone `ignore = true`, y el nuevo efecto invoca `loadFeed(false)`, que golpea `if (isFetchingFeed)` (`L263`) con `globalCachedFeedItems === null` y retorna sin suscribirse a la finalización. Cuando la primera llamada termina, no actualiza estado (`ignore === true`) y su `finally` (`L309-311`) —a diferencia de `prefetchFeedInBackground`— nunca dispara `FEED_PREFETCH_DONE_EVENT`. El componente queda bloqueado en `<AtlasLoader label="Cargando novedades…" />`.
- **Versión no técnica:** Si abres la app y entras en la pestaña Social justo en el momento en que las novedades se están empezando a cargar en segundo plano, la pantalla puede quedarse girando en «Cargando novedades…» indefinidamente hasta que cambies de pestaña o recargues.

#### BUG-12 — `preloadSocialConnections` sobrescribe caché y `localStorage` con listas vacías ante errores de red
- **Severidad:** Alta
- **Archivos y líneas:**
  - `lib/social-cache.ts:117-186` (`preloadSocialConnections`)
- **Versión técnica:** No se comprueba `.error` en `followingConnsRes`, `followerConnsRes` (`L117-129`) ni en la consulta de `profiles` (`L148`). Ante un error transitorio de red, 5xx o JWT caducado, `data` es `null` y cae a `[]`. La función guarda esos arrays vacíos en `memorySocialCache[userId]` y `localStorage`, marca `lastFetched: Date.now()` (congelando el estado vacío durante 60 s) y emite `atlas:social-preloaded`.
- **Versión no técnica:** Si tienes un corte momentáneo de conexión o un fallo puntual del servidor al cargar tus seguidores, la app borra temporalmente tu lista local y muestra «0 seguidores · 0 siguiendo» durante un minuto entero, ocultando además a tus amigos privados en el feed y en los mapas.

#### BUG-13 — Activar Modo Experiencias con un filtro de lista activo vacía completamente la lista
- **Severidad:** Alta
- **Archivos y líneas:**
  - `components/summit-tracker.tsx:194, 382-411, 1142-1180`
  - `components/tracker/tracker-item-list.tsx:150-160`
- **Versión técnica:** `listFilter` (`"all" | "done" | "pending" | "wishlist" | <categoria>`) nunca se reinicia a `"all"` al alternar `experiencesMode` ni al cambiar de modalidad (`switchMode`). Cuando `isExp` es `true`, `TrackerItemList:150` filtra con `item.detail !== listFilter`. Dado que ninguna categoría de experiencia se llama `"done"`, `"pending"` ni `"wishlist"`, se descartan todas las experiencias sin que exista un chip activo visible para deshacer el filtro. A la inversa, volver de una categoría de experiencia a Países/Picos deja «Todos» visualmente deseleccionado.
- **Versión no técnica:** Si en el mapa de Países estás filtrando por «Visitados», «Pendientes» o «Quiero ir» y activas el modo Experiencias, la lista aparece completamente vacía y no se ve ningún filtro activo que te indique por qué ni cómo quitarlo.

#### BUG-14 — Atajos de teclado y `Escape` completamente muertos en `PhotoLightbox` al abrirlo desde `StatsGalleryModal`
- **Severidad:** Alta
- **Archivos y líneas:**
  - `components/photo-lightbox.tsx:413-418` (`handleKeyDown`)
  - `components/stats-modal.tsx:330-335, 642-643`
  - `components/stats/stats-gallery-modal.tsx:59`
- **Versión técnica:** `PhotoLightbox` aborta todos los eventos de teclado si `document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1`. Al abrirse desde `StatsGalleryModal`, tanto `StatsModal` como `StatsGalleryModal` permanecen montados detrás del portal, por lo que el recuento es `3` (`> 1`). Al mismo tiempo, `StatsModal` ignora `Escape` cuando `lightboxIndex !== null` (`L332`). En consecuencia, `Escape`, `ArrowLeft`, `ArrowRight`, `+`, `-` y `0` dejan de funcionar por completo.
- **Versión no técnica:** Cuando abres una foto a pantalla completa desde la galería de Estadísticas, dejan de funcionar las flechas del teclado para pasar fotos, el zoom con teclado y la tecla Escape para cerrarla; solo puedes manejarla con el ratón o el dedo.

#### BUG-15 — `AppTabsShell` llama incondicionalmente a `resetScrollLock()` en cada `popstate`, rompiendo el bloqueo de scroll en modales anidados
- **Severidad:** Alta
- **Archivos y líneas:**
  - `components/app-tabs-shell.tsx:391-397` (`handlePopState`)
  - `lib/scroll-lock.ts:23-28` (`resetScrollLock`)
- **Versión técnica:** `handlePopState` ejecuta `resetScrollLock()` en todos los eventos `popstate`, poniendo `lockCount = 0` y quitando `overflow: hidden` incluso al retroceder de un modal hijo a su modal padre (`#lightbox` → `#galeria` o `#panel=...`). Esto viola la invariante de bloqueo de scroll (`invariants-maps-pwa.md §4.1`), permitiendo desplazar la página de fondo detrás de modales aún abiertos.
- **Versión no técnica:** Si tienes varias ventanas superpuestas (por ejemplo, Estadísticas → Galería → Foto) y pulsas el botón «Atrás» del navegador o del móvil para cerrar solo la foto, la página de fondo se desbloquea y empieza a moverse por detrás de las ventanas que siguen abiertas.

---

### Medios

#### BUG-16 — Wildcard `_` sin escapar en `handle_new_user()` (`039`) marca a usuarios legítimos como `is_test = true`
- **Severidad:** Media
- **Archivos y líneas:** `supabase/migrations/039_default_enable_peaks_false.sql:33-40`, `supabase/migrations/037_security_privacy_and_indexes.sql:22-34`
- **Versión técnica:** La condición `(v_base_username ILIKE 'test_%') OR (v_base_username ILIKE 'qa_%')` no escapa `_`, por lo que PostgreSQL lo interpreta como comodín de un carácter cualquiera. Emails como `tester@...`, `testa@...`, `qatar@...` o `qasim@...` reciben `is_test = true` al registrarse, y el trigger `protect_profiles_immutable_fields` impide que el usuario lo corrija.
- **Versión no técnica:** Cualquier persona cuyo correo empiece por `test` o `qa` (como «tester» o «qatar») queda marcada por error como cuenta de prueba y se vuelve invisible en el ranking, el feed, las búsquedas y su perfil público, sin poder arreglarlo por su cuenta.

#### BUG-17 — Service Worker `PHOTOS_CACHE` ignora `Cache-Control: max-age=300` y sirve indefinidamente fotos borradas o privatizadas
- **Severidad:** Media
- **Archivos y líneas:** `public/sw.js:148-188`, `app/api/photos/view/[...path]/route.ts:212-217`
- **Versión técnica:** El endpoint `/api/photos/view/*` envía `Cache-Control: public, max-age=300, stale-while-revalidate=600` para fotos públicas, pero el Service Worker aplica una estrategia Cache-First estricta (`if (cached) return cached;`) sin comprobar frescura/TTL ni revalidar en segundo plano.
- **Versión no técnica:** Si un usuario borra una foto o hace su perfil privado, quienes ya la habían visto seguirán viéndola guardada en su dispositivo durante mucho tiempo en lugar de actualizarse a los pocos minutos.

#### BUG-18 — Fallo parcial en subida batch deja objetos huérfanos en R2
- **Severidad:** Media
- **Archivos y líneas:** `app/api/photos/upload/route.ts:365-380`
- **Versión técnica:** Las subidas concurrentes a R2 usan `Promise.all`. Si un archivo falla tras los reintentos mientras otros archivos del mismo lote ya se subieron, `Promise.all` salta directamente al `catch` externo (`L588`) sin borrar las claves ya subidas a R2.
- **Versión no técnica:** Si subes varias fotos a la vez y una sola da error de red, la subida entera se cancela, pero las fotos que sí alcanzaron a enviarse se quedan guardadas a escondidas ocupando espacio sin aparecer en tu perfil.

#### BUG-19 — Verificaciones step-up en borrado de cuenta fallan abiertas si falta `anonKey` o falla la query de `profiles`
- **Severidad:** Media
- **Archivos y líneas:** `app/api/account/delete/route.ts:117-160`
- **Versión técnica:** El código ignora `error` en la consulta de `profiles` (`L117-123`): si falla, `profile` es `null` y omite la comprobación de la frase `atlas-<username>`. En `L140`, la reautenticación por contraseña está condicionada a `if (hasEmailProvider && user.email && anonKey)`; si falta `anonKey`, se salta la validación y borra la cuenta igualmente.
- **Versión no técnica:** En el caso raro de un fallo temporal de la base de datos o un problema de configuración del servidor, el sistema permitiría borrar una cuenta saltándose la frase de confirmación o la comprobación de contraseña en lugar de detenerse por seguridad.

#### BUG-20 — `POST /api/v1/photos/upload-intent` convierte booleanos/arrays en coordenadas válidas `(1, 0)` / `(0, 0)`
- **Severidad:** Media
- **Archivos y líneas:** `app/api/v1/photos/upload-intent/route.ts:52-59` vs `lib/atlas-service.ts:49-69` (`parseOptionalCoord`)
- **Versión técnica:** El endpoint hace `Number(body.lat)` y `Number(body.lng)` antes de llamar a `createPhotoUploadIntent` → `parseOptionalCoord`. Así, `true` se convierte en `1` y `false` o `[]` en `0`, saltándose el rechazo de booleanos y objetos.
- **Versión no técnica:** Si una aplicación externa o integración envía datos mal formados en las coordenadas de una experiencia (como «sí/no» o una lista vacía), el sistema no avisa del error y coloca la foto en el medio del océano (coordenadas 0,0 o 1,0).

#### BUG-21 — `paths` sin límite superior e ignorado del resultado de `deleteR2Objects` en `/api/photos/delete`
- **Severidad:** Media
- **Archivos y líneas:** `app/api/photos/delete/route.ts:68-87`
- **Versión técnica:** No existe cota máxima para `paths.length`, permitiendo enviar decenas de miles de claves por petición a 60 req/min (riesgo de amplificación y timeout). Además, `L79` descarta el `boolean` devuelto por `deleteR2Objects(safePaths)` y siempre devuelve `200 { success: true }`.
- **Versión no técnica:** El botón o endpoint de borrado acepta listas gigantescas de archivos de golpe y siempre responde «todo borrado con éxito» aunque el borrado real en el almacén de imágenes haya fallado.

#### BUG-22 — Desfase de OpenAPI respecto a endpoints REST v1 y MCP
- **Severidad:** Media
- **Archivos y líneas:** `lib/openapi-spec.ts:132-248` vs `app/api/v1/records/route.ts:52-68`, `app/api/v1/photos/route.ts:112-230`, `app/api/v1/photos/upload-intent/route.ts:32-62`, `lib/mcp-server.ts:164-325`
- **Versión técnica:** `POST /api/v1/records` omite `record_id` (necesario para editar experiencias existentes), y `POST /api/v1/photos` + `POST /api/v1/photos/upload-intent` omiten `notes`, `end_date`, `link`, `link_name`, `link_2`, `link_name_2`, `lat`, `lng` y `location_name`.
- **Versión no técnica:** El «manual técnico» que leen otros programas e inteligencias artificiales para conectarse a Atlas está incompleto: no explica cómo editar experiencias ya creadas ni cómo enviar coordenadas y notas al subir una foto.

#### BUG-23 — `acceptTripInvitation()` enlaza filas de `wishlist` sin limpiar `is_wishlist` y duplica ascensos en el mismo día
- **Severidad:** Media
- **Archivos y líneas:** `lib/companions.ts:152, 181-215, 265-316`
- **Versión técnica:** Las consultas `existingExact` y `existingUnknown` omiten `.eq("is_wishlist", false)`, y tanto `existingExact` como `inviterAscent` usan `.maybeSingle()` sin `.limit(1)` pese a que desde la migración `013` se permiten múltiples ascensos en la misma fecha.
- **Versión no técnica:** Si aceptas una invitación de un sitio que tenías en tu lista de deseos («Quiero ir»), se enlaza al viaje pero sigue marcado como deseo en lugar de completado. Y si ya tenías dos registros el mismo día, puede crearse un tercero duplicado.

#### BUG-24 — Trigger de límite de 4 fotos por registro (`042`) solo actúa en `INSERT` y se evita mediante `UPDATE`
- **Severidad:** Media
- **Archivos y líneas:** `supabase/migrations/042_limit_photos_per_record_trigger.sql:40-44`, `supabase/migrations/037_security_privacy_and_indexes.sql:164-185`
- **Versión técnica:** `trg_enforce_max_photos_per_record` es únicamente `BEFORE INSERT`, mientras que `protect_summit_photos_update` permite modificar `taken_on` y `summit_id`. Se pueden subir 4 fotos en la fecha A y 4 en la B y después reasignarlas por `UPDATE` a la fecha A (también ocurre al mover fotos `1900-01-01` al aceptar una invitación).
- **Versión no técnica:** Aunque la app limita a 4 fotos por viaje o pico, es posible saltarse ese tope cambiando la fecha de las fotos ya subidas, o accidentalmente al aceptar un viaje compartido con fotos sin fecha.

#### BUG-25 — Fotos de días posteriores de viajes multi-día omitidas en el Feed cuando el día 1 tiene al menos 1 foto
- **Severidad:** Media
- **Archivos y líneas:** `lib/feed-fetcher.ts:318-331` (`fetchCombinedFeed`)
- **Versión técnica:** El paso 1 busca fotos con `taken_on === achieved_on`. El paso 2 (coincidencia en el rango `achieved_on <= taken_on <= end_date`) solo se ejecuta `if (!matched || matched.length === 0)`.
- **Versión no técnica:** Si subes un viaje de varios días con fotos hechas tanto el primer día como en días siguientes, el feed social solo enseña las del primer día y esconde todas las demás.

#### BUG-26 — Desajuste de `sub_item_id` al sincronizar compañeros y agrupar hilos del Feed
- **Severidad:** Media
- **Archivos y líneas:** `lib/companions.ts:544-547, 645-648`, `lib/feed-fetcher.ts:133-147, 186-193`
- **Versión técnica:** `if (subItemId && inv.sub_item_id !== subItemId)` omite comparar cuando `subItemId` es nulo/vacío y `inv.sub_item_id` no lo es. En `feed-fetcher.ts`, `companionsRes` no selecciona `sub_item_id` y `tripKey` no lo incluye.
- **Versión no técnica:** Si tú y un amigo registráis el mismo día dos sub-elementos distintos de una misma experiencia (por ejemplo, dos animales distintos del «Big Five»), la app puede mezclar las invitaciones o juntarlos erróneamente en una única publicación del feed.

#### BUG-27 — `useSocialConnections` retiene datos del usuario anterior en estado de React tras cerrar sesión
- **Severidad:** Media
- **Archivos y líneas:** `hooks/use-social-connections.ts:75-130, 149-174`
- **Versión técnica:** Aunque `SIGNED_OUT_EVENT` limpia las cachés a nivel de módulo, `useSocialConnections` no escucha `SIGNED_OUT_EVENT` y sus efectos retornan pronto con `if (!userId) return;`, manteniendo `followers`, `following`, `connections`, `userAscents`, `userExpRecords`, etc. en el estado React del componente montado.
- **Versión no técnica:** Si cierras sesión mientras la pestaña Social sigue cargada en segundo plano, sus variables internas no se vacían y conservan brevemente los datos de seguidores y registros de la cuenta anterior.

#### BUG-28 — Carrera asíncrona en `openRecord` inyecta compañeros del registro anterior en otro borrador
- **Severidad:** Media
- **Archivos y líneas:** `components/summit-tracker.tsx:985-1031`, `components/tracker/record-form-modal.tsx:172-174`
- **Versión técnica:** `openRecord` lanza una carga asíncrona no cancelable de `record_companions` y `getMutualFollowers` que actualiza `recordDraft` mediante un merge funcional sin validar si el modal sigue abierto para ese mismo registro. Además, el `useEffect` de `RecordFormModal:172` sobrescribe ediciones hechas por el usuario antes de que termine la petición.
- **Versión no técnica:** Con una conexión lenta, si abres un viaje con compañeros, lo cierras rápido y abres un registro nuevo, los compañeros del viaje anterior pueden aparecer «colados» en el formulario nuevo (o borrarte los cambios que acababas de hacer).

#### BUG-29 — `UploadQueueProvider`: subidas en vuelo sobreviven al sign-out, ref obsoleta en limpieza de timers y duplicados en commit parcial
- **Severidad:** Media
- **Archivos y líneas:** `components/upload-queue-context.tsx:69-100, 166-292`
- **Versión técnica:** (1) `useEffect` captura `const timers = dismissTimersRef.current` una sola vez, pero `handleSignedOutClear` reasigna `dismissTimersRef.current = {}`, filtrando timers creados tras un cierre/inicio de sesión. (2) Las llamadas `executeJob` en curso no se abortan ni comprueban generación de sesión al cerrar sesión, por lo que siguen ejecutando `job.onComplete`. (3) Si `0 < serverInserted.length < chunkResults.length`, la rama `else` (`L217-241`) inserta **todo** `chunkResults` en `summit_photos`, duplicando filas ya confirmadas.
- **Versión no técnica:** Si cierras sesión mientras se están subiendo fotos, la subida continúa por detrás y puede mezclar resultados; y si una tanda de fotos falla solo a medias en el servidor, algunas fotos pueden aparecer duplicadas.

#### BUG-30 — `useRecordMutations`: crash UUID al borrar en lote fotos `uploading-*`, rollbacks obsoletos, colisión de fecha y falta de `id`
- **Severidad:** Media
- **Archivos y líneas:** `components/tracker/hooks/use-record-mutations.ts:108-184, 414-454, 634-659, 1136-1169`
- **Versión técnica:** (1) `handleBatchDeletePhotos` no filtra IDs temporales `uploading-*`, provocando error Postgres `22P02` (UUID inválido). (2) `saveWishlist` y `saveWishlistNote` guardan una foto fija `prevSnapshot = ascents` y restauran el array completo al fallar, pisando mutaciones concurrentes. (3) Cambiar la fecha de un ascenso de `D1` a `D2` cuando ya existe uno en `D2` ejecuta `upsert(..., { onConflict: "user_id,summit_id,achieved_on" })` y borra `D1`, sobrescribiendo silenciosamente notas/enlaces/compañeros de `D2`. (4) Los `upsert` de `ascents` omiten `.select("id")`, dejando los nuevos ascensos locales sin `id`.
- **Versión no técnica:** Varios detalles delicados al editar: borrar en lote una foto que aún se está subiendo da error; si falla un guardado de la lista de deseos puede deshacer otro cambio simultáneo; y si cambias la fecha de un pico a un día en el que ya tenías otro ascenso de ese mismo pico, el nuevo machaca al antiguo sin avisar.

#### BUG-31 — `TrackerInfoPanel`: sub-ítems de experiencias ignoran `SortOrderToggle`
- **Severidad:** Media
- **Archivos y líneas:** `components/tracker/tracker-info-panel.tsx:172-174, 312-322`
- **Versión técnica:** `records` se obtiene con `experienceRecords.filter(...)` sin ordenarlo según `ascentsSortOrder`, aunque el componente sí renderiza `<SortOrderToggle>` cuando `records.length > 1`.
- **Versión no técnica:** Dentro del desplegable de un sub-elemento de experiencia con varias entradas, el botón para cambiar el orden (más reciente / más antiguo) cambia el icono pero no reordena las tarjetas.

#### BUG-32 — `AuthProvider`: rechazo no capturado de `getSession()` deja `loading: true` para siempre
- **Severidad:** Media
- **Archivos y líneas:** `components/auth-context.tsx:295-318`
- **Versión técnica:** `supabase.auth.getSession().then(...)` carece de `.catch()` o `.finally()`. Si la promesa se rechaza sin perfil en caché, `loading` permanece `true` e `isAuthInitialized` nunca pasa a `true`.
- **Versión no técnica:** Si ocurre un error inesperado al comprobar tu sesión al abrir la app (por ejemplo, fallo de almacenamiento del navegador o de red), la aplicación puede quedarse bloqueada en estado «cargando» indefinidamente.

#### BUG-33 — Desincronización del historial del navegador al navegar desde `StatsGalleryModal` → `PhotoLightbox` a un registro
- **Severidad:** Media
- **Archivos y líneas:** `components/stats-modal.tsx:545-557`, `lib/modal-history.ts:43-64, 70-88`
- **Versión técnica:** Cuando `wasInLightbox` es `true`, `handleGoToRecord` ejecuta `window.history.replaceState({ statsGallery: true }, "", "#galeria")`, borrando `atlasStatsModal: true` y `atlasStatsDepth: 3` de `window.history.state`. Luego `closeAllStatsHistory()` lee `depth = 0` y no retrocede en el historial. De forma similar, `closeSingleHashModal` pasa `null` a `replaceState`, borrando metadatos del historial padre.
- **Versión no técnica:** Si entras en Estadísticas → Galería → Foto y pulsas el título del lugar para ir a su registro en el mapa, al pulsar después «Atrás» en el navegador te vuelven a saltar de forma inesperada la galería y las estadísticas antiguas.

#### BUG-34 — `ModalFocusTrap` observa `style`/`class` en todo `document.body` (thrashing a 60fps + fallo al restaurar foco con pestañas ocultas)
- **Severidad:** Media
- **Archivos y líneas:** `components/shared/modal-focus-trap.tsx:16-20, 70-81`, `lib/focus-trap.ts:43-74`
- **Versión técnica:** El `MutationObserver` observa `document.body` con `subtree: true` y `attributeFilter: ["aria-modal", "role", "hidden", "style", "class"]`. Cada frame de `transform` durante el paneo/zoom de Leaflet o el gesto de arrastrar/pellizcar en `PhotoLightbox` dispara `syncDialogState()` con `querySelectorAll` y `getComputedStyle()`. Además, `count` incluye diálogos dentro de pestañas ocultas (`display: none`), impidiendo restaurar el foco cuando `count === 0`.
- **Versión no técnica:** Mientras mueves el mapa o haces zoom en una foto, un sistema interno de accesibilidad hace comprobaciones innecesarias en toda la página decenas de veces por segundo, gastando batería y fluidez en móviles, y puede perder el foco del teclado si hay pestañas ocultas.

#### BUG-35 — Brechas de accesibilidad en `MapSearchControl` y `CollectiveMap`
- **Severidad:** Media
- **Archivos y líneas:** `components/map-search.tsx:100-143, 188-205`, `components/collective-map.tsx:1206-1211`
- **Versión técnica:** En `MapSearchControl`, los botones de expandir y cerrar son un `<div onClick>` y un `<svg onClick>` sin `role="button"`, `tabIndex` ni `aria-label`, y los resultados son `<li>` sin `role="listbox"`/`role="option"` ni navegación con flechas. En `CollectiveMap`, `.collective-map-overlay` (`z-index: 10000`) carece de `role="dialog"`, `aria-modal="true"` y `aria-label`, eludiendo `ModalFocusTrap`.
- **Versión no técnica:** Quienes navegan con teclado o lector de pantalla no pueden abrir ni usar la lupa del mapa, y al abrir el Mapa Colectivo el cursor de teclado se escapa hacia los botones ocultos detrás del mapa.

---

### Bajos

#### BUG-36 — `PhotoLightbox` no bloquea el scroll del fondo y carece de guarda contra distancia 0 en pinch-to-zoom
- **Severidad:** Baja
- **Archivos y líneas:** `components/photo-lightbox.tsx:270-276, 603-608, 643-653`, `styles/media-viewer.css`
- **Versión técnica:** `PhotoLightbox` añade la clase `lightbox-open` al `body`, pero no existe ninguna regla CSS `.lightbox-open` ni se invoca `useScrollLock(true)`. Además, en `handleTouchMove` (`L648`), `dist / pinchDistRef.current` no protege contra `pinchDistRef.current === 0`, lo que puede generar `NaN`/`Infinity` en `scale`.
- **Versión no técnica:** Cuando abres una foto desde el feed social, todavía puedes desplazar la lista por detrás usando teclas como Espacio o RePág; y un toque doble muy concreto con dos dedos en exactamente el mismo punto podría bloquear momentáneamente el zoom de la foto.

#### BUG-37 — Indicador deslizante de `StatsModal` desalineado cuando solo hay una modalidad habilitada
- **Severidad:** Baja
- **Archivos y líneas:** `components/stats-modal.tsx:700-729`, `components/stats-modal.css:185-204`
- **Versión técnica:** `.app-mode-switch__indicator` fija `width: calc(50% - 3px)` y `translateX(100%)` para `--countries`. Si `canShowPeaks` es `false` y solo se muestra la pestaña de Países, la píldora activa queda desplazada a la mitad derecha del único botón.
- **Versión no técnica:** Si un usuario tiene desactivado el modo Picos y solo usa Países, el fondo resaltado del selector dentro de Estadísticas aparece encogido a la mitad y descentrado.

#### BUG-38 — Inconsistencias menores de datos en stats, usernames, metadatos y `unlinkCompanion`
- **Severidad:** Baja
- **Archivos y líneas:** `lib/stats-calculations.ts:445-455, 593-601`, `supabase/migrations/003_social_schema.sql:5`, `lib/profile-server.ts:49-55`, `lib/record-metadata.ts:238-268`, `lib/companions.ts:462-487`
- **Versión técnica:** (1) `computeExperienceStats()` y `buildAllTimelines()` no comprueban `!hiddenCategoryIds.has("cat-custom-other")`, a diferencia de `buildVisibleExperienceCategories()`. (2) `profiles.username` solo tiene `UNIQUE` sensible a mayúsculas, de modo que crear `"Jorge"` junto a `"jorge"` rompe `.ilike().maybeSingle()` en `getServerProfileByUsername` (`PGRST116`). (3) `resolveRecordMetadata` no selecciona `sub_items` de `custom_experiences` ni filtra `.is("sub_item_id", null)`. (4) `unlinkCompanion()` ignora errores de `.update()`/`.delete()`, devolviendo `{ success: true }` aunque `043` rechace `pending → separated`.
- **Versión no técnica:** Pequeños desajustes puntuales: ocultar «Otras Experiencias» no las resta en los totales de Estadísticas; un fallo en mayúsculas/minúsculas de nombres de usuario podría romper el enlace de un perfil; los títulos de sub-elementos personalizados pueden faltar en vistas previas; y desvincular a un compañero a veces aparenta éxito aunque haya fallado.

#### BUG-39 — `FeedTab` queda vacío al cerrar sesión estando activo + peticiones/timers sin cancelar
- **Severidad:** Baja
- **Archivos y líneas:** `components/feed-tab.tsx:217-235, 326`, `components/summit-tracker.tsx:481-501`, `components/inbox-modal.tsx:115-172, 234-319`, `components/profile-settings.tsx:267-269`
- **Versión técnica:** Al cerrar sesión con `FeedTab` activo, se limpia `feedItems` a `[]` pero el efecto de carga no depende del estado de sesión, mostrando el estado vacío en vez de recargar el feed público. En `SummitTracker` la consulta de `connections` y en `InboxModal` `fetchInboxData` carecen de bandera `cancelled` ante respuestas solapadas. En `ProfileSettings`, `setTimeout(() => onClose(), 750)` no se limpia al desmontar.
- **Versión no técnica:** Si cierras sesión mirando el feed, aparece «No hay actividad reciente» hasta recargar; al aceptar/rechazar varias solicitudes muy rápido en la bandeja de entrada pueden parpadear brevemente solicitudes ya resueltas; y cerrar Ajustes rápido tras guardar puede lanzar un cierre duplicado.

#### BUG-40 — Higiene del Service Worker (fallback de tiles `?_r=...`, `cache.put` sin `waitUntil`, `preloadResponse` no-2xx)
- **Severidad:** Baja
- **Archivos y líneas:** `public/sw.js:222-289`
- **Versión técnica:** En reintentos de teselas de mapa (`?_r=...`), `cached` se omite en `L222`, así que sin conexión `return cached || Response.error()` nunca consulta `cache.match(cacheKey)`. En `isImmutableAsset`, `cache.put` no va envuelto en `event.waitUntil(...).catch(() => {})` y los chunks antiguos `/_next/static/` nunca se purgan. Si `event.preloadResponse` devuelve un 404/500, cae a `await fetch(req)` duplicando la petición de navegación.
- **Versión no técnica:** Pequeñas ineficiencias del modo sin conexión/caché: algunas teselas de mapa reintentadas no aprovechan la copia guardada offline, los archivos antiguos de versiones previas se acumulan en el navegador y ciertas páginas con error se piden dos veces.

#### BUG-41 — Pequeños huecos HTTP/validación en rutas API
- **Severidad:** Baja
- **Archivos y líneas:** `app/api/auth/username-login/route.ts:37,82,134-136`, `app/api/geocoding/route.ts:158-161`, `app/api/photos/upload/route.ts:235,241,275-293`, `app/api/push/subscribe/route.ts:96-111`, `lib/atlas-service.ts:609-616,713-732`, `lib/mcp-server.ts:1088-1132,1168-1218`
- **Versión técnica:** (1) `username-login` devuelve tokens sin `Cache-Control: no-store` y `Retry-After` puede ser `"0"`. (2) `geocoding` con `type=reverse` en timeout devuelve `200 []` en lugar de `502`/`504`. (3) `photos/upload` solo valida formato regex de `takenOn` (fechas imposibles como `2026-02-31` se suben a R2 antes de fallar Postgres) y no bloquea prefijos `avatar-*` ni comprueba `folder` en `isReplaceUpload`. (4) `push/subscribe` omite `MAX_SUBSCRIPTIONS_PER_USER` al transferir un endpoint entre cuentas. (5) `atlas-service.ts` ignora errores parciales en `getAuthenticatedUserSummary` y `listUserRecords`. (6) Los batches MCP lanzan `N` llamadas secuenciales a `check_rate_limit` devolviendo `X-RateLimit-Remaining` obsoleto, y `handleMcpGet` omite cabeceras de límite fuera de 429.
- **Versión no técnica:** Una serie de pequeños remates de pulido en los servicios internos: mejores respuestas ante fechas imposibles o caídas del buscador de direcciones, cabeceras de seguridad más estrictas al iniciar sesión, conteos más fiables para aplicaciones externas cuando falla una consulta parcial y mejor control de notificaciones al cambiar de cuenta en el mismo móvil.

---

## Parte 2: Mejoras Recomendadas

### Seguridad y Backend

#### IMP-01 — Limpieza programada de `rate_limit_hits`, `upload_intents` y `staging/*` en R2 + tope por usuario
- **Archivos:** `app/api/keepalive/route.ts`, `lib/atlas-service.ts`, configuración de bucket Cloudflare R2, nueva migración SQL.
- **Versión técnica:** Ampliar `/api/keepalive` (o un cron dedicado) para purgar `rate_limit_hits` con `hit_at < now() - interval '1 hour'` (añadiendo índice en `hit_at`), expirar/borrar `upload_intents` caducados y eliminar objetos `staging/*` de más de 1 hora en R2. Complementar con una regla de ciclo de vida en R2 (expiración 24h en `staging/`) y un límite por usuario (p. ej., 5 intents pendientes simultáneos) en `createPhotoUploadIntent`.
- **Versión no técnica:** Añadir una «limpieza automática» periódica para tirar a la basura registros antiguos de seguridad y fotos temporales abandonadas, y limitar cuántas subidas simultáneas puede reservar una misma persona. Así la app no se llena ni se puede bloquear.

#### IMP-05 — Eliminar doble recodificación de Sharp y unificar cliente `service_role` + validadores
- **Archivos:** `lib/server-image.ts:138-190`, `app/api/photos/upload/route.ts`, `app/api/v1/photos/upload-intent/route.ts`, `app/api/account/delete/route.ts`, `app/api/auth/username-login/route.ts`.
- **Versión técnica:** En `lib/server-image.ts`, cualquier foto <= 1600 px cuyo WebP q82 sea >= que el original se decodifica y recodifica dos veces; resolverlo en una sola pasada reduce a la mitad CPU y memoria por subida. Reutilizar un singleton de cliente `service_role` en todas las rutas API y compartir `normalizeDateInput`, `parseOptionalCoord` y `validateMaxLength`.
- **Versión no técnica:** Hacer que procesar cada foto cueste la mitad de esfuerzo al servidor (subidas más rápidas y menos riesgo de saturación) y que todas las puertas de entrada de la app usen exactamente las mismas reglas de revisión para evitar descuadres.

#### IMP-06 — Endurecer CSP de producción y rate-limit ponderado en 1 RPC para batches MCP
- **Archivos:** `next.config.ts:5`, nueva migración SQL (`check_rate_limit`), `lib/mcp-server.ts`.
- **Versión técnica:** Quitar `'unsafe-eval'` de `script-src` cuando `NODE_ENV === "production"` (los bundles de producción de Next.js no lo requieren). Añadir `p_cost integer DEFAULT 1` a `public.check_rate_limit` para que los lotes MCP de hasta 20 peticiones consuman cuota en una sola llamada a Postgres y devuelvan la cabecera `X-RateLimit-Remaining` real.
- **Versión no técnica:** Cerrar un permiso innecesario en la seguridad del navegador para hacer la web aún más robusta, y agilizar el trabajo cuando una herramienta externa envía varias órdenes juntas en un solo paquete.

### Base de Datos y Privacidad

#### IMP-02 — Migrar aceptación y sincronización de compañeros a RPCs atómicas `SECURITY DEFINER`
- **Archivos:** `lib/companions.ts`, `components/tracker/hooks/use-record-mutations.ts`, nueva migración SQL.
- **Versión técnica:** Encapsular la aceptación (`accept_trip_invitation`) y la sincronización mutua (`sync_trip_companions`) en funciones PostgreSQL transaccionales `SECURITY DEFINER`. Elimina escrituras parciales, errores RLS de upsert con `040`/`043` y viajes de red N+1.
- **Versión no técnica:** Hacer que aceptar un viaje compartido o añadir compañeros sea una acción de «todo o nada» dentro del servidor: o se completa entero y bien, o no se toca nada. Así nunca quedan viajes a medias ni se pierden invitaciones.

#### IMP-03 — Cambiar `share_notes` de bloqueo por fila a privacidad a nivel de columna
- **Archivos:** `supabase/migrations/040_security_hardening_qa.sql`, `041_qa_fixes_rls_is_test.sql`, `lib/profile-server.ts`.
- **Versión técnica:** Mantener legibles las filas de `ascents` y `experience_records` cuando `share_notes = false` y enmascarar únicamente la columna `notes` (mediante vista con `security_barrier`/RPC o tabla/política dedicada), alineando por completo el cliente con `profile-server.ts`.
- **Versión no técnica:** Hacer que «Mostrar mis notas» haga exactamente lo que dice su nombre: ocultar solo el texto de tus notas privadas mientras tus países, picos y experiencias siguen visibles en tu mapa si tu perfil es público.

#### IMP-04 — Ordenar queries del Feed por `achieved_on DESC` y filtrar `1900-01-01` en SQL
- **Archivos:** `lib/feed-fetcher.ts:41-86`, nueva migración SQL (índice parcial).
- **Versión técnica:** Actualmente `ascQuery` y `expQuery` piden `limit(200)` ordenados por `created_at DESC` y descartan en JS las filas `1900-01-01`. Registrar viajes antiguos empuja los recientes fuera de la ventana de 200 filas. Ordenar por `achieved_on DESC, created_at DESC` con `achieved_on > '1900-01-01'` en SQL e índice parcial mejora exactitud y reduce escaneo.
- **Versión no técnica:** Si hoy te pones a rellenar viajes antiguos de hace años, ya no desplazarán a tus viajes recientes fuera de la lista de novedades, y el feed cargará de forma más eficiente.

#### IMP-10 — Validar `ascents.summit_id` contra catálogo canónico en BD y convertir buscadores en comboboxes ARIA
- **Archivos:** nueva migración SQL (`037:221-235` / check/allowlist), `components/map-search.tsx`, `components/location-search.tsx`.
- **Versión técnica:** `get_user_ranking` cuenta cualquier `summit_id` que cumpla `NOT LIKE 'country-%'`, permitiendo que cadenas arbitrarias inflen los contadores más allá de 47/196. Validar `summit_id` contra el catálogo canónico blinda el ranking. En frontend, convertir `MapSearchControl` y `LocationSearch` a comboboxes ARIA (`role="combobox"`, `role="listbox"`, `<button>`, navegación con flechas) y añadir timeout de llegada si el mapa ya está en los límites objetivo.
- **Versión no técnica:** Proteger el ranking para que nadie pueda inflar su número de cumbres con nombres inventados, y hacer que los buscadores de lugares y del mapa funcionen cómodamente con teclado y lectores de pantalla.

### Estado Frontend y UX

#### IMP-09 — Deduplicación basada en `Promise` y cancelación sistemática de peticiones asíncronas
- **Archivos:** `components/feed-tab.tsx`, `components/tracker/hooks/use-tracker-data.ts`, `components/summit-tracker.tsx`, `components/inbox-modal.tsx`, `components/upload-queue-context.tsx`, `lib/social-cache.ts`, `components/tracker/hooks/use-record-mutations.ts`.
- **Versión técnica:** Sustituir `isFetchingFeed` por una promesa compartida en vuelo (como `fetchRankingDedup`), usar `loadedTargetId` en estado en `useTrackerData`, añadir `updated_at` / hash FNV-1a a `computeRecordsFingerprint`, añadir guardas de cancelación/`sessionGenRef` en flujos asíncronos, comprobar `.error` en `preloadSocialConnections`, usar rollbacks funcionales en `useRecordMutations`, limpiar `listFilter` al cambiar de modo y ordenar sub-ítems en `TrackerInfoPanel`.
- **Versión no técnica:** Hacer que la app coordine mucho mejor las cargas en segundo plano para que no se pise a sí misma cuando cambias rápido de pestaña, cierras sesión o editas cosas con conexión lenta. Resultado: menos pantallas atascadas y datos siempre al día.

### Mapas, Rendimiento y Accesibilidad

#### IMP-07 — Selector de múltiples experiencias co-localizadas en zoom máximo y eliminar doble layout en `FitWorld`
- **Archivos:** `components/world-map.tsx`, `components/collective-map.tsx`, `lib/leaflet-bounds.ts:113-141`.
- **Versión técnica:** Alinear `maxClusterZoom` con `map.getMaxZoom()` (o elevar `maxZoom` a `14-15`) y mostrar un popover con la lista de experiencias cuando 2+ registros compartan coordenadas en zoom máximo en lugar de abrir solo `cluster.records[0]`. En `FitWorld`, calcular `targetZoom`/`targetLat` directamente y llamar a `map.setView` una sola vez en vez de `fitBounds` seguido inmediatamente de `setView`.
- **Versión no técnica:** Cuando varias experiencias estén en el mismo punto exacto del mapa, al pulsar te saldrá una pequeña lista para elegir cuál abrir; además, el mapa del mundo se ajustará de un solo golpe al abrirse en lugar de reubicarse dos veces seguidas.

#### IMP-08 — Optimizar `ModalFocusTrap` con filtrado y `requestAnimationFrame` + consolidar `useScrollLock`
- **Archivos:** `components/shared/modal-focus-trap.tsx`, `components/app-tabs-shell.tsx`, `components/auth-dialog.tsx`, `components/profile-settings.tsx`, `components/feed/feed-item-card.tsx`, `components/photo-lightbox.tsx`.
- **Versión técnica:** Ignorar mutaciones `style`/`class` salvo en nodos `[role="dialog"][aria-modal="true"]` (o ancestros/descendientes), agrupar actualizaciones con `requestAnimationFrame`, contar solo diálogos visibles, reemplazar el `resetScrollLock()` incondicional de `AppTabsShell` por una comprobación tras un tick de si siguen montados modales, y migrar `AuthDialog`, `ProfileSettings`, `FeedItemCard` y `PhotoLightbox` a `useScrollLock`.
- **Versión no técnica:** Liberar trabajo innecesario para que mover el mapa y hacer zoom en fotos vaya más suave en móviles, y unificar el control de las ventanas emergentes para que la página de fondo nunca se desplace cuando no debe.
