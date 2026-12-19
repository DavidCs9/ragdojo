# Ragdojo — Spec del juego

17 de diciembre de 2026 · David

Ragdojo es un Toribash lite: un arcade de peleas por turnos con muñecos de física, más sencillo, más divertido y más moderno, que se juega en el navegador del teléfono. En cada turno los jugadores deciden qué hace cada articulación y la física resuelve el resultado; pierde el round quien toque el piso con algo que no sean antebrazos o piernas, quien salga del tatami o quien pierda una pierna entera. Es un juego personal: primero tiene que ser divertido, y además es un lugar para enfrentar personas contra agentes de IA.

## Visión y metas

**North star: Toribash lite.** Todo lo que hace especial a Toribash (controlar cada articulación y dejar que la física decida), sin su curva de aprendizaje ni su interfaz de 2006: arcade, inmediato y hecho para el teléfono. Ante cualquier duda de alcance, la pregunta es si acerca o aleja a ese juego.

Ragdojo busca que una pelea típica de 1.5 a 3 minutos entre dos personas, o entre una persona y una IA, produzca momentos absurdos que dan ganas de compartir.

**Metas**

- **Divertido en 30 segundos:** alguien que nunca lo ha jugado entiende las reglas y hace su primer turno sin tutorial largo.
- **Jugable entre personas en cualquier lugar:** dos teléfonos, un link o código de sala, sin instalar nada ni crear cuenta.
- **Rivales de IA con carácter:** cualquier agente (búsqueda, aprendizaje por refuerzo, LLM) puede jugar con la misma interfaz que una persona, y enfrentarlo es divertido.
- **Momentos compartibles:** cada pelea deja un clip corto en video del momento decisivo, listo para mandar por chat, y un replay que otra persona puede ver tal cual ocurrió.

**Alcance de v1:** las fases F0 a F2 del roadmap (núcleo, juego local con replays y rival de búsqueda, online con clips y emotes).

**No metas (por ahora)**

- Física 3D. Los gráficos sí son 3D; ver "Dimensión y cámara".
- Matchmaking con desconocidos, rankings públicos o monetización.
- Peleas de más de dos luchadores.

**Cómo sabemos que funciona**

Es un juego personal: no hay metas de retención ni de crecimiento. Estas señales sirven para saber si las peleas son divertidas y parejas. En F1 se registran en el dispositivo; desde F2, también en el servidor.

| Señal | Meta inicial | Cómo se mide |
| --- | --- | --- |
| Turnos por round | Mediana de 3 a 5 | Todas las partidas |
| Duración típica de una partida online | 1.5 a 3 minutos (mediana) | Partidas online terminadas |
| Partidas que se deciden en el tercer round | ≥ 30% | Todas las partidas |
| Forma de ganar los rounds (caída, salida, KO, puntos) | Ninguna por encima del 70% | Todas las partidas |
| Aperturas dominantes | Para cada par de guardias, la IA de búsqueda no encuentra una jugada de primer turno que gane más del 60% contra un conjunto fijo de respuestas | Arnés IA contra IA |
| Victorias de Rojo vs. Azul | 50% ± 5 | Arnés IA contra IA, con la misma IA en ambos lados |
| Extremidades arrancadas por partida | Alrededor de 1 | Todas las partidas |

Los datos de partidas se registran de forma anónima, sin cuentas ni datos personales.

## Pilares de diseño

Cuando haya que decidir entre dos opciones, gana la que respete mejor estos pilares, en este orden.

1. **La física es la protagonista.** El juego no tiene animaciones predefinidas ni golpes con daño fijo: todo lo que pasa sale de la simulación. Lo gracioso y lo épico vienen de ahí.
2. **Perder da ganas de revancha.** Partidas cortas, rounds que permiten remontar y una revancha a un toque. Caerse debe dar risa, no frustración.
3. **Decisiones simples, consecuencias complejas.** Cada turno es un ajuste de pocas articulaciones; la profundidad nace de combinarlas.
4. **Móvil primero.** Todo se puede jugar con el pulgar en una pantalla de teléfono vertical.
5. **Justo y verificable.** Las mismas entradas producen siempre el mismo resultado dentro de una versión de reglas, y ningún lado tiene ventaja. Nadie ve la jugada del rival antes de comprometer la suya.
6. **Personas y agentes juegan igual.** Un agente ve y hace lo mismo que una persona: la misma observación y las mismas acciones.

## Glosario

