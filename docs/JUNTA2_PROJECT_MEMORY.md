# Memoria técnica del proyecto Junta2

> Documento de contexto para asistentes, desarrolladores, QA y diseño. Se basa en el estado verificable del repositorio `Rudeos833662416/Junte-app`, rama `master`, commit `9d43fd2` (`origin/master`), revisado el 2026-12-01.
>
> **Fuente de verdad:** el código ejecutable, `package.json`, `app.config.ts`, `eas.json`, los tipos generados en `lib/database.types.ts` y las migraciones de `supabase/migrations/`. Los documentos históricos pueden describir una versión anterior.

## 1. Qué es Junta2

Junta2 es una aplicación social móvil para coordinar salidas, compartir actividad con amistades, hacer check-in en locales, publicar Estados temporales, conversar por chat y descubrir eventos y locales administrados. Su identidad de producto es: **“Tus panas, tu plan, tu junte”**.

La aplicación no depende de Google Places para los pines administrados del mapa. Los locales propios se guardan en `public.venues` y sus coordenadas son las que determinan la posición del pin. Los check-ins de usuarios no deben crear locales automáticos: los registros `source = 'device'` no se muestran como pines administrados.

## 2. Stack tecnológico verificado

### Aplicación

- Expo SDK 54.
- React Native 0.81.5.
- React 19.1.
- TypeScript 5.9 en modo estricto mediante `tsc --noEmit`.
- Expo Router 6 con rutas tipadas.
- NativeWind 4 y Tailwind CSS 3 para estilos.
- React Native Reanimated 4, Gesture Handler, Safe Area Context y React Native SVG.
- `expo-image` para imágenes con caché de disco/memoria.
- `expo-video` para reproducción de vídeo.
- `expo-audio` para notas de voz y audio.
- `react-native-maps` para mapas nativos.
- `expo-location` para ubicación en primer plano.
- `expo-camera` y `react-native-qrcode-svg` para QR.
- `@tanstack/react-query` y tRPC están configurados para consultas/servicios auxiliares.
- Vitest para pruebas unitarias y de contratos.
- pnpm como gestor principal.

### Backend y servicios

- Supabase PostgreSQL para datos, RLS, RPC y Realtime.
- Supabase Auth para correo/contraseña, Google OAuth y sesiones persistentes.
- Supabase Storage para perfiles, Estados, chat multimedia, audio, publicaciones oficiales y collage de inicio.
- Supabase Edge Functions para notificaciones y acciones originadas desde notificaciones.
- Expo Push Service y FCM para entrega push.
- `pg_net` para despacho inmediato y `pg_cron`/outbox como fallback y reintento.
- OpenStreetMap para consultas de lugares auxiliares.
- Google Maps API/Google Services para la integración nativa de mapas Android cuando la clave está configurada.

## 3. Identidad de la aplicación y compilación

- Nombre visible: `Junta2`.
- Slug Expo: `junte-app`.
- Paquete Android: `app.junta2`.
- Bundle ID iOS derivado: `app.junta2`.
- Scheme/deep link: `socialsip://`.
- Owner Expo: `jesusjunteapps-team`.
- EAS project ID: `a595b360-16d9-40e4-9df4-7a3630257f39`.
- Supabase project ref: `cymhbwgxmezrwofkbdqz`.
- New Architecture activada.
- Arquitecturas Android configuradas: `arm64-v8a` y `x86_64`.
- `minSdkVersion`: 24.
- Orientación: portrait.
- Interfaz: automática, compatible con claro/oscuro.

### Perfiles EAS

- `preview`: distribución interna y **APK Android instalable**; no es AAB.
- `preview` iOS: simulador habilitado.
- `production`: perfil de producción por defecto.
- `production-apk`: producción con distribución interna y APK Android.

El último APK preview verificado corresponde al build `dfda896e-6f7b-4a7f-af1e-cda23d5309b5`:

`https://expo.dev/accounts/jesusjunteapps-team/projects/junte-app/builds/dfda896e-6f7b-4a7f-af1e-cda23d5309b5`

## 4. Navegación vigente

La navegación actual se encuentra en `app/(tabs)/_layout.tsx` y muestra estas secciones principales:

