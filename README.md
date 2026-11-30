<!-- README.md: portada bilingüe de lend4iu (español primero, inglés después): qué es, highlights, cómo funciona,
     estado, límites, cómo correrlo, uso de IA, referencias y equipo. No contiene el plan ni los criterios
     (docs/internal/plan.md, privado), ni el texto de Devpost, ni el firmware en detalle (firmware/README.md). -->

<p align="center"><img src="docs/media/banner.jpg" alt="lend4iu: la libreta de fiado, con IA que propone y nunca decide" width="900"></p>

<p align="center">
  <a href="https://lend4iu.pages.dev"><img src="docs/media/notebook-confirm.jpg" alt="The lend4iu notebook on a shop counter: an AI proposal written in pencil with an 'In the cloud' stamp, and a paper slip asking to confirm a 12,000 COP credit sale to Rosa" width="760"></a>
</p>
<p align="center"><sub>La libreta viva: la IA propone a lápiz, la persona confirma, el código calcula el saldo · The living notebook: the AI proposes in pencil, a person confirms, code computes the balance. Datos ficticios · Fictional data.</sub></p>

<h1 align="center">lend4iu</h1>

<p align="center">
  <b>La libreta de fiado de la tienda de barrio, ahora con IA híbrida que propone y nunca decide.</b><br>
  The corner shop's credit notebook, now with hybrid AI that proposes and never decides.
</p>

<p align="center">
  <a href="https://lend4iu.pages.dev"><img src="https://img.shields.io/badge/web-lend4iu.pages.dev-8b4d42?logo=cloudflarepages&logoColor=white" alt="Web: lend4iu.pages.dev"></a>
  <img src="https://img.shields.io/badge/%23BuildHybridAI-2026-c27e5f" alt="#BuildHybridAI 2026">
  <img src="https://img.shields.io/badge/Firebase%20AI%20Logic-hybrid-ffa000?logo=firebase&logoColor=white" alt="Firebase AI Logic hybrid">
</p>
<p align="center">
  <img src="https://img.shields.io/badge/Preact-10.27-673ab8?logo=preact&logoColor=white" alt="Preact 10.27">
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9">
  <img src="https://img.shields.io/badge/Vite-7.1-646CFF?logo=vite&logoColor=white" alt="Vite 7.1">
  <img src="https://img.shields.io/badge/tests-283%20unit%20%C2%B7%2045%20e2e-2ea44f" alt="Tests: 283 unit, 45 e2e">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-0f766e" alt="License: Apache-2.0"></a>
</p>

<p align="center"><b><a href="#español">Español</a> · <a href="#english">English</a></b></p>

---

## Español

**Para quién.** Para quien atiende una tienda de barrio y fía: anota en un cuaderno de papel, con las manos
ocupadas, mientras atiende la fila. Los abonos se olvidan, los saldos se discuten y nadie tiene tiempo de
teclear en una app.

**Qué hace.** lend4iu es esa misma libreta, en la web. Se dice o se escribe lo que pasó («Fíele doce mil a
Rosa»), la IA propone el movimiento **a lápiz** con su origen a la vista (en el equipo, en la nube, manual),
una hojita pregunta «¿Confirmo?» y, solo cuando la persona confirma, un colibrí de cobre lo pasa a tinta.
El saldo lo calcula el código del libro, nunca el modelo.

### Highlights

- **La IA propone, la persona decide.** Ningún movimiento se guarda sin confirmación humana; una frase
  ambigua («pagó todo», dos Rosas, sin monto) nunca se guarda sola.
- **Firebase AI Logic híbrido.** Primero el modelo en el equipo (Gemini Nano), con respaldo en la nube; cada
  borrador muestra de dónde salió.
- **Libreta privada que nunca va a la nube.** Solo en el equipo o a mano; se abre con un candado.
- **Funciona sin red.** PWA instalable que anota a mano sin conexión; los datos viven en el equipo
  (IndexedDB).
- **Cajita USB opcional.** Un ESP32-S3 por Web Serial: botón para hablar, pantalla con «¿Confirmo?» y un
  espejo de esa pantalla junto a la libreta. La web funciona igual sin ella.
- **Menos a más.** «Corregir último movimiento» aparece solo después de guardar; el filtro, solo cuando la
  página se llena; el historial completo sale en CSV.