| Término | Significado |
| --- | --- |
| Partida | Mejor de 3 rounds entre Rojo y Azul |
| Round | Secuencia de hasta 6 turnos que termina en caída, salida, KO, puntos o un turno de muerte súbita |
| Guardia | Pose inicial de un round; hay 4 variantes (ver "El luchador") |
| Tobillo | Unión pasiva tipo resorte entre pierna y pie que mantiene el pie plano; no se controla |
| Turno | Ciclo planear → comprometer → revelar → resolver; simula 1 s de física |
| Paso | Unidad fija de simulación: 1/60 s. Un turno tiene 60 pasos y los eventos se reportan por paso |
| Subpaso | División interna de un paso para estabilidad: 2 por paso (120 Hz efectivos) |
| Estado de articulación | Contraer, extender, mantener o relajar |
| Fantasma | Predicción de la propia pose al final del turno, suponiendo que el rival repite sus estados actuales |
| Comprometer | Confirmar la jugada del turno; después ya no se puede cambiar |
| Golpe | Contacto que empieza entre piezas de luchadores distintos con velocidad relativa normal mayor a un umbral. Un contacto que ya existía al final del turno anterior no empieza de nuevo |
| Muslo / Pierna | Muslo: de la cadera a la rodilla. Pierna: de la rodilla al pie, incluido el pie. "Pierna entera" es muslo más pierna |
| Zona de rodilla | Los últimos 10 cm del muslo junto a la rodilla; cuenta como pierna para las reglas de caída |
| Extremidad separada | Pieza arrancada; deja de contar para todas las reglas (no causa caída ni salida y no anota golpes) |
| Orilla | Borde del tatami; tocar el piso más allá cuenta como salida |
| Hash de estado | Huella del estado serializado al final de cada turno, para verificar que dos simulaciones coinciden |

## Gameplay

Una partida enfrenta a dos luchadores, Rojo y Azul, sobre un tatami con orillas. Se juega al mejor de 3 rounds; cada round se juega en turnos simultáneos hasta que alguien pierde o se acaban los turnos.

**Lo que el jugador necesita saber** (cabe en la pantalla de la primera partida; el resto es detalle para implementar):

1. Cada turno cambias lo que quieras de tu muñeco; lo demás se queda igual.
2. No toques el piso con algo que no sean manos, antebrazos o piernas, y no te salgas del tatami.
3. Desde el tercer turno, el tatami se hace más chico.
4. Golpear da puntos; si nadie cae, ganan los puntos.
5. Con las manos puedes agarrar al rival hasta que lo sueltes o se zafe.

### Estructura de la partida

- **Rounds:** gana la partida quien gane 2 rounds. Cada round empieza con los dos luchadores de pie, con todas sus extremidades, puntos en cero y a distancia de contacto (con 5 a 15 cm de holgura entre las piezas más cercanas), para que el primer turno ya pueda conectar sin empezar encimados. Cada luchador recibe una guardia al azar (pueden ser distintas) y la distancia también se sortea, con una semilla guardada en el estado: no hay una apertura que sirva siempre y todo sigue siendo determinista. Un round dura como máximo 6 turnos más la muerte súbita.
- **Duración:** en Online un turno dura como máximo 12 s de planeación + 1 s de revelación + 1 s de física + 1 s de transición, unos 15 s; con planeación típica de 6 s, unos 9 s. Si los rounds terminan en 3 a 5 turnos y cada final de round suma 5 s de repetición, una partida típica de 2 o 3 rounds dura 1.5 a 3 minutos. El peor caso (3 rounds completos con muerte súbita) ronda los 5 minutos. En Práctica y Local no hay reloj, así que ahí se mide en turnos por round, no en minutos.
- **Lados:** en Online, quien crea la sala es Rojo; en cada revancha se intercambian los colores.
- **Revancha:** al terminar, una nueva partida contra el mismo rival está a un toque.

### Ciclo de turno

1. **Planear:** cada jugador ajusta las articulaciones que quiera y los agarres. Los estados del turno anterior se conservan, así que un turno normal es cambiar 2 o 3 cosas. El fantasma muestra la pose propia al final del turno, suponiendo que el rival repite sus estados actuales.
2. **Comprometer:** cada jugador confirma. Ninguno ve la jugada del otro hasta que ambos confirmaron o se agotó el tiempo. Si se agota, cuenta lo que el jugador tenía puesto en ese momento.
3. **Revelar (1 s):** sobre los dos luchadores aparecen flechas de intención en cada articulación que cambió, para ver venir lo que va a pasar antes de que pase.
4. **Resolver y mostrar (1 s):** la física simula 1 s con las dos jugadas y ambos ven la misma animación, los golpes, los puntos y, si aplica, el final del round.

