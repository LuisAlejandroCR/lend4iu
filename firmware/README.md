<!-- README.md (firmware): cómo compilar, flashear y verificar la caja ESP32-S3 de lend4iu; paleta con contraste y
     conformidad con el protocolo. Se distingue de PINOUT.md (pines), BUILD_LOG.md (bitácora en la placa real)
     y docs/internal/plan.md (decisión y protocolo, fuente de verdad). Firmware escrito desde cero. -->

# Firmware de la caja lend4iu

Periférico USB opcional (A14). Sin Wi-Fi, sin red, sin modelos: solo graba cuando la web lo pide, muestra
tarjetas de estado y reporta el botón. La web decide qué significa cada cosa.

## Contenido

| Carpeta | Qué es |
|---|---|
| `tests/t1_board` | Chip, flash y PSRAM por serie cada 2 s; LED GPIO 8 parpadea |
| `tests/t2_screen` | Franjas R G B y número de rotación; el botón recorre la rotación 0..3 |
| `tests/t3_button` | `btn short` / `btn long` (≥ 800 ms) con antirrebote; el LED copia el apretón |
| `tests/t4_mic` | Barra de nivel RMS cada 100 ms (INMP441, 16 kHz) |
| `lend4iu-box` | Firmware real (protocolo JSON-lines por USB CDC) |
| `tools/protocol_check.mjs` | Valida un log serie contra el protocolo (`node`, sin dependencias) |

`board_config.h` está duplicado en `tests/t2_screen` y `lend4iu-box` (un sketch de Arduino no puede
incluir archivos fuera de su carpeta). Mantenerlos idénticos; las constantes `TFT_*` son el único lugar donde
se ajustan rotación, orden de color, inversión y variante ILI9342.

## Herramientas y versiones

| Pieza | Versión |
|---|---|
| arduino-cli | 1.6.0 |
| core `esp32:esp32` | 3.3.12 (`ESP_I2S.h` viene en el core) |
| LovyanGFX | 1.3.0 (`arduino-cli lib install LovyanGFX@1.3.0`) |
| ArduinoJson | 7.4.3 (`arduino-cli lib install ArduinoJson@7.4.3`) |

## Compilar

FQBN: ESP32-S3, flash 16 MB, PSRAM OPI, USB CDC al arrancar, partición `app3M_fat9M_16MB` (3 MB de app;
la de fábrica solo da 1,25 MB y la fuente japonesa no cabría).

```
arduino-cli compile -b esp32:esp32:esp32s3:CDCOnBoot=default,FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB lend4iu-box
```

Lo mismo con `tests/t1_board`, `tests/t2_screen`, `tests/t3_button`, `tests/t4_mic` (desde `firmware/`).
Opciones del firmware real (en `build.extra_flags` o al inicio del `.ino`): `LEND4IU_BEEP=0` quita el pitido,
`LEND4IU_ASCII_ONLY=1` cambia las tildes por letras sin tilde.

Tamaños con ese FQBN (partición de app de 3 145 728 bytes, RAM estática de 327 680 bytes):

| Sketch | Flash | RAM estática |
|---|---|---|
| t1_board | 303 156 B (9 %) | 22 824 B (6 %) |
| t2_screen | 340 727 B (10 %) | 23 780 B (7 %) |
| t3_button | 302 600 B (9 %) | 22 824 B (6 %) |
| t4_mic | 331 332 B (10 %) | 29 328 B (8 %) |
| lend4iu-box (Colibrí, `0.2.1-colibri`) | 2 455 019 B (78 %) | 39 060 B (11 %) |

El tamaño del firmware lo dominan las fuentes `lgfxJapanGothic` (7 tamaños, 12 a 40); el sprite de 150 KB va en PSRAM, no en RAM estática.

## Flashear (lo hace el humano, uno por vez)

1. Conectar el cable al puerto USB nativo de la placa. `arduino-cli board list` debe mostrar el puerto (COM3 en la máquina del operador).
2. Si el puerto no aparece: es el cable o el modo de arranque, no el código. Mantener BOOT, tocar RESET, soltar BOOT y reintentar.
3. Cerrar cualquier monitor serie y cualquier pestaña de la web con la caja conectada (un puerto solo lo abre un programa).
4. `arduino-cli upload -p COM3 -b esp32:esp32:esp32s3:CDCOnBoot=default,FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB tests/t1_board`
5. Mirar `arduino-cli monitor -p COM3 -c baudrate=115200`, confirmar la prueba y anotar la fila en `BUILD_LOG.md`.
6. Repetir en el orden t1, t2, t3, t4 y por último `lend4iu-box`. Un flasheo reinicia la caja: no flashear mientras se graba un video.

## Estados y contraste

