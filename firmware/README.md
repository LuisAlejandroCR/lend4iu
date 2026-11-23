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
| lend4iu-box (Trazo vivo v2) | 2 179 291 B (69 %) | 38 036 B (11 %) |

El tamaño del firmware lo dominan las fuentes `lgfxJapanGothic` (5 tamaños); el sprite de 150 KB va en PSRAM, no en RAM estática.

## Flashear (lo hace el humano, uno por vez)

1. Conectar el cable al puerto USB nativo de la placa. `arduino-cli board list` debe mostrar el puerto (COM3 en la máquina del operador).
2. Si el puerto no aparece: es el cable o el modo de arranque, no el código. Mantener BOOT, tocar RESET, soltar BOOT y reintentar.
3. Cerrar cualquier monitor serie y cualquier pestaña de la web con la caja conectada (un puerto solo lo abre un programa).
4. `arduino-cli upload -p COM3 -b esp32:esp32:esp32s3:CDCOnBoot=default,FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB tests/t1_board`
5. Mirar `arduino-cli monitor -p COM3 -c baudrate=115200`, confirmar la prueba y anotar la fila en `BUILD_LOG.md`.
6. Repetir en el orden t1, t2, t3, t4 y por último `lend4iu-box`. Un flasheo reinicia la caja: no flashear mientras se graba un video.

## Estados y contraste

La pantalla mantiene un fondo oscuro y texto claro; el trazo cobre comparte identidad con la web.
Verde suave identifica el guardado; ámbar y coral acompañan avisos y errores. El título sigue nombrando
el estado, de modo que el significado no depende del color. Texto, nombres y montos permanecen quietos.

| Estado | Fondo | Texto | Contraste texto | Acento | Contraste acento |
|---|---|---|---|---|---|
| idle, listening, thinking, review, saving | `#1E2430` | `#F2F4F8` | 14,12:1 | `#E7B7A3` | 8,67:1 |
| saved | `#1E2430` | `#F2F4F8` | 14,12:1 | `#ACD5C1` | 9,66:1 |
| warn | `#1E2430` | `#F2F4F8` | 14,12:1 | `#F5C39E` | 9,76:1 |
| error | `#1E2430` | `#F2F4F8` | 14,12:1 | `#FFC0B7` | 9,98:1 |

Cálculo: luminancia relativa sRGB WCAG, `(L1 + 0,05) / (L2 + 0,05)`. Las razones corresponden al texto
principal y al núcleo del trazo, no a su halo decorativo. LovyanGFX convierte RGB888 al panel; esta paleta
nueva todavía requiere inspección física de color y contraste.

Tarjeta: título ≤ 18 caracteres (fuente 28, baja a 24 o 20 si no cabe), cuerpo ≤ 60 caracteres con salto
por palabra (fuente 32, baja a 28, 24 o 20). En `review`, el monto se presenta completo dentro de un recuadro
de 64 px de alto; la fuente baja de 40 a 32, 28, 24 o 20 para respetar el ancho interior. El monto se retira
del texto de resumen para mostrarlo una sola vez; debajo quedan el tipo de movimiento y el cliente.
En `saved`, el saldo se separa del título y usa el mismo recuadro. No hay contador ni valores intermedios.
Las instrucciones de apretón corto y largo se separan del resumen y se dibujan en la franja inferior,
con el texto español o inglés enviado por la web. El texto ocupa un área separada de la animación.

### Trazo vivo v2

Un mismo trazo de 49 puntos conserva la última forma dibujada y se transforma en la siguiente durante
450 ms con freno suave. El fondo queda estable, sin cambios de pantalla a azul, índigo o verde completo.