El reloj de 12 s solo existe en Online. En Práctica y Local no hay límite de tiempo.

### Acciones

Cada articulación tiene uno de cuatro estados, que se mantiene de un turno al siguiente hasta que el jugador lo cambia:

| Estado | Efecto |
| --- | --- |
| Contraer | Gira la articulación en su sentido de flexión con la fuerza máxima de esa articulación |
| Extender | Gira en el sentido contrario con la misma fuerza |
| Mantener | Sostiene el ángulo que tenía al inicio del turno |
| Relajar | Sin fuerza: la articulación queda suelta |

Además, cada mano tiene un interruptor de **agarre**:

- Si una mano con agarre activo toca al rival, lo sujeta a esa pieza.
- El agarre se suelta cuando el jugador lo apaga o cuando el tirón supera la fuerza máxima del agarre. Al soltarse, el interruptor se apaga solo.
- Una mano con agarre activo no anota puntos de golpe. Agarrar sirve para lanzar, hacer palanca y sacar al rival del tatami, no para golpear.

### Cómo se gana un round

Pierde el round el primer luchador al que le pase cualquiera de estas cosas, medido por paso de simulación:

- **Caída:** cualquier pieza que no sea antebrazo, pierna o zona de rodilla toca el piso. Arrodillarse no es caída; sentarse o apoyar el codo sí.
- **Salida:** cualquier pieza toca el piso más allá de la orilla del tatami, estilo sumo.
- **KO:** pierde una pierna entera (arrancada por la cadera).

Si a los dos les pasa algo de la lista en el mismo paso, se aplica el **desempate por centro**: gana quien tenga el centro de masa del pecho horizontalmente más cerca del centro del tatami; si coinciden, gana quien tenga más puntos en el round, y si también coinciden, el round se repite con guardias y distancia nuevas (semilla + contador).

**Tatami que se encoge:** desde el turno 3 de cada round, al inicio de cada turno el tatami se encoge 0.5 m de ancho, centrado (4.5 → 4.0, 3.5, 3.0 y 2.5 m en los turnos 3 a 6). Si en ese momento una pieza que toca el piso queda fuera, cuenta como salida. Así, esperar con ventaja de puntos nunca es seguro.

Si nada de lo anterior pasa en 6 turnos, gana el round quien tenga más puntos en ese round.

Si los puntos empatan al final del sexto turno, hay **muerte súbita**: un turno extra desde donde están, con el tatami en 2.0 m. Pierde quien caiga, salga o pierda una pierna entera; si nadie, o si les pasa a los dos en el mismo paso, se aplica el desempate por centro.

### Puntos y golpes

- **Golpe:** un contacto que empieza entre piezas de luchadores distintos con velocidad relativa normal mayor al umbral de golpe. El contacto sostenido (empujar, recargarse) no cuenta.
- **Puntos:** factor de puntos × impulso acumulado en los primeros 3 pasos del contacto. Los gana el luchador cuya pieza tenía mayor velocidad hacia el punto de contacto; si las velocidades empatan, el golpe no da puntos a nadie. Caer encima del rival cuenta como golpe si cumple el umbral. Un mismo par de piezas no puede anotar otro golpe hasta 10 pasos después de separarse, para que los rebotes no sumen.
- **Desmembramiento:** si el impulso de un golpe supera el umbral de desmembramiento, se separa, en el tercer paso del contacto, la pieza golpeada del luchador que **no** anota el golpe (si nadie anota, no se arranca nada), en la articulación más cercana al torso de esa pieza (hombro, codo, cadera o rodilla; un golpe al pie cuenta como golpe a la pierna), y quien anota recibe el bono de desmembramiento. Perder un brazo, un antebrazo o una pierna por la rodilla deja al luchador sin esa parte por el resto del round; perder una pierna entera por la cadera es KO. Muslos y piernas tienen un umbral más alto que brazos y antebrazos. El torso, la cabeza y la cadera nunca se arrancan.
- Los umbrales de golpe y de desmembramiento, el factor de puntos, el bono de desmembramiento y la fuerza del agarre son parámetros de balance. Se ajustan para que haya alrededor de una extremidad arrancada por partida.

### Abandono

Solo en Online: tres turnos seguidos sin ninguna interacción (ni borrador ni confirmación) cuentan como abandono, y quien abandona pierde la partida. En Práctica, Local y Contra LLM nunca hay abandono.

## Física y luchador

La simulación es el corazón del juego y tiene un requisito que manda sobre los demás: con el mismo estado inicial y las mismas jugadas, el resultado debe ser idéntico, se calcule donde se calcule.