La pantalla mantiene un fondo oscuro y texto claro; el colibrí cobre comparte identidad con la web.
Verde suave identifica el guardado y coral el error. El título sigue nombrando el estado, de modo que el
significado no depende del color. Texto, nombres y montos permanecen quietos; solo se mueve el pájaro.

| Estado | Fondo | Texto | Contraste texto | Acento (título y monto) | Contraste acento |
|---|---|---|---|---|---|
| idle, listening, thinking, review, saving, warn | `#1E2430` | `#F2F4F8` | 14,12:1 | `#F1BC9F` | 9,21:1 |
| saved | `#1E2430` | `#F2F4F8` | 14,12:1 | `#ADD6C5` | 9,78:1 |
| error | `#1E2430` | `#F2F4F8` | 14,12:1 | `#FFC0B7` | 9,98:1 |

Dentro del recuadro del monto (`#282D37`) el acento cobre queda en 8,18:1 y el verde en 8,68:1.
Cálculo: luminancia relativa sRGB WCAG, `(L1 + 0,05) / (L2 + 0,05)`. Inspeccionado en el panel real el 2026-11-23.

Tarjeta (240×320 vertical, márgenes de 16 px):

| Zona | Contenido | Fuente |
|---|---|---|
| Cabecera (y 13) | `lend4iu` a la izquierda, `USB` a la derecha, línea gris en y 40 | 16 |
| Título (y 52) | Color de acento | 24, baja a 20 o 16 si no cabe |
| Monto (y 90, solo review y saved) | Recuadro de 56 px de alto, monto centrado | 40, baja a 32, 28, 24 o 20 |
| Nota | Cuerpo con salto por palabra; centrado bajo el recuadro | 16 |
| Colibrí | Sprite de 200×124 bajo la nota, escalado para no invadir la franja | — |
| Franja inferior (línea en y 280) | Instrucción de apretón | 16; dos mitades en una fila si caben, si no apiladas |

La franja inferior subió de 12 a 16 px el 2026-11-23 porque el operador no alcanzaba a leer «Pulsa para
hablar» a más de 60 cm. En `review`, «Corto: guardar» y «Largo: cancelar» no caben juntos a 16 px y se apilan.

Textos que reescribe el firmware (la web manda las claves de `src/i18n`, la caja las vuelve más amables):

| La web envía | La caja muestra |
|---|---|
| idle «Lista» / «Ready» | «Aquí estoy» + «Tu libreta está lista.»; el cuerpo pasa a la franja |
| listening «Escuchando» / «Listening» | «Te escucho» + «Cuéntame el movimiento.» |
| thinking «Pensando…» sin cuerpo | «Un momento…» + «Preparo el borrador.» |
| saved «Saldo $ n» / «Owes $ n» | «Anotado» / «Recorded», saldo en el recuadro |
| «Aprieta para hablar» / «Aprieta al terminar» | «Pulsa para hablar» / «Pulsa al terminar» |
| «Corto: sí. Largo: no.» | «Corto: guardar» / «Largo: cancelar» |

En `review`, el monto se retira del resumen para mostrarlo una sola vez en el recuadro; debajo quedan el tipo
de movimiento y el cliente. Cualquier otro título o cuerpo se dibuja tal cual llega.

### Colibrí (`lend4iu-box/0.2-colibri`)

Un colibrí cobre dibujado en código (`ink_bird.h`): seis caminos de curvas cuadráticas (cola, cuerpo, garganta,
dos alas, pluma) que se rellenan por barrido par-impar en un sprite de 200×124×16 bit (49 600 bytes, RAM interna
y PSRAM si no hay). Sin bitmaps. Cada estado define una pose (posición, inclinación, ángulo y pliegue de ala,
escala); un punto negro de 4 px marca el ojo (`drawEye`). Al cambiar de estado la pose anterior se mezcla con la nueva durante 220 ms con freno suave.

| Estado | Qué hace el colibrí |
|---|---|
| idle | Posado, respira |
| listening | Se inclina hacia adelante y aletea; el aleteo crece con el nivel real del micrófono (escala log, ataque rápido, caída lenta) |
| thinking | Vuela de lado a lado |
| review | Pequeño, ala recogida, respira junto al monto |
| saving | Ala baja, respira |
| saved | Un salto con alas abiertas y garganta verde; luego se asienta |
| warn | Cabecea cada 3 s |
| error | Ala caída, quieto salvo la respiración |