| Estado | Qué se ve |
|---|---|
| idle | Una línea cobre con respiración suave |
| listening | Una ondulación basal suave sigue presente en silencio; su amplitud crece con el nivel real del micrófono. Conserva escala logarítmica, ataque rápido y caída lenta |
| thinking | El trazo se recoge en un lazo que se mueve mientras llega el borrador |
| review | Un lazo orgánico cerrado respira y cambia suavemente de forma; el monto permanece completo y estático dentro del recuadro |
| saving | El lazo se recoge y se mueve mientras la web confirma el registro |
| saved | Un gesto inicial de expansión se asienta en un lazo verde suave que sigue respirando |
| warn | El trazo se abre en dos segmentos ámbar con ondulación lenta |
| error | Una ondulación coral lenta acompaña el título de error; el texto no tiembla |

Los ocho estados mantienen el movimiento hasta el próximo `show`; ya no se detienen después de 650 ms.
Las cifras, los nombres y las instrucciones permanecen quietos. No se agregan bitmaps ni `delay()` al dibujo.
Los pitidos existentes se conservan.

La comprobación humana sigue siendo un único toque corto sobre el borrador vigente. Terminar de hablar
ocurre antes de obtener la transcripción y el borrador, por lo que ese apretón cierra el audio y después
se muestran nombre, tipo y monto para revisar. La caja permite guardar con el botón, sin una segunda
respuesta hablada. La confianza del modelo no sustituye ese toque. La ruta idempotente de confirmación
y la separación entre demo y libreta privada permanecen a cargo de la web.

El cuadro estático usa PSRAM. El trazo usa un único sprite de 176×64×16 bit (22 528 bytes), con dos capas
procedurales y un máximo de un cuadro cada 40 ms. Mientras `listening` está activo, el cuadro estático
sigue saliendo en bandas de 48 filas (23 040 bytes en el panel de 240 px), una por vuelta del bucle.
`tick()` transmite como máximo una banda o un sprite por llamada. Dos `static_assert` impiden superar
24 KiB por transferencia con estas dimensiones.

La transferencia conserva el presupuesto de bytes anterior, pero el costo de generar las curvas es nuevo.
**Pendiente en placa:** medir tiempo de dibujo, comprobar fluidez y ejecutar una captura de audio con
secuencias completas mientras se anima. La evidencia del medidor anterior en `BUILD_LOG.md`, fila 9,
no verifica el rendimiento del trazo nuevo.

Tildes: fuente `lgfxJapanGothic` de LovyanGFX (IPAGothic en formato u8g2). Su mapa de caracteres
(`Fonts/IPA/ja.map` de la librería) arranca con el rango 32–255, o sea todo Latin-1: á é í ó ú ñ ü ¿ ¡ incluidos.
Verificado en la pantalla real (2026-11-22): tildes, ñ y ¿ salen bien. Si algún día salen cuadritos, compilar con `LEND4IU_ASCII_ONLY=1` (transliteración en el firmware).

## Conformidad con el protocolo (`docs/internal/plan.md`, «Caja ESP32»)

| Regla | Qué hace el firmware |
|---|---|
| Al arrancar | `{"t":"hello","fw":"lend4iu-box/0.1"}`; se repite cada 3 s hasta recibir la primera línea de la web (la web puede abrir el puerto después del arranque) y al detectar que el host abre el puerto |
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

## Estado en la placa real (2026-11-22)

El hardware y el firmware anterior fueron flasheados y confirmados con el operador: ver `BUILD_LOG.md`
(filas 1–9) y `PINOUT.md` («Pantalla real»). La pantalla es 240×320 vertical (modo ILI9342, rot 1,
invertida, SPI 20 MHz). El flujo completo con la web está documentado en la fila 8. «Trazo vivo v2» se compiló
y flasheó en COM3 el 2026-11-22: esptool verificó los hashes de escritura y se recibió el saludo del firmware
tras reiniciar. El log de arranque pasó `protocol_check` (`hello=1`); eso verifica arranque y protocolo básico,
no legibilidad, latencia de dibujo ni continuidad del audio. La fila 11 deja esas comprobaciones pendientes.