1. **Inicio** — `app/(tabs)/index.tsx`.
2. **Amigos** — `app/(tabs)/friends.tsx`.
3. **Mapa** — `app/(tabs)/map.tsx`.
4. **Actividad** — `app/(tabs)/activity.tsx`.
5. **Eventos** — `app/(tabs)/events.tsx`.
6. **Perfil** — `app/(tabs)/profile.tsx`.

También existen rutas secundarias:

- Login: `app/login.tsx`.
- Callback OAuth: `app/oauth/callback.tsx`.
- Callback Auth: `app/auth/callback.tsx`.
- Chat individual: `app/chat/[id].tsx`.
- Bandeja de mensajes: `app/messages/index.tsx`.
- Visor/compositor de Estados: `app/(tabs)/stories.tsx`, oculto de la barra principal.
- Perfil público: `app/profile/[id].tsx`.
- Escáner QR: `app/scan-qr.tsx`.
- Administración de locales: `app/admin/venues.tsx` y `app/admin/venues-impl.tsx`.
- Laboratorio de tema: `app/dev/theme-lab.tsx`.

`CURRENT_FEATURES.md` conserva descripciones históricas y afirma una navegación distinta en algunos puntos. Para cambios nuevos debe tomarse el código actual como autoridad.

## 5. Arranque, autenticación y sesión

`app/_layout.tsx` monta los proveedores globales:

- `ThemeProvider`.
- `SafeAreaProvider`.
- `GestureHandlerRootView`.
- `QueryClientProvider`.
- Cliente tRPC.
- `AppRefreshProvider`.
- `StoryUploadQueueProvider`.
- `StartupErrorBoundary`.

`AuthGate` observa `useAuth()`, conserva la sesión mediante Supabase Auth/AsyncStorage y redirige a `/login` si no hay usuario. Si existe sesión y el usuario está en login, redirige a las pestañas. El splash se retiene durante la carga inicial y tiene fallback de seguridad para evitar una pantalla bloqueada.

El callback PKCE se procesa en `lib/supabase.ts` mediante `completeSupabaseAuthUrl()`. La app utiliza `persistSession`, `autoRefreshToken` y almacenamiento local nativo/web según plataforma.

## 6. Modelo de datos principal en Supabase

Los contratos tipados están en `lib/database.types.ts`. Las entidades principales son:

- `profiles`: identidad, avatar, portada, bio, privacidad y preferencias.
- `public_profiles`: vista restringida para búsqueda/perfiles públicos.
- `friendships`: solicitudes, aceptaciones, rechazos y controles de amistad.
- `close_friends`: amistades cercanas.
- `profile_locations`: ubicación aproximada para descubrimiento, con privacidad.
- `venues`: locales/pines administrados, coordenadas, categoría, estado, rating, contactos y metadatos de mapa.
- `checkins`: check-in activo/finalizado, local, visibilidad, TTL y listas de exclusión/inclusión.
- `stories`: Estados de imagen, vídeo o texto, expiración, visibilidad, privacidad, música y recorte de vídeo.
- `story_views`: personas que vieron un Estado.
- `story_reactions`: reacciones a Estados.
- `direct_messages`: mensajes de texto, reacciones a Estados, respuestas, audio, multimedia, ubicación, edición, eliminación y reacciones.
- `activities`: actividad dirigida a un destinatario: check-in, solicitud, mensaje, reacciones, historias, eventos y comentarios.
- `official_posts`: publicaciones oficiales del feed de Eventos.
- `official_post_likes`, `official_post_comments`, `official_post_comment_reactions` y `official_post_shares`.
- `push_tokens`: tokens Expo/FCM por instalación.
- `notification_outbox`, `activity_push_deliveries` y `notification_action_tokens`: despacho, deduplicación, leases y acciones push.
- `home_collage_images` y `home_collage_settings`: collage administrable de Inicio.
- Tablas auxiliares de limpieza de Storage y configuraciones de privacidad.

Todas las operaciones sensibles dependen de RLS y de las políticas de las migraciones. No poner claves `service_role` dentro de la aplicación móvil.

## 7. Inicio y collage

`app/(tabs)/index.tsx` muestra el inicio social: check-in/Brindis, actividad reciente, amigos con actividad y contenido del collage. `components/home-collage.tsx` consume imágenes publicadas desde Supabase y aplica la configuración administrable de tema, orden, opacidad, iluminación, velocidad y transición. `components/home-collage-admin.tsx` permite gestionar esos recursos para usuarios administradores.