Presupuesto del micrófono (anillo DMA de 90 ms): `tick()` hace **una sola cosa por vuelta del bucle**:
o una banda del cuadro estático (48 filas, 23 040 B), o un recorte del pájaro (≤ 24 KiB, solo el rectángulo
que cambió unido al anterior), o rasterizar el siguiente cuadro en RAM. Rasterizar y enviar por SPI nunca
caen en la misma vuelta. Un cuadro como máximo cada 40 ms. Dos `static_assert` atan la banda y la fila del
pájaro a 24 KiB. Los pitidos llaman a `tick()` entre escrituras para que el pájaro no se congele mientras suenan
(nunca suenan mientras graba).

Comprobación en placa (2026-11-23, `BUILD_LOG.md` fila 12): 8 s de escucha animando = 77 trozos, `seq` 0–76
sin huecos, `protocol_check` PASS, en dos binarios seguidos. 77 = 80 − 3 del arranque (100 ms descartados
del INMP441 más el tono de inicio), igual que con el diseño anterior; no se pierden muestras.

La comprobación humana sigue siendo un único toque corto sobre el borrador vigente; la confianza del modelo no
la sustituye. La ruta idempotente de confirmación y la separación entre demo y libreta privada siguen en la web.

Tildes: fuente `lgfxJapanGothic` de LovyanGFX (IPAGothic en formato u8g2). Su mapa de caracteres
(`Fonts/IPA/ja.map` de la librería) arranca con el rango 32–255, o sea todo Latin-1: á é í ó ú ñ ü ¿ ¡ incluidos.
Verificado en la pantalla real (2026-11-22): tildes, ñ y ¿ salen bien. Si algún día salen cuadritos, compilar con `LEND4IU_ASCII_ONLY=1` (transliteración en el firmware).

## Conformidad con el protocolo (`docs/internal/plan.md`, «Caja ESP32»)

| Regla | Qué hace el firmware |
|---|---|
| Al arrancar | `{"t":"hello","fw":"lend4iu-box/0.2.1-colibri"}` (`0.1` antes de Colibrí, `0.2` antes del ojo; la web no compara la versión); se repite cada 3 s hasta recibir la primera línea de la web (la web puede abrir el puerto después del arranque) y al detectar que el host abre el puerto |
| `listen` | Enciende el I2S del micrófono, descarta 100 ms de arranque del INMP441 y empieza a enviar. `listen` repetido se ignora. El LED GPIO 8 queda encendido mientras graba |
| `audio` | `{"t":"audio","seq":n,"pcm":"<base64 s16le>"}`, 100 ms = 3200 bytes por trozo, 16 kHz mono; `seq` empieza en 0 y sube de 1 en 1 (lo que exige `AudioAssembler.push`) |
| `stop` | Envía el trozo parcial pendiente y luego `audio_end`. `stop` sin grabación se ignora (no emite nada) |
| `audio_end.seq` | `seq` del último trozo enviado (`AudioAssembler.finish` acepta ese valor o la cuenta); 0 si no hubo trozos |
| Límite | 150 trozos = 15,000 s exactos (`MAX_PCM_BYTES`); al llegar, la caja cierra sola con `audio_end` |
| Nunca graba sola | El I2S del micrófono solo está encendido entre `listen` y `stop`/límite |
| `btn` | `short` al soltar si duró < 800 ms (antirrebote 30 ms); `long` apenas se cumplen 800 ms de apretón. La caja no actúa por su cuenta |
| `show` | Estado desconocido: se ignora. Título y cuerpo se recortan a 18 y 60 caracteres UTF-8. `draftId` se acepta y no se usa |
| Entrada inválida | Línea mayor de 1024 bytes o JSON malformado: se descarta sin respuesta |
| Pitidos | Señales por el MAX98357A (BCLK 15, LRC 16, DIN 17), generadas en código: sube al empezar a escuchar, baja al terminar, doble al mostrar `saved`, grave al mostrar `error`, simple en el apretón largo. Nunca suena mientras graba; fuera de los pitidos los pines quedan en bajo (flotando metían ruido de la pantalla) |

Sin Wi-Fi: el sketch no incluye ninguna cabecera de red.

Verificar un log capturado: `node firmware/tools/protocol_check.mjs captura.log` (`--allow-noise` ignora líneas que no empiecen con `{`).

## Estado en la placa real (2026-11-23)

El hardware fue armado y confirmado con el operador: ver `BUILD_LOG.md` (filas 1–9) y `PINOUT.md`
(«Pantalla real»). La pantalla es 240×320 vertical (modo ILI9342, rot 1, invertida, SPI 20 MHz). El flujo
completo con la web está documentado en la fila 8. Colibrí (`0.2.1-colibri`, con ojo; fila 13) está flasheado en COM3. `0.2-colibri` fue aprobado
por el operador en video: los ocho estados, la franja de 16 px y 8 s de escucha sin huecos (fila 12).
Las filas 10 y 11 («Trazo vivo») quedan como historia: Colibrí las reemplaza.