### Dimensión y cámara

Decisión para v1: **2.5D**. Los luchadores y la arena se ven en 3D, pero la física ocurre en un plano vertical.

- **Por qué no 2D plano:** de lado, el brazo y la pierna de atrás se enciman con los de adelante y el muñeco se ve raro. Con modelos 3D y luz se distingue cada extremidad.
- **Por qué no física 3D todavía:** pasaría de 9 a unas 20 articulaciones, de alrededor de 1 millón a del orden de un billón de jugadas posibles por turno, y pediría rotar la cámara para planear. Eso va contra *móvil primero* y *decisiones simples*.
- **Cámara al planear:** casi lateral (10–15°), para ver bien las articulaciones. Los toques se interpretan sobre el plano físico, no sobre la perspectiva.
- **Cámara al resolver y en replays:** de tres cuartos y cinematográfica, con giro máximo de 25°. Las extremidades de adelante y de atrás se separan poco en profundidad, para que ningún golpe parezca atravesar o fallar, y los efectos de impacto se dibujan en el punto de contacto físico.
- **Física 3D como experimento:** se prueba en la fase 4. Se adopta solo si una persona nueva puede planear un turno con el pulgar en menos de 12 s y la diversión no baja.

### El luchador

- Un cuerpo humanoide de unos 1.8 m y 72 kg que se mueve en un plano, hecho de piezas rígidas: cabeza, pecho, cadera, dos brazos, dos antebrazos (con mano), dos muslos, dos piernas y dos pies.
- Cada pie se une a su pierna con un tobillo pasivo tipo resorte que lo mantiene plano sobre el piso; no se controla y no cuenta como articulación del jugador.
- 9 articulaciones controlables: cintura (entre pecho y cadera), dos hombros, dos codos, dos caderas y dos rodillas. La cintura es el motor del cuerpo: inclinarse, encogerse, recuperarse y meter peso al golpe. El cuello es fijo.
- Cada antebrazo termina en un punto-mano, que es lo que agarra. El agarre puede sujetar cualquier pieza del rival.
- Las piezas de un mismo luchador no chocan entre sí; las de luchadores distintos sí.
- Ambos luchadores son idénticos y simétricos.
- La zona de rodilla (últimos 10 cm del muslo) cuenta como pierna para las reglas de caída, para que arrodillarse no sea caída por accidente.

Valores v0 (punto de partida para calibrar):

| Pieza | Largo | Masa |
| --- | --- | --- |
| Cabeza | 0.24 m (diámetro) | 5 kg |
| Pecho | 0.35 m | 22 kg |
| Cadera | 0.25 m | 12 kg |
| Brazo (cada uno) | 0.30 m | 2.5 kg |
| Antebrazo con mano (cada uno) | 0.32 m | 2 kg |
| Muslo (cada uno) | 0.45 m | 8 kg |
| Pierna (cada una) | 0.45 m | 3.2 kg |
| Pie (cada uno) | 0.20 m | 0.8 kg |

| Articulación | Rango (grados desde estar de pie recto) | Fuerza máxima | Contraer significa |
| --- | --- | --- | --- |
| Cintura | −30 a +60 | 400 N·m | Encorvarse al frente |
| Hombros | −90 a +150 | 150 N·m | Levantar el brazo al frente |
| Codos | 0 a +145 | 100 N·m | Doblar el codo |
| Caderas | −30 a +110 | 450 N·m | Subir el muslo al frente |
| Rodillas | 0 a +140 | 350 N·m | Doblar la rodilla |

Velocidad de los motores al contraer o extender: 9 rad/s. Fricción pie–tatami: 0.9.

Guardias v0 (grados desde estar de pie recto; positivo = flexión). Al colocar una guardia, la cadera se inclina y baja lo necesario para que ambos pies queden planos en el piso, y ese ángulo de tobillo es el reposo del resorte. Todas caen dentro de los rangos:

| Guardia | Cintura | Hombro del. / tras. | Codo del. / tras. | Cadera del. / tras. | Rodilla del. / tras. |
| --- | --- | --- | --- | --- | --- |
| Base | 10 | 40 / 20 | 90 / 110 | 25 / −15 | 15 / 10 |
| Baja | 25 | 30 / 30 | 100 / 100 | 35 / −10 | 40 / 35 |
| Abierta | 5 | 60 / −10 | 60 / 120 | 35 / −25 | 10 / 10 |
| Cerrada | 15 | 50 / 40 | 120 / 120 | 15 / −5 | 20 / 20 |

### Requisitos de la simulación