Las imágenes se precargan de forma acotada y se evita repetir `Image.prefetch` sobre las mismas URLs durante la sesión. Los elementos eliminados deben invalidarse para que no reaparezcan desde cachés antiguas.

## 8. Amigos, solicitudes y descubrimiento

`app/(tabs)/friends.tsx` concentra:

- Amigos aceptados.
- Solicitudes entrantes con aceptar/rechazar/bloquear.
- Chat y acceso a la bandeja.
- Estados de amistades.
- Búsqueda y perfiles públicos.
- Personas cercanas mediante ubicación aproximada.
- Amigos cercanos.
- Acceso a QR y escáner.
- Apertura del visor de Estados desde grupos precargados.

Los rechazos pueden permitir una nueva solicitud posteriormente, salvo que exista bloqueo. El bloqueo se protege en servidor mediante las migraciones de controles de amistad y guardas RLS/triggers.

## 9. Mapa, locales y zonas calientes

`components/social-map-screen.tsx`, `components/native-map.android.tsx`, `components/native-map.ios.tsx` y `components/native-map.tsx` implementan el mapa por plataforma.

- Los locales administrados vienen de `public.venues`.
- Sus coordenadas se usan directamente para posicionar los pines.
- Los check-ins de amigos se consumen mediante `lib/friend-checkins.ts` y la RPC `get_map_activity()`.
- Los locales `source = 'device'` se excluyen de pines administrados.
- `components/brindis-map-marker-icon.tsx` encapsula el marcador de Brindis con carga nativa Android, `fadeDuration={0}` y control de `tracksViewChanges`.
- `lib/map-hotspots.ts` contiene la lógica pura y testeable.
- Radio de zona caliente: **25 metros**.
- Mínimo: **3 personas**, equivalente a más de 2.
- Los marcadores muy cercanos se separan visualmente sin cambiar sus coordenadas verdaderas, conservadas en `trueLatitude`/`trueLongitude`.
- El primer toque debe mostrar el nombre/tarjeta correspondiente sin exigir varios toques.
- El mapa permite enfocar un local desde deep links con `focusVenueId` cuando el destino lo proporciona.

La migración versionada es `0072_map_hot_zone_25m.sql`; en producción la migración equivalente fue aplicada con el nombre remoto `map_hot_zone_25m_0071` durante la sincronización previa.

## 10. Estados

`app/(tabs)/stories.tsx` implementa una experiencia tipo Estados:

- Imagen, vídeo y Estado de solo texto.
- Composición previa con audio.
- Recorte `Inicio/Fin` de vídeo y persistencia de `trim_start_sec`/`trim_end_sec`.
- Silenciar/activar audio en el visor.
- Expiración de 24 horas.
- Audiencia/privacidad: amigos, amigos cercanos, público y exclusiones/inclusiones.
- Agrupación por usuario y anillo segmentado.
- Separación entre Estados recientes no vistos y vistos.
- Precarga acotada de imágenes y vídeos.
- Caché compartida mediante `lib/stories-store.ts` para apertura rápida desde Amigos.
- Visor de pantalla completa con avance, retroceso, pausa al mantener pulsado, pausa al escribir o abrir “Visto por” y cierre con gesto/botón atrás.
- Reacciones rápidas.
- Respuestas privadas al Estado mediante `direct_messages` con `story_id`/`kind`.
- Conteo y lista de vistas.
- Borrado del propio Estado.

Las subidas pasan por `lib/story-upload-processor.ts`, `lib/story-upload-queue.tsx`, `lib/media-upload.ts` y el editor `components/story-video-editor.tsx`.

## 11. Chat local-first

La bandeja está en `app/messages/index.tsx`; la conversación individual está en `app/chat/[id].tsx`.

`lib/chat-store.ts` mantiene:

- Bandeja cacheada.
- Últimos mensajes por conversación.
- Borradores por contacto.
- Hidratación desde AsyncStorage aislada por usuario.
- Límite de mensajes cacheados.
- Reconciliación optimista por `id` y `client_message_id`.
- Agrupación visual por remitente/ventana de dos minutos.
- Separadores HOY/AYER.

El chat soporta o tiene contratos para:

