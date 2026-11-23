<!-- BUILD_LOG.md: bitácora del armado de la caja ESP32-S3 de lend4iu, una fila por pieza (prueba, resultado, quién confirmó).
     Se llena en la placa real, con el operador mirando. No es el pinout (PINOUT.md) ni la guía de compilación (README.md). -->

# Bitácora de armado

Regla: una pieza nueva se conecta solo cuando la anterior pasó. Resultado: ⏳ pendiente, PASS o FAIL con fecha.
Lo que el serie no ve (color, orientación, sonido) lo confirma el humano con una pregunta cerrada.

| Paso | Prueba | Resultado | Quién confirmó |
|---|---|---|---|
| 1. Placa sola (`tests/t1_board`) | Serie imprime `chip=ESP32-S3`, flash 16 MB, PSRAM 8 MB cada 2 s; el LED GPIO 8 parpadea | ✅ 2026-11-22: serie `ESP32-S3 rev2, flash 16 MB, PSRAM 8 MB`; LED verde parpadea ~1 s | serie + operador (vio el LED) |
| 2. Pantalla (`tests/t2_screen`) | ¿Ves tres franjas roja, verde, azul con las letras R G B? Botón: elegir la rotación que llena la pantalla y anotar su número y el color order | ✅ 2026-11-22 (tras 6 intentos, ver PINOUT «Pantalla real»): en modo ILI9341 ninguna rotación llenaba el vidrio (texto cortado, franja vacía, tarjetas ilegibles). Con `TFT_PANEL_ILI9342 = true`, rot 1 = 240×320 vertical; `TFT_INVERT = true`, `TFT_RGB_ORDER = false`, SPI 20 MHz. Foto: marco blanco en los 4 lados, «ARRIBA» derecho, R G B de izq. a der. | operador (foto) |
| 3. Botón (`tests/t3_button`) | Serie: `btn short` al toque corto, `btn long` al sostener ≥ 800 ms; el LED copia el apretón | ✅ 2026-11-22: serie `btn long`, `btn short`, `btn short`, `btn long`; LED encendido mientras se aprieta | serie + operador (vio el LED) |
| 4. Micrófono (`tests/t4_mic`) | Hablando, la barra sube; en silencio baja (rms de reposo anotado) | ✅ 2026-11-22: 75 s, 749 muestras con `MIC_SHIFT` 14. Reposo rms p10 65 / p50 120; voz hasta rms 1 500, pico 4 572 (~10× el reposo) | serie + operador (habló y calló) |
| 5. Parlante (`lend4iu-box`, `LEND4IU_BEEP=1`) | ¿Oíste el pitido al apretar el botón? | ✅ 2026-11-22: un pitido por apretón. Primer intento solo sonaba ruido: `spk.end()` cortaba el anillo DMA de 90 ms antes de sonar; ahora el canal queda abierto desde el arranque | operador (oído) |
| 6. Tarjetas de estado (`lend4iu-box`) | ¿Ves los 8 estados con sus colores y las tildes sin cuadritos? Pulso del punto en «listening» | ✅ 2026-11-22: recorrido de 8 tarjetas en 240×320 vertical, se leen bien con tildes, ñ y ¿ (foto de «¿Lo anoto así?» / `$ 12.000`) | operador (vista + foto) |
| 7. Protocolo (`lend4iu-box` + `tools/protocol_check.mjs`) | Captura del serie con el flujo completo; el verificador devuelve PASS | ✅ 2026-11-22: `protocol_check.mjs` PASS (hello=2, audio=29, audio_end seq 28, btn long) a 921600 baudios; listen 3 s → 29–30 trozos de 100 ms | serie |
| 8. Flujo con la web (A14) | Botón → «Escuchando» → habla → «Te escuché…» → botón corto confirma → «Registré» | ✅ 2026-11-22, Chrome + Web Serial COM3, libreta demo: «Fíele doce mil a doña Rosa» → «¿Lo anoto?» `$ 12.000` → corto → guardado; «Rosa abonó cinco mil» → saldo baja 5.000 (Rosa quedó en `$ 19.000` porque ya tenía 12.000 de una corrida previa: 12.000 + 12.000 − 5.000). Largo en revisión = no guarda (siguió en 19.000). Dos cortos rápidos = un solo registro (Marta `$ 1.000`). Libreta privada: tarjeta amarilla, no escucha. Nombre mal transcrito («Carlos») → no adivina, pide elegir en la web | operador |
| 9. Tarjetas animadas (`lend4iu-box`) | Renglones y círculo que respira (lista), barras con la voz real (escuchando), lápiz (pensando), monto que cuenta (revisar), arco (guardando), chulo (guardado), deslizamiento (aviso), sacudida (error); la grabación no pierde muestras | ✅ 2026-11-22: recorrido completo grabado en video por el operador, «se vio bien». Serie durante la animación: 76 trozos seguidos, `protocol_check` PASS, decodificador web sin error (7,6 s de audio en 8 s de ventana = tono de inicio + arranque) | operador (video) + serie |
| 10. Trazo vivo (`lend4iu-box`) | Fondo estable y trazo cobre que cambia entre ocho estados; nivel real del micrófono; monto fijo al revisar; captura con secuencias completas mientras se anima | ⏳ Implementado el 2026-11-22. Compilación ESP32-S3 PASS; typecheck y 250 pruebas web PASS. Pendiente flashear, inspeccionar color y legibilidad, medir tiempo de dibujo y validar audio con `protocol_check`. La fila 9 corresponde al diseño anterior | agente (compilación); pendiente operador (placa y audio) |

Versiones usadas (anotar al armar): core `esp32:esp32` 3.3.12, LovyanGFX 1.3.0, ArduinoJson 7.4.3.
Ajustes hallados en la placa real (anotar aquí): `TFT_PANEL_ILI9342` = true, `TFT_ROTATION` = 1 (240×320 vertical), `TFT_INVERT` = true, `TFT_RGB_ORDER` = false, `TFT_SPI_HZ` = 20 MHz (2026-11-22, t2 con foto).

**Nota de enlace (2026-11-22):** Windows solo enumera el CH343 (COM3, VID_1A86&PID_55D3); el
puerto USB nativo (VID 303A) no apareció. Por eso el firmware usa `Serial` por UART a 921600 baudios
(`BOX_BAUD`, que debe coincidir con `src/device/box.ts`) y el FQBN lleva `CDCOnBoot=default`.
