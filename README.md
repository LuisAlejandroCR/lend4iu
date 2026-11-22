# lend4iu

A bilingual credit notebook for neighbourhood shops. Dictate a credit sale or payment,
hear it read back, and explicitly confirm it by voice. The ledger calculates balances;
AI only proposes entries. Typed and manual entry remain available.

## Run

Requires Node.js 22.12 or newer.

```sh
npm ci
cp .env.example .env
npm run dev
```

Configure the public Firebase web application values and App Check settings in `.env`.
Enable Firebase AI Logic with the Gemini Developer API in your Firebase project.
Keep secrets and App Check debug tokens out of Git and production builds.
Without Firebase configuration, the app still supports a complete manual notebook.

## Voice session

1. Open the **Demo** notebook on HTTPS or localhost in a browser supporting
   `getUserMedia`, `MediaRecorder`, Web Audio and speech synthesis.
2. Use fictional customer data. Press **Start voice session** and grant microphone access.
3. Say a complete entry, for example “Rosa paid five thousand”. Pause to end the turn.
4. Listen to the customer, operation, amount and resulting balance. Say **“confirm”**
   (Spanish: **“confirmo”**) to save. The success announcement happens after persistence.
5. Say **“change the amount”**, then the new amount, to hear a fresh readback.
   **“Repeat”**, **“cancel”** and **“stop”** are also available in English and Spanish.

Recording ends automatically after a pause. Silent recordings are not submitted. Turns
are bounded to 15 seconds, and nine seconds without speech pauses the session. No audio
or transcript is persisted by the notebook. The last transcript is shown only in session UI.
The microphone closes when the session ends, the tab is hidden, the language/notebook
changes, connectivity is lost, or a correction/reset dialog interrupts the flow.

Audio transcription uses **Firebase AI Logic in the cloud**, with PCM WAV input. The
transcript then goes through the existing Firebase hybrid text extractor (prefer device,
cloud fallback). Voice is **disabled in the private notebook**: private text remains
on-device-only, with manual entry when the local model is unavailable. The browser's
speech synthesis reads the confirmation; no third-party model API is called.

A spoken confirmation authorizes only the current read-back draft, expires after
30 seconds and is consumed once. Editing the draft invalidates it. This feature is
not speaker identification or a claim of a legally binding electronic signature.

## Development demo

`/?ai=fake` exercises typed extraction with fictional fixtures and an **Unverified**
origin badge. It does not simulate a live microphone or enable real voice transcription.
Voice needs Firebase configuration and connectivity.

## Design

The responsive interface uses clay + copper, copper + tea rose, and ivory + tea rose
gradients. Review foregrounds the customer, amount and before/after balance. Additional
customer creation and notes are expandable. Both light and dark appearances are supported.
English and Spanish share one typed translation dictionary contract; status messages
also update when changing language. COP stays the notebook's currency in both languages.

## Verification

```sh
npm test
npm run build
npm run test:e2e
```

Tests cover ledger invariants, storage, the Firebase adapter, voice sequencing and
confirmation guards, plus desktop and 360 px browser flows. Screenshots are generated
in `e2e/screenshots/`. Voice tests inject microphone, speech and Firebase substitutes;
a successful automated run does not verify microphone quality, real transcription latency,
App Check credentials, or a real on-device response on the eventual demo machine.

Before recording the hackathon video, verify real Firebase audio, Spanish/English
speech playback, both inference origins, and store-noise behaviour on the demo device.
WhatsApp/Kapso delivery is not part of this change.

## References

- [Firebase audio input](https://firebase.google.com/docs/ai-logic/analyze-audio)
- [Firebase hybrid web inference](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)

Apache-2.0. See [LICENSE](LICENSE).