1. **Determinista de verdad:** el navegador y el servidor ejecutan el mismo binario del motor de física compilado a WebAssembly, sin instrucciones de punto flotante no deterministas (por ejemplo SIMD relajado) y sin funciones matemáticas del lenguaje anfitrión dentro de la simulación. Un NaN en el estado se trata como error.
2. **Sin memoria oculta:** el mundo físico se reconstruye desde el estado serializado al inicio de cada turno, así que las cachés internas del motor (arranque en caliente del solver, broadphase) se reinician siempre igual en cliente, servidor y replay. Lo que importa a las reglas sí vive en el estado: los pares de piezas en contacto al final del turno, los acumuladores de impulso de golpes en curso, la fuerza promedio de cada agarre, los contadores de enfriamiento de golpes por par de piezas, el ancho actual del tatami y la semilla del round.
3. **Prueba de determinismo:** un conjunto de partidas aleatorias da el mismo hash de estado en cada turno en Chromium, WebKit y Gecko, en procesadores ARM y x86, y en el servidor.
4. **Sin ventaja de lado:** una prueba de espejo verifica que el estado y las jugadas espejados den un resultado espejado dentro de una tolerancia definida. La justicia final se mide con la señal de 50% ± 5 de victorias.
5. **Paso fijo:** 60 pasos por segundo con 2 subpasos cada uno, una sola frecuencia por versión de reglas, nunca ligada a los cuadros por segundo de la pantalla.
6. **Función pura por turno:** `estado + jugadas → nuevo estado + eventos`. Todo lo necesario para continuar vive en el estado serializado.
7. **Eventos explícitos:** la simulación reporta golpes, agarres, desmembramientos, caídas, salidas y KO con el paso exacto en que ocurrieron.
8. **Agarre estable:** las uniones del agarre son blandas (tipo resorte), se crean solo entre pasos y en un orden fijo, y se rompen según la fuerza promedio de varios pasos, no por un umbral de un solo paso.
9. **Rápida:** resolver un turno toma 10 ms o menos en el teléfono de referencia, y la IA de búsqueda puede simular al menos 100 turnos por segundo.
10. **Grabable:** opcionalmente devuelve la posición de cada pieza en cada paso para animar, hacer replays y generar clips.
11. **Versionada:** cada versión de reglas y física tiene un identificador, y cada replay guarda la versión y el hash de estado de cada turno.

### Otros valores iniciales a calibrar

| Parámetro | Valor inicial |
| --- | --- |
| Física simulada por turno | 1 s (en F1 se compara contra 0.6 s con 8 turnos por round) |
| Gravedad | 10 m/s² |
| Turnos por round | 6, más 1 de muerte súbita si empatan en puntos |
| Tiempo para planear | 12 s en Online; sin límite en Práctica y Local |
| Ancho del tatami | 4.5 m, como un dohyo de sumo; el piso sigue 2 m más allá de cada orilla |
| Encogimiento del tatami | 0.5 m de ancho por turno desde el turno 3; 2.0 m en muerte súbita |
| Distancia inicial | Holgura de 5 a 15 cm entre las piezas más cercanas de ambos luchadores, sorteada con la semilla |

El riesgo de balance más grande es que caerse sea demasiado fácil. La cintura, los rounds y la muerte súbita lo amortiguan; las siguientes palancas son la fuerza de cintura, caderas y rodillas, el ancho del tatami y la fuerza del agarre.

## Modos de juego

Todos los modos usan las mismas reglas y la misma simulación. Lo único que cambia es quién controla a cada luchador y dónde están.

| Modo | Rojo | Azul | Requiere red | Fase |
| --- | --- | --- | --- | --- |
| Práctica | Persona | IA de búsqueda en el teléfono | No | F1 |
| Local | Persona | Persona en el mismo dispositivo | No | F1 |
| Online | Persona | Persona en otro dispositivo | Sí | F2 |
| Contra LLM | Persona | Rival LLM en el servidor; sin reloj ni abandono | Sí | F3 |
| Replay | — | — | Solo para cargar uno compartido | F1 |

### Local

- Entre jugadas aparece una cortina: "Turno de Azul, toca cuando estés listo". Nadie ve la jugada ni el fantasma del otro.
- Cada jugador ve la arena desde su lado, como si siempre fuera el de la izquierda.
- Sin reloj ni abandono.

### Online

