# Traspaso: de MVP local a versión desplegada

Estado al pausar la sesión en la nube (diciembre 2026). La siguiente sesión corre en la Mac, que tiene credenciales de AWS.

## Qué hay

| Parte | Estado | Verificación |
| --- | --- | --- |
| Núcleo `src/core` (rd-0.3.0) | Listo | `npx tsc && npm test` pasan |
| IA `src/ai` | Lista: fácil, medio y difícil, con 4 personalidades | Arnés: 30 partidas en medio, Rojo 57% / Azul 43%, 0.9 extremidades por partida, ~420 ms por decisión |
| Servidor `server/` (SAM) | Código listo; **nunca desplegado** | `cd server && npm test` (8/8), `npx tsc -p .` |
| Cliente `src/client` | Modos Práctica (vs IA), Local y Replays. Ver «Estado del cliente» | `npx vite build`; Playwright a 390×844 |
| Modo Online en el cliente | **No implementado** | — |

## Lo que falta para la versión completa

1. **Conectar el modo Online del cliente.** El contrato está en `server/README.md`, sección «What the web client must do»:
   - `VITE_ONLINE_API`
   - token en `localStorage`
   - corrección de reloj
   - borradores con debounce
   - comparar el hash y resincronizar
   - cambio de lado en la revancha

   Reusa `resolveTurn` y `hashMatch` de `src/core/sim.ts`.
2. **Desplegar el backend**, desde la Mac:
   ```sh
   cd server
   npm ci
   sam validate --lint
   npm run build            # sam build con el esbuild de esta carpeta
   sam deploy --guided      # stack ragdojo-online; elige la región más cercana a ustedes
   ```
   - `AllowedOrigin` debe ser el origen exacto del cliente, sin barra final; por ejemplo `https://davidcs9.github.io`.
   - El output `ApiUrl` es lo que se pone en `VITE_ONLINE_API`.
3. **Hospedar el cliente.** El template de SAM no lo incluye. Hay dos opciones:
   - **GitHub Pages**: `vite.config.ts` ya usa `base: './'`. Construye con `VITE_ONLINE_API=<ApiUrl> npx vite build` y publica `dist/`.
   - **S3 + CloudFront**: agregarlo al template.
4. **Probar en teléfonos reales**, sobre todo Safari en iOS. Hasta ahora solo se probó Chromium. Tres cosas que revisar:
   - Determinismo entre navegadores. Compara el hash de un replay en los dos teléfonos; si difiere, el Online se desincroniza.
   - Latencia de la ronda en Online.
   - Tamaño de la descarga: ~3.5 MB, 1.3 MB comprimido, casi todo es el WASM de Rapier.

## Estado del cliente

- **Hecho:**
  - Práctica vs IA, con primer turno guiado y tips.
  - Local en un teléfono, con cortina entre jugadores; Azul planea en vista espejo.
  - Fantasma en un Web Worker, con respaldo en el hilo principal.
  - Animación con hit-stop, temblor y zoom, que se desactivan con `prefers-reduced-motion`.
  - Fin de round con cámara lenta y fin de partida con Revancha.
  - Replays con código base64url `{v, seed, moves, h}`, verificados contra el hash de cada turno. También abren desde el enlace `#replay=CODE`.
- **Verificado:** con Playwright a 390×844 se jugó una partida completa de Práctica, un turno Local y la ida y vuelta de un código de replay, sin errores en consola.
- **Pendiente:**
  - Exportar clips de video. El mock lo tenía; hoy se reemplaza con el código de replay.
  - El control por arrastre (experimento de la fase 1).
  - La tensión del agarre durante la animación: los frames no guardan la fuerza en cada paso, así que hace falta un cambio en el núcleo.
  - Detalle visual: en la pantalla final, el texto flotante del último golpe (p. ej. «¡ARRANCADA!») queda encimado bajo el título.
  - El umbral de «golpe grande» (25 puntos o desmembramiento) es provisional.

## Notas

- El despliegue en AWS y cualquier cosa pública requieren la aprobación explícita del usuario (AGENTS.md).
- Cualquier cambio en `src/core/params.ts` o en la física exige subir `RULES_VERSION`. Los replays y las salas Online guardan la versión de reglas.
- Para medir el balance: `npm run harness -- 30 medio`.
- El mock visual aprobado es el artifact de diseño «Ragdojo», que no está en el repo.
