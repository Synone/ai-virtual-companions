# Decision log

Short records of choices that shape the code. Newest first.

## 2026-12-07 — Phase 3 decisions

**Extract after every reply, with Haiku, in the background.** Haiku 5.5 costs $0.10 per million input tokens, so reading each turn (~3,000 tokens) costs about $0.05 per hour of conversation. Fresh memories are usable on the very next turn. The work runs after the reply is sent, one job at a time, and pauses at the monthly cap. A per-conversation cursor records what has been read, so a failed call is retried after the next turn and nothing is read twice.

**The model proposes, code decides.** The model returns JSON operations (add / update / resolve) that cite short message labels (U1, A1) and memory labels (M1). Code drops anything that cites no new message, cites the wrong speaker (facts about the user must cite the user; the character's own statements must cite her), refers to an unknown memory, or repeats a known statement. Unreadable output skips the batch instead of retrying it forever.

**New memories are private to the character.** Automatic memory never writes the shared profile; the user moves a fact there with **Share**. This keeps the plan's rule that every companion only knows what the user chose to share with all of them.

**Relationship state reuses memory items.** Follow-ups (`thread`), shared moments (`moment`) and the character's own statements (`self`) are memory categories, so they get sources, editing, history and export for free. A resolved thread is marked superseded with no successor and keeps the message that resolved it.

**Episodic memory is a rolling summary per conversation**, written as the character's notes in the second person, updated every 16 messages, when a conversation is idle for 10 minutes, and when a new one starts. The last three appear in the prompt; the current conversation's summary replaces messages that have left the recent-message window.

**Stable core + per-message recall, to keep the prompt cache.** While all facts fit the budget (~1,500 tokens), they all sit in the cached system block. Beyond that, the cached block keeps pinned and important facts, and the rest are scored per message (55% vector similarity, 25% keyword rank, 12% importance, 8% recency) and attached to the latest user message as a note, which is never cached anyway.

**Embeddings: BGE small, INT8, local, in plain SQLite.** `Xenova/bge-small-en-v1.5` (384 dimensions, ~34 MB) runs through Transformers.js on the CPU. Vectors are stored as BLOBs next to their statement and compared in JavaScript, which is fast for thousands of memories. sqlite-vec is not needed at this size and is still pre-v1; the `MemorySearchIndex` interface leaves room for it. Vectors are derived data: recomputed when a statement or the model changes, never exported. A reply never waits for the model download: search falls back to keywords until it is ready.

**Claude 5.5 settings: effort "low", roomy output limits, no temperature.** Found in the first live test: Claude 5.5 models reject `temperature`, think adaptively by default, and count thinking against `max_tokens`, so a tight limit can end a response before any text (the memory calls returned nothing at 900 and 500 tokens). Every call now sends `output_config.effort: "low"` (conversation and extraction don't need deliberate reasoning, and it keeps the voice responsive), and limits are 1,200 tokens for replies, 2,500 for extraction and 1,200 for summaries. Elena's prompt still keeps replies short. A `refusal` stop reason is shown to the user instead of an empty reply.

**Summaries carry a version.** The summary cursor is stored as `v2:<message id>`; when the instructions change, older summaries are rewritten from the start. "Learn from past conversations" can also re-read conversations already read (`again`), skipping known facts.

## 2026-12-07 — Phase 2 decisions

**Kokoro runs in the backend (Node), not the browser.** ONNX Runtime for Node uses native CPU code and is faster than the browser's WebAssembly build, and it keeps one model in memory for every tab. The UI asks `POST /api/voice/speak` for one sentence at a time and gets a WAV back.

**Speak sentence by sentence while the reply streams.** The UI splits the streamed text into sentences and requests each as soon as it's complete, so Elena starts talking about one sentence after the text starts. The backend synthesises one sentence at a time (no CPU contention); the UI plays them strictly in order and prefetches the next.

**fp32 model, not q8.** Measured on the target laptop (Core Ultra 7 165U, `POST /api/voice/benchmark`): q8 needed 1.46–1.73 s per second of speech whatever the thread count, while fp32 needed 0.63–0.67 s with 6+ threads and started the first sentence in 1.2–2 s instead of ~4 s. Quantised convolutions are slow on this CPU. fp32 is ~310 MB instead of ~90 MB, downloaded once. The laptop uses fp32 with 8 threads (Settings: `voiceDtype`, `voiceThreads`).

**Whole sentences, not comma chunks.** Splitting long sentences at commas (≤110 characters) removed gaps but made the voice sound robotic, because each chunk got its own falling intonation. Chunks are now whole sentences, split at commas only beyond ~240 characters.

**Second engine: Pocket TTS for more natural speech.** Kokoro is fast but flat. Kyutai's Pocket TTS (100M parameters, CC-BY-4.0 weights) is built to run on two CPU cores and has more natural intonation. It runs in the backend on ONNX Runtime, ported from pocket-tts-js's worker (MIT), with INT8 models (~125 MB) downloaded on first use into `data/models/pocket`. A character picks it with a `pocket:<name>` voice id; bare ids stay Kokoro, so existing characters are unchanged. Pocket loads only when a character uses it. Both engines share one `LocalTTSProvider` base (loading, progress, one-at-a-time synthesis, cancellation, retuning, benchmarking). Pocket ignores the speed setting.

**Mouth driven by audio loudness.** The 2D portrait's mouth follows the measured loudness of the playing audio. Real visemes come with the 3D model in Phase 6.

**Time zones.** The browser sends the user's IANA time zone with each message, and each character can have one (`Europe/London` for Elena), so greetings fit the user's time of day and Elena can mention her own.

**Built-in character upgrades fill gaps only.** New fields for Elena (time zone) are added to an existing database on startup without overwriting anything the user edited.

## 2026-12-07 — Phase 1 decisions

**Web app first, no desktop shell.** The owner asked for a web application first. The UI runs in Chrome/Edge at localhost and the backend listens on 127.0.0.1 only. Electron or a phone web app can be added later without changing the core.

**TypeScript monorepo with npm workspaces.** One language for UI and backend keeps review simple. A Python service will be added in Phase 4 for local speech recognition, because the best local options (Moonshine, OpenVINO on the Intel NPU) are Python-first.

**Claude as the only paid service; Haiku 5.5 by default.** The owner found $30–120/month too expensive. Haiku 5.5 with prompt caching costs a few dollars a month at an hour a day. Sonnet 5.5 is one setting away, globally or per character. A monthly cap (default $5) is enforced server-side.

**Raw SQL with typed repositories instead of an ORM.** The proposal listed Drizzle. With a handful of tables, hand-written SQL behind repository interfaces is simpler to review, has no extra dependency, and keeps migrations explicit. The repository interfaces, not the query style, are what keep a future Postgres move cheap.

**Character profile stored as validated JSON.** `CharacterCard` (Zod) is stored whole in one column. New profile fields need no migration, and the same object is used by the editor, the prompt builder and the export format.

**Server-sent events for text streaming.** Simpler than WebSocket for one-way text. Closing the request interrupts the reply, and the partial text is stored with status `interrupted`. WebSocket arrives with audio in Phase 4.

**Manual memories now, automatic later.** Phase 1 lets the user add, correct, pin and delete memories, and the retriever includes pinned, keyword-matched and important items within a size budget. Automatic extraction (with source links) and vector search arrive in Phase 3.

**Elena's voice is British.** Elena is British and lives in London, so her voice profile uses a British English voice (`bf_emma` in Kokoro, Phase 2). The owner's American accent target can be served by a future American-voiced companion or by switching her voice in the editor.

**Honesty rule in every persona.** Characters never raise it themselves, but if the user sincerely asks whether they are human, they answer honestly and carry on in character.

**No secrets in the repository.** The API key lives only in `.env` (git-ignored). `.env.example` documents every setting.