- Una persona crea una sala y recibe un código corto o un link; la otra entra con él. No se necesita cuenta.
- El servidor guarda las jugadas en secreto hasta que llegan las dos. Mientras un jugador planea, su teléfono manda borradores ocultos al servidor; si se agota el tiempo, cuenta el último borrador, y si no hay ninguno, se repiten los estados del turno anterior.
- En cuanto tiene las dos jugadas, el servidor las manda a ambos teléfonos. Cada teléfono simula el turno durante la revelación, y el servidor confirma con su hash de estado; si no coinciden, el teléfono adopta el estado del servidor.
- El fin de los 12 s lo hace cumplir el servidor, con una tolerancia de ±1 s: cualquier mensaje que llegue después del límite (incluida la consulta periódica del teléfono que espera) reclama el cierre del turno, y un evento programado lo hace si nadie escribe. El cierre se resuelve una sola vez con escritura condicional.
- Si un jugador se desconecta, puede volver a la partida desde el mismo dispositivo mientras siga abierta. Mientras no está, corre su reloj.
- Los jugadores se mandan emotes y frases rápidas predefinidas (burla, aplauso, "¡otra!"), sin chat libre.
- Al terminar, los dos pueden pedir revancha en la misma sala.

### Replays y clips

- Una partida se describe completa con su versión de reglas, sus jugadas turno por turno y el hash de estado de cada turno; el replay re-simula la pelea y comprueba que coincida.
- Al terminar cada partida se genera un **clip de video de 6 s como máximo** del momento decisivo (720p, 30 cuadros por segundo), en cámara lenta y con zoom, listo para mandar por chat. Se codifica más rápido que en tiempo real a partir de las poses grabadas, sin grabar la pantalla.
- Navegadores soportados para clips: Safari en iOS y Chrome en Android actuales. Si el clip no se puede generar, se comparte un link al replay.

## Agentes de IA

Un agente es cualquier programa que recibe una observación y devuelve una jugada. Su papel en Ragdojo es ser un rival divertido: la interfaz es la misma para todos los tipos de agente y para el cliente humano.

### Interfaz

- **Observación egocéntrica:** el agente siempre se ve a sí mismo como el luchador de la izquierda; si juega con Azul, la observación llega espejada.
- **Contenido:** round, turno, puntos, agarres activos, partes arrancadas, distancia de cada luchador a la orilla, los estados actuales de ambos luchadores, las jugadas reveladas de turnos anteriores y, por cada pieza de ambos luchadores, posición (m), ángulo (rad) y velocidades. Se ofrece en dos formatos generados desde el mismo estado: numérico (para búsqueda o RL) y descrito en texto (para LLMs).
- **Acción:** un estado por articulación (9 valores entre 4 opciones) y el agarre de cada mano, alrededor de 1 millón de combinaciones. Una acción inválida equivale a dejar todo como estaba.
- **Simulador local:** el agente puede usar la misma función de simulación para probar jugadas, con una jugada hipotética del rival.
- **Información oculta:** el agente nunca ve la jugada del rival del turno en curso.
- **Tiempo:** sin reloj estricto en Práctica; si tarda más de unos segundos, se muestra que está "pensando".

### Tipos de agente previstos

| Tipo | Dónde corre | Cómo decide | Rol |
| --- | --- | --- | --- |
| Búsqueda | Teléfono | Simula jugadas candidatas y elige la mejor según una función de evaluación | Rival base, de fácil a difícil |
| Personalidades | Teléfono | Búsqueda con pesos distintos (agresivo, defensivo, impredecible) y frases propias | Variedad para jugar solo |
| Aprendizaje por refuerzo | Teléfono o servidor | Política entrenada jugando contra sí misma | Rival experimental |
| LLM | Servidor | Recibe la observación en texto y responde la jugada en un formato estructurado | Rival experimental, con comentarios en voz propia |

## Experiencia y presentación

La pantalla principal es la arena; los controles caben debajo sin tapar a los luchadores, en un teléfono vertical.

### Controles

- **Panel como control principal:** una silueta con las 9 articulaciones en pares izquierda/derecha y los 2 agarres, con botones grandes. Tocar sobre el muñeco también funciona, pero no es lo principal: en un plano, las articulaciones de cada lado quedan encimadas.
- **Elegir estado en un gesto:** mantener presionada una articulación abre una cruz con 4 íconos. Arriba y abajo giran la articulación en el sentido que dibuja su flecha en pantalla (horario o antihorario); izquierda es mantener y derecha es relajar. El juego traduce el giro a contraer o extender según el lado del luchador.
- Cada estado tiene color **y** forma propios, y el lado de adelante y el de atrás se distinguen por tono claro y oscuro. Ningún estado se distingue solo por color.
- Las manos muestran claramente si el agarre está activo y qué tan cerca está de romperse, y el fantasma marca dónde se cerraría un agarre.
- Atajos: todo mantener y todo relajar.
- El fantasma muestra la pose final predicha, y en tono más tenue dos poses intermedias. Se puede apagar.
- **Experimento de la fase 1: control por arrastre.** Arrastrar la mano o el pie del muñeco a donde quieres que termine, y que el juego lo traduzca a estados de articulación con el fantasma en vivo. Si resulta más divertido y claro que el panel, se vuelve el control principal.

