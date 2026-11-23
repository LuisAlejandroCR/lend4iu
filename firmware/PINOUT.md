<!-- firmware/PINOUT.md: pines físicos de la caja ESP32-S3 de lend4iu, leídos del diagrama de cableado
     del operador (2026-11-22). Es la fuente que el firmware debe igualar (grep por GPIO).
     No es el protocolo (docs/internal/plan.md) ni la bitácora de armado (firmware/BUILD_LOG.md). -->

# Pinout — ESP32-S3 DevKitC N16R8

Fuente: diagrama de cableado del operador. Es hardware existente, no código previo. ⏳ Cada fila se
confirma en la placa real durante el armado.

| Pieza | Señal | GPIO |
|---|---|---|
| Pantalla TFT 2,8" SPI (ILI9341, 320×240) | CS | 10 |
| | DC | 9 |
| | RESET | 21 |
| | MOSI (SDI) | 11 |
| | SCK | 12 |
| | MISO (SDO) | 13 |
| | LED (retroiluminación) | 3V3 fijo |
| Táctil XPT2046 (no se usa) | T_CS / T_IRQ | 41 / 42 (T_CLK/T_DIN/T_DO comparten 12/11/13) |
| Micrófono INMP441 (I2S) | WS / SCK / SD | 6 / 5 / 4 (L/R → GND = canal izquierdo) |
| Amplificador MAX98357A (I2S) | BCLK / LRC / DIN | 15 / 16 / 17 |
| Botón (a GND, pull-up interno) | — | 7 |
| LED indicador | — | 8 |

Pines que no se usan: 0, 3, 45 y 46 (arranque), 19 y 20 (USB), 35–37 (PSRAM), RX y TX, 48 y 38 (LED RGB).

## Pantalla real (confirmado con foto, 2026-11-22)

El módulo es un TPM408-2.8 (vidrio vertical 240×320, táctil XPT2046). **No se comporta como ILI9341** aunque así
se venda: su controlador barre de forma nativa 320 de ancho, como un ILI9342. La caja lo monta **en vertical**.

| Constante (`board_config.h`, las dos copias) | Valor | Qué pasa si está mal |
|---|---|---|
| `TFT_PANEL_ILI9342` | `true` | En modo ILI9341 ninguna rotación llena el vidrio: texto cortado a la derecha, franja vacía abajo, y las tarjetas (sprite) salen triplicadas e ilegibles |
| `TFT_ROTATION` | `1` (240×320) | Otras rotaciones salen acostadas, en espejo o de cabeza |
| `TFT_INVERT` | `true` | Colores en negativo: negro se ve blanco, rojo se ve cian |
| `TFT_RGB_ORDER` | `false` | Rojo y azul cambiados |
| `TFT_SPI_HZ` | 20 MHz | 40 MHz es margen de sobra en cables; 20 MHz es lo probado |

Cómo comprobarlo de nuevo: flashear `tests/t2_screen`. Debe verse el marco blanco en los 4 lados, «ARRIBA» derecho,
franjas R G B de izquierda a derecha y abajo `rot 1 240x320`. El botón recorre las rotaciones 0..7 para diagnosticar.
Los diseños de tarjeta deben pensarse para **240 de ancho × 320 de alto**.

Parlante (MAX98357A): el canal I2S de salida se abre solo para cada pitido. Antes de `end()` se empujan 120 ms de
silencio: `write()` solo encola en el anillo DMA de 6×240 cuadros (90 ms a 16 kHz) y cerrar enseguida corta el tono (se oye un chasquido).

Micrófono (INMP441, `MIC_SHIFT` 14 = ganancia 4×): hablando cerca, algunas muestras saturan (unas pocas por cada 100 ms
de voz). El silencio queda en RMS ≈ 100 y la voz entre 300 y 4 600. Si la transcripción falla, revisar primero la nube (App Check, cuota) con el WAV
capturado antes de tocar la ganancia.