- Texto optimista con reintento.
- Realtime acotado a la conversación.
- Paginación hacia atrás.
- `read_at` y checks de lectura.
- Edición, eliminación y reacciones.
- Swipe-to-reply y contexto de mensajes/Estados.
- Audio/notas de voz con cancelación y caché de URLs firmadas.
- Cámara rápida y multimedia.
- Editor de vídeo antes de enviar.
- Ubicación/local.
- Visor multimedia en `components/chat-media-viewer.tsx`.
- Acciones de mensaje en `components/chat-message-actions.tsx`.
- Cámara rápida en `components/chat-quick-camera.tsx`.
- Burbuja deslizable en `components/swipeable-message-bubble.tsx`.

Reglas de salida: limpiar `activeChatPeerId`, cancelar suscripciones y no usar `removeClippedSubviews` en `FlatList` invertida Android.

## 12. Eventos y publicaciones oficiales

`app/(tabs)/events.tsx` monta `components/events-screen.tsx`. El feed usa `official_posts` y sus tablas auxiliares de likes, comentarios, respuestas, reacciones y shares.

`lib/events-admin.ts` y las rutas de administración permiten:

- Crear/editar/eliminar publicaciones oficiales.
- Administrar locales.
- Subir imágenes con compresión compartida.
- Borrar varios locales sin tocar registros `source = 'device'`.
- Gestionar metadatos de categoría, horario, rating, promoción y contactos.

Las respuestas a comentarios validan UUIDs y reconcilian IDs optimistas para no crear duplicados.

## 13. Perfil y caché de avatares

`app/(tabs)/profile.tsx` permite editar identidad, bio, avatar, portada, privacidad, ubicación compartida, descubrimiento cercano y cierre de sesión. La subida de avatar/portada comprime antes de subir y elimina la versión anterior después de guardar correctamente.

`lib/avatar-cache.ts` centraliza la representación de avatares con `expo-image`, caché de memoria/disco y fallback. Se usa en Amigos, Actividad, Chat, Estados, Perfil y otras listas para evitar parpadeos y descargas repetidas.

`lib/signed-url-cache.ts` mantiene URLs firmadas con claves estables y renovación anticipada. `lib/video-cache.ts` deriva claves locales estables desde `bucket:path` o URLs sin tokens variables, evitando duplicados al rotar una firma temporal.

## 14. Notificaciones push: flujo completo

La lógica push del cliente está en `lib/push-notifications.ts`; el enrutamiento está en `lib/notification-routing.ts`.

1. El usuario inicia sesión en un dispositivo físico.
2. Se solicita permiso nativo.
3. Se crean los canales Android de actividad y mensajes directos con prioridad alta.
4. Se registran categorías y acciones: reacciones, aceptar/rechazar solicitud, responder, marcar como leído y respuestas rápidas de Brindis.
5. Se obtiene token Expo y, cuando está disponible, token FCM.
6. Se guarda una fila por instalación en `public.push_tokens`.
7. Una acción social crea una fila en `public.activities`.
8. Un trigger la encola en `public.notification_outbox` y usa `pg_net` para llamar a `notify-activity`.
9. `notify-activity` consulta actor/tokens, deduplica mediante `activity_push_deliveries`, entrega por Expo/FCM y elimina tokens inválidos.
10. `pg_cron` procesa la outbox como fallback con reintentos.
11. `notification-action` procesa aceptar, rechazar, responder, marcar leído y acciones rápidas con leases/tokens.
12. Al tocar la alerta, `routeForNotification()` lleva al chat, perfil, evento, Estado, mapa o actividad apropiados.

Se suprimen banners, sonido y badge si el usuario ya está dentro del chat o Estado correspondiente. Las respuestas push usan `client_message_id` para evitar duplicados.

Estado documentado de Edge Functions en la documentación operativa: `notify-activity` versión 55 y `notification-action` versión 12. Verificar en Supabase antes de afirmar una versión nueva.

**Regla crítica:** no modificar payloads, triggers, deduplicación ni canales push al trabajar en caché, interfaz o multimedia salvo solicitud explícita.

## 15. Sincronización, offline y rendimiento

Piezas transversales:

- `lib/network-state.ts`: conectividad.
- `lib/realtime-manager.ts`: ciclo de vida y debounce de canales.
- `lib/sync-store.ts`: sincronización local por usuario/entidad.
- `lib/mutation-queue.ts`: mutaciones pendientes y reintentos.
- `lib/app-refresh.tsx`: refresco manual y al volver de background; no usar un refresco global agresivo cada 20 segundos.
- `lib/avatar-cache.ts`, `lib/video-cache.ts` y `lib/signed-url-cache.ts`: reducción de egress y parpadeos.