### Primera partida

- Quien entra por primera vez juega directo contra la IA más fácil, con un primer turno guiado: la cadera delantera brilla y el juego dice "contráela y mira qué pasa".
- Los tips aparecen en contexto (primer golpe, primera caída, primer agarre, primera salida del tatami) y nunca bloquean el juego.
- Meta: hacer el primer turno en menos de 30 s sin leer instrucciones.

### Feedback

- Durante la revelación, las flechas de intención de ambos luchadores dan el momento de "¡ay no!".
- Los golpes fuertes frenan un instante la animación, sacuden la cámara, la acercan y sueltan partículas y un número de puntos.
- Arrancar una extremidad, cerrar un agarre y sacar al rival del tatami tienen su propio efecto y sonido. Perder un round muestra un aviso grande con el motivo.
- Al final de cada round se repite en cámara lenta el momento decisivo; al final de la partida aparecen ganador, motivo, el clip listo para compartir y revancha a un toque.
- En los modos contra IA el rival "habla" con frases cortas según su personalidad; online, los jugadores usan emotes.

### Estética

- Estilo arcade moderno: dojo al atardecer en 3D de formas limpias, cielo violeta y naranja, tatami con orillas bien marcadas, montañas al fondo.
- Luchadores 3D de formas simples y gruesas, tipo muñeco articulado, rojo contra azul, con cinta en la cabeza. Sin sangre: los desmembramientos sueltan chispas.
- Tipografía con carácter para títulos y avisos, y una legible para los controles.

## Arquitectura del sistema

```mermaid
flowchart TB
  C["Cliente web<br/>controles, fantasma y render 3D<br/>replays y clips<br/>IA de búsqueda local"]
  S["Servidor de partidas<br/>salas y turnos online<br/>guarda jugadas ocultas<br/>valida con hash de estado"]
  L["Rival LLM<br/>observación en texto<br/>llaves solo en el servidor"]
  D[("Almacén<br/>partidas y replays")]
  N["Núcleo de simulación (WebAssembly)<br/>estado + jugadas → nuevo estado + eventos<br/>determinista · paso fijo · sin memoria oculta"]
  C <-- online --> S
  S <-- juega --> L
  S -- guarda --> D
  C -- predice, anima y busca --> N
  S -- valida --> N
```

El núcleo de simulación es un módulo independiente, sin red ni interfaz, que comparten todos los consumidores. El cliente lo usa para el fantasma, las animaciones y la IA de búsqueda; el servidor, para validar los turnos online y para el rival LLM.

| Componente | Responsabilidad | Restricción |
| --- | --- | --- |
| Núcleo de simulación | Reglas, física, puntos, condiciones de victoria y eventos | El mismo binario WebAssembly en todos lados, versionado: cambiarlo cambia el balance |
| Cliente web | Controles, fantasma, render 3D, sonido, replays, clips, IA de búsqueda y modos sin red | En Online, su simulación es una predicción que el servidor confirma |
| Servidor de partidas | Salas, turnos, jugadas ocultas, borradores, tiempo límite, reconexión y validación | Sin estado en memoria entre mensajes; todo vive en el almacén. Cada turno se resuelve una sola vez por sala, con escrituras condicionales |
| Rival LLM | Juega contra una persona con la interfaz de observación y acción | Las llaves del servicio externo viven solo en el servidor |
| Almacén | Partidas en curso y replays | Las partidas se borran solas tras un periodo de inactividad |

Plataforma objetivo: serverless en AWS, con infraestructura en SAM. El detalle de servicios queda para un diseño técnico aparte; este spec no depende de esa elección.

## Requisitos no funcionales