**Probar:** <https://lend4iu.pages.dev> en Chrome de escritorio, sin cuenta, con datos ficticios.
Uso de IA y equipo: ver [AI use](#ai-use) y [Team](#team--equipo).

---

## English

**Who it is for.** Corner-shop owners who sell on credit (*fiado*) and keep it in a paper notebook, with
their hands busy serving the line. Payments get forgotten, balances get disputed, and nobody has time to
type into an app.

**What it does.** lend4iu is that same notebook, on the web. You say or type what happened ("Put twelve
thousand on Rosa's tab"); the AI proposes the entry **in pencil** with its origin stamped on it (on device,
in the cloud, manual); a paper slip asks "Confirm?"; and only when a person confirms does a copper
hummingbird ink it. The balance is computed by the ledger code, never by the model.

### Highlights

- **AI proposes, a person decides.** Nothing is saved without human confirmation. An ambiguous phrase ("paid
  it all", two Rosas, no amount) never saves on its own, and a double click never saves twice.
- **Hybrid Firebase AI Logic.** On-device first (Gemini Nano), cloud fallback; every draft shows where it came
  from (`inferenceSource`).
- **A private notebook that never touches the cloud.** On-device only or manual; it opens behind a padlock.
- **Works offline.** An installable PWA that saves manual entries without a connection; data stays on the
  device (IndexedDB).
- **Optional USB box.** An ESP32-S3 over Web Serial: press to talk, its screen asks "¿Confirmo?", and the web
  shows a live mirror of that screen next to the notebook. The web works the same without it.
- **Less to more.** "Correct last movement" appears only after a save, the filter only when the page is full,
  and the full history leaves as CSV.

### How it works

```text
voice or text ──► Firebase AI Logic (hybrid: on device first, cloud fallback)
                    │  proposes fields only: kind, customer, amount
                    ▼
            pencil line + "Confirm?" slip  ──►  a person confirms (screen or box button)
                    ▼
            src/ledger computes the balance ──► IndexedDB on the device
Private notebook: on device only, or manual. It never calls the cloud.
```

| Piece | Where |
|---|---|
| Ledger core: charges, payments, reversals, balance, idempotent drafts | `src/ledger/` |
| Storage, one transaction per operation | `src/storage/` (IndexedDB) |
| Hybrid extractor, origin stamp, private-mode guard | `src/ai/` (`firebase.ts`) |
| Voice session (cloud transcription, spoken read-back) | `src/voice/`, `src/ui/VoiceControl.tsx` |
| The notebook, confirmation sheet, dock | `src/ui/NotebookView.tsx`, `src/ui/ReviewForm.tsx` |
| USB box: protocol, Web Serial, screen mirror | `src/device/`, `src/ui/useBox.ts`, `src/ui/BoxScreen.tsx`, `firmware/` |
| Offline backup | `public/sw.js` |

### Status

| Part | State |
|---|---|
| Notebook web app (demo and private books, ES/EN, CSV, reversals) | done, deployed at <https://lend4iu.pages.dev> |
| Hybrid extraction with origin stamp | done; a real `in_cloud` response is verified on the deployed site |
| Voice session | done; needs Firebase and a connection |
| Offline PWA (manual entry) | done, covered by a production-build e2e test |
| ESP32-S3 USB box | done, firmware in `firmware/`, tested with the real device |
| Tests | 283 unit and 45 Playwright e2e (desktop, 360 px mobile, production PWA offline) passing |

### Limits

- A real **on-device** (Gemini Nano) response depends on the browser and hardware; so far only the cloud origin
  has been captured on the deployed site.
- Voice transcription runs in the cloud and is disabled in the private notebook.
- The USB box needs desktop Chrome (Web Serial); it is optional.
- Background photos of the shop are generated illustrations, and all data is fictional.

### How to run

Requires Node.js 22.12 or newer.

```sh
npm ci
cp .env.example .env      # public Firebase web values and App Check settings
npm run dev               # http://localhost:5173 ; /?ai=fake uses fictional fixtures without Firebase
npm run typecheck
npm test                  # unit tests
npm run test:e2e          # Playwright: desktop, 360 px mobile, production PWA offline
npm run build             # dist/ for Cloudflare Pages
```

Without Firebase configuration the app still works as a complete manual notebook. Keep secrets and App Check
debug tokens out of Git and out of production builds (the debug token is read only in development).

### Deployment

Static site on **Cloudflare Pages** at <https://lend4iu.pages.dev>, published from `main` with
`npx wrangler pages deploy dist --project-name lend4iu --branch main`. Security headers live in
`public/_headers`. The handwriting font (Kalam, SIL OFL 1.1) is self-hosted in `public/fonts/`, so the app
never calls a font CDN.

### AI use

This project uses AI assistants. **Gemini** produced the UI reference images and the blurred shop background
photos (`public/notebook/`), which are illustrations. **Claude Code** was used for design iterations, code
(ledger, storage, hybrid AI adapter, UI, firmware), tests and documents, with subagents for parallel parts.
At runtime the app uses **Firebase AI Logic** (Gemini, on device and in the cloud) only to propose fields; the
ledger code computes every balance. The team reviews each module and can explain and change it live.

## References

- [Firebase AI Logic: hybrid inference on the web](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)
- [Firebase AI Logic: audio input](https://firebase.google.com/docs/ai-logic/analyze-audio)
- [Chrome: Web Serial API](https://developer.chrome.com/docs/capabilities/serial)
- [Kalam font, Indian Type Foundry, SIL Open Font License 1.1](public/fonts/Kalam-OFL.txt)

## Team · Equipo

Luis Cardenas ([@LuisAlejandroCR](https://github.com/LuisAlejandroCR)): product, web app, hybrid AI, USB box
firmware and hardware. *Producto, app web, IA híbrida, firmware y hardware de la cajita.*

## License

[Apache-2.0](LICENSE)