Principios operativos:

- Actualizar deltas, no recargar listas completas por cada like o mensaje.
- Debounce para ráfagas Realtime.
- Paginación para listas grandes y mensajes antiguos.
- Limitar precarga de imágenes y vídeos.
- Cancelar timers, listeners, reproductores y canales al desmontar.
- Mantener contenido cacheado visible durante fallos de red.
- Separar claramente error recuperable, estado vacío y carga inicial.

## 16. Migraciones y estado backend

El repositorio contiene migraciones numeradas hasta `0072_map_hot_zone_25m.sql`. Cubren, entre otros:

- Esquema social inicial, perfiles, locales, check-ins y Estados.
- Privacidad, amistades, bloqueos y descubrimiento.
- Reacciones/vistas de Estados.
- Push tokens, outbox, acciones y deduplicación.
- Eventos oficiales y comentarios.
- Collage y metadatos de locales.
- Chat, audio, multimedia, respuestas, ubicación y vídeo.
- Audiencia global de historias.
- Zona caliente de mapa a 25 m y exclusión de locales de dispositivo.

No asumir que un archivo SQL histórico está aplicado solo porque existe localmente. Para cambios backend, verificar la migración remota o la función activa directamente en el proyecto `cymhbwgxmezrwofkbdqz`.

## 17. Comandos de trabajo y validación

Desde `/home/ubuntu/Junte-app`:

```bash
pnpm install
pnpm check          # TypeScript
pnpm lint           # Expo ESLint
pnpm test           # Vitest
pnpm dev            # servidor + Metro web según scripts
pnpm android        # build/ejecución Android local
pnpm ios            # build/ejecución iOS local
```

Para la prueba externa opcional de Expo:

```bash
RUN_EXPO_TOKEN_TEST=1 EXPO_TOKEN="$EXPO_TOKEN" pnpm test
```

La prueba externa se omite por defecto si no hay token válido; nunca debe imprimir secretos.

Antes de entregar una modificación:

```bash
git status -s
git log -1 --oneline origin/master
pnpm check
pnpm lint
pnpm test
git diff --check
```

## 18. Reglas permanentes de Junta2

- No afirmar que un cambio está completado si solo está en el disco local.
- Para cambios de código completados: commit, `git push origin master` y verificación de `git log -1 --oneline origin/master`.
- Para cambios Supabase completados: aplicar migración o desplegar función y verificar producción.
- No lanzar EAS Build sin autorización explícita en el turno correspondiente.
- No crear locales automáticos en check-in; usar pines administrados y la coincidencia espacial definida.
- No tocar notificaciones push al trabajar en otras áreas.
- No añadir filtros de contenido/moderación no solicitados.
- Deduplicar notificaciones y mutaciones.
- Suprimir banners si el usuario ya ve el chat o Estado correspondiente.
- Mantener caché local aislada por usuario.
- Limpiar `activeChatPeerId`, canales, listeners, timers y reproductores al salir.

## 19. Riesgos y puntos que requieren verificación manual

- Probar en dispositivo Android físico: permiso push, token en `push_tokens`, heads-up del canal de chat y acciones desde la bandeja.
- Probar iOS en build nativa; web/simulador no valida push nativo.
- Validar con tres brindis dentro de 25 m, dos brindis sin zona caliente y locales `source = 'device'` excluidos.
- Verificar primer toque en pins, separación de marcadores superpuestos y tarjeta correcta.
- Probar vídeo recortado, audio mute/unmute, pausa del visor y cierre con botón atrás.
- Probar chat offline, reintento, `client_message_id`, audio, ubicación, multimedia y lectura Realtime.
- Vigilar Supabase Egress, Storage, Realtime, Edge Functions y tamaño del caché después de pruebas multiusuario.
- Revisar las advertencias lint históricas antes de una release completamente limpia.

## 20. Estado verificado de este documento

- Repositorio: `Rudeos833662416/Junte-app`.
- Rama: `master`.
- Commit remoto verificado: `9d43fd2`.
- Árbol al momento de elaborar la memoria: limpio antes de crear este documento.
- Este documento es una memoria nueva y todavía debe revisarse antes de incorporarse a `origin/master`.