| Área | Requisito |
| --- | --- |
| Plataforma | Web, sin instalación. Safari en iOS y Chrome en Android actuales, más navegadores de escritorio actuales. |
| Teléfono de referencia | Un modelo concreto de gama media, a definir en la fase 0; todos los requisitos de rendimiento se miden en él. |
| Rendimiento | 60 cuadros por segundo con render 3D. Un turno de física se resuelve en 10 ms o menos. |
| Latencia online | Las dos jugadas llegan a ambos teléfonos en menos de 1 s después de la segunda confirmación, en el percentil 95 e incluyendo arranques en frío. |
| Compartir | El clip se genera en el dispositivo en menos de 5 s y pesa 4 MB o menos. |
| Justicia | Ningún cliente puede ver la jugada del rival antes de comprometer la suya ni imponer un resultado distinto al del servidor. |
| Determinismo | Mismo hash de estado por turno en Chromium, WebKit, Gecko y el servidor, en ARM y x86. |
| Resiliencia | Bloquear el teléfono, cambiar de app o perder la red unos segundos no rompe una partida online. |
| Versionado | Cada partida, replay y clip guarda la versión de reglas y física con la que se jugó. |
| Privacidad | Sin cuentas ni datos personales en v1. Las partidas y sus datos se borran solos después de un tiempo. |
| Costo | Sin servidores encendidos todo el tiempo: el costo crece con el uso y es casi cero sin jugadores. |
| Accesibilidad | Áreas táctiles de al menos 44 px, estados distinguibles sin color y respeto a "reducir movimiento". |
| Observabilidad | Errores y las señales de "Cómo sabemos que funciona", medibles desde la fase 1. |

## Roadmap

| Fase | Qué incluye | Listo cuando |
| --- | --- | --- |
| F0 · Núcleo y reglas | Simulación WebAssembly con todas las reglas; pruebas de determinismo, de espejo y de reglas; arnés sin interfaz para enfrentar dos IA; teléfono de referencia elegido | Mismo hash de estado en los 3 motores de navegador y el servidor, en ARM y x86; un turno ≤ 10 ms; cada par de guardias empieza sin piezas encimadas y aguanta 6 turnos en "todo mantener" sin caer |
| F1 · Juego local | Render 2.5D, controles y fantasma; Práctica contra IA de búsqueda con tres personalidades, modo Local, replays y primera partida guiada; pruebas de ritmo y del control por arrastre | En 20 partidas de prueba, la mediana de turnos por round está entre 3 y 5 y ninguna forma de ganar pasa del 70% |
| F2 · Online y clips | Salas con código, servidor de validación, borradores, reconexión, tiempo límite, revancha, emotes y clips de video | Dos teléfonos terminan 10 partidas seguidas sin errores, y un clip se genera en < 5 s |
| F3 · Rival LLM | Formato de observación en texto y rival LLM en el servidor; rival RL opcional | Un rival LLM juega partidas completas sin acciones inválidas |
| F4 · Física 3D | Experimento de física 3D | Decisión documentada de adoptar o no la física 3D |

El orden protege la meta principal: primero que la pelea sea divertida en un solo dispositivo, después llevarla a dos teléfonos y luego sumar rivales nuevos. Una fase no empieza hasta cumplir el criterio de la anterior.

## Preguntas abiertas

- [ ] **Motor de física:** cuál cumple el determinismo exigido compilado a WebAssembly.
- [ ] **Control por arrastre:** si el experimento de la fase 1 supera al panel.
- [ ] **Ritmo:** 1 s de física y 6 turnos por round, o 0.6 s y 8 turnos.
- [ ] **Espectadores:** si vale la pena un modo para ver una sala online sin jugar.
- [ ] **Tobillos controlables:** probar si volver controlables los tobillos mejora el juego lo suficiente para justificar 2 articulaciones más.
- [ ] **Física 3D:** diseñar el experimento de la fase 4.
- [ ] **Marca:** confirmar que "Ragdojo" está libre como nombre y elegir el subdominio.

## Opciones discutidas y descartadas

| Opción | Por qué se descartó | Cuándo reconsiderarla |
| --- | --- | --- |
| Jev (TypeSafe, modelo "System One" de septiembre de 2026) como intuición para la IA de búsqueda | Pondría una llamada de red en la IA que hoy corre en el teléfono sin conexión, y no está entrenado en física, así que su intuición sobre una pose descrita en texto es una incógnita | Si al cerrar F1 la IA de búsqueda no resulta divertida como rival |
| Jev como rival directo o como medidor de quién va ganando | Decide cada articulación por separado, así que sus jugadas salen descoordinadas, y como rival no aporta nada que no dé el rival LLM de F3 | No está previsto |
| Benchmark de agentes de IA | Congelar reglas para comparar agentes choca con ajustar el balance por diversión | No está previsto |
| Retos diarios, misiones y metas de retención | Es un juego personal; no busca enganchar | No está previsto |
| 2D plano | Las extremidades de adelante y de atrás se enciman y el muñeco se ve raro | Ver "Dimensión y cámara" |
