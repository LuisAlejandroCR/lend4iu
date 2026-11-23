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
| lend4iu-box | 2 183 899 B (69 %) | 37 284 B (11 %) |

El tamaño del firmware lo dominan las fuentes `lgfxJapanGothic` (5 tamaños); el sprite de 150 KB va en PSRAM, no en RAM estática.

## Flashear (lo hace el humano, uno por vez)

1. Conectar el cable al puerto USB nativo de la placa. `arduino-cli board list` debe mostrar el puerto (COM3 en la máquina del operador).
2. Si el puerto no aparece: es el cable o el modo de arranque, no el código. Mantener BOOT, tocar RESET, soltar BOOT y reintentar.
3. Cerrar cualquier monitor serie y cualquier pestaña de la web con la caja conectada (un puerto solo lo abre un programa).
4. `arduino-cli upload -p COM3 -b esp32:esp32:esp32s3:CDCOnBoot=default,FlashSize=16M,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB tests/t1_board`
5. Mirar `arduino-cli monitor -p COM3 -c baudrate=115200`, confirmar la prueba y anotar la fila en `BUILD_LOG.md`.
6. Repetir en el orden t1, t2, t3, t4 y por último `lend4iu-box`. Un flasheo reinicia la caja: no flashear mientras se graba un video.

## Estados y contraste

Texto sobre fondo, razón de contraste WCAG 2.x (mínimo exigido 4,5:1). «Acento» es la regla bajo el título,
el monto de `review` y los gráficos animados (medidor, lápiz, giro, visto).

| Estado | Fondo | Texto | Contraste texto | Acento | Contraste acento |
|---|---|---|---|---|---|
| idle (neutro oscuro) | `#1E2430` | `#F2F4F8` | 14,12:1 | `#9DB4D6` | 7,36:1 |
| listening (azul, medidor de voz) | `#0B3D91` | `#FFFFFF` | 10,04:1 | `#FFFFFF` | 10,04:1 |
| thinking (índigo oscuro, lápiz escribiendo) | `#2A1F4D` | `#FFFFFF` | 14,98:1 | `#FFD54A` | 10,61:1 |
| review (casi negro, monto grande) | `#10151F` | `#FFFFFF` | 18,28:1 | `#FFD54A` | 12,94:1 |
| saving (verde azulado oscuro) | `#0F3B46` | `#FFFFFF` | 12,11:1 | `#FFFFFF` | 12,11:1 |
| saved (verde oscuro) | `#0B5D1E` | `#FFFFFF` | 8,08:1 | `#FFFFFF` | 8,08:1 |
| warn (amarillo) | `#FFC107` | `#1A1A1A` | 10,68:1 | `#1A1A1A` | 10,68:1 |
| error (rojo) | `#B00020` | `#FFFFFF` | 7,33:1 | `#FFFFFF` | 7,33:1 |

Cálculo: luminancia relativa sRGB WCAG, `(L1 + 0,05) / (L2 + 0,05)`, con un script de `node` de una línea por par.
Los colores son RGB888 en el código y LovyanGFX los convierte; el orden de bytes real se confirma en la placa
con `t2_screen` (franjas R, G, B) antes de confiar en la paleta.

Tarjeta: título ≤ 18 caracteres (fuente 28, baja a 24 o 20 si no cabe), regla de acento, cuerpo ≤ 60 caracteres
con salto de línea por palabra (fuente 32, baja a 28, 24, 20 hasta que quepa). En `review` el primer `$ 12.000`
del cuerpo se dibuja aparte en fuente 40. El cuadro estático se dibuja en un sprite de PSRAM (240×320×16 bit);
el movimiento va aparte, por estado, en un sprite pequeño de RAM (se lee `width()`/`height()`, sin tamaños fijos).

Animaciones (procedurales, sin bitmaps; `Cards::tick(now)` las avanza una vez por vuelta de `loop()`):

| Estado | Qué se ve |
|---|---|
| idle | 3–4 renglones tenues (fondo un poco más claro) detrás del texto, como cuaderno; abajo un círculo que «respira» (radio sube y baja en 2 s) dentro de un anillo fijo |
| listening | 9 barras redondeadas centradas abajo, alturas según el nivel real del micrófono (`Cards::setLevel(rms)` desde `serviceMic()`); escala logarítmica (ruido de cuarto ~100 = barras bajas, voz 300–4600 = llenas), ataque rápido, caída lenta y desfase por barra |
| thinking | línea punteada que crece sobre un renglón con un lápiz en la punta, ciclo de 1,4 s (1,2 s escribiendo + pausa); sustituye a los tres puntos |
| review | el monto cuenta de `$ 0` al valor en 500 ms con freno suave, con puntos de miles; si no es un monto simple (coma decimal, más de 12 cifras) se dibuja fijo. Abajo, franja de 36 px: pastilla corta «corto» y pastilla larga «largo» (apretón corto y largo) |
| saving | arco que gira (0,9 s por vuelta) sobre un aro tenue |
| saved | visto de 6 px dibujado trazo por trazo en 350 ms; queda fijo |
| warn | el cuerpo sube 20 px desde abajo en 200 ms; el título queda quieto |
| error | el contenido tiembla ±6 px, 3 ciclos en 300 ms, y se asienta |

Todas terminan en un cuadro estático limpio; un `show` nuevo cancela la animación en curso. Sin `delay()` en el código de dibujo.

Regla de tiempo (el micrófono tiene un anillo DMA de 90 ms y el empuje de 240×320 a 20 MHz tarda ~60 ms): mientras
la tarjeta es `listening` nunca se empuja el cuadro entero. El cuadro estático de `listening` sale en 7 bandas de
48 filas (23 KB, ~9 ms) una por vuelta, y el medidor es un sprite de 176×64 (22,5 KB, ~9 ms) cada 40 ms como máximo.
`tick()` hace a lo sumo un empuje por llamada, así que dibujar bloquea ≲ 12 ms (empuje + copia del fondo + trazado),
bajo el límite de 25 ms. Los empujes de cuadro entero o grandes (`error`, `warn`) solo ocurren en estados que no graban.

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

Flasheado y confirmado con el operador: ver `BUILD_LOG.md` (filas 1–7) y `PINOUT.md` («Pantalla real»). La pantalla
es 240×320 vertical (modo ILI9342, rot 1, invertida, SPI 20 MHz); las tarjetas se diseñan para ese tamaño. Fila 8
(flujo completo con la web, fiado y abono por voz confirmados con el botón) ✅.
