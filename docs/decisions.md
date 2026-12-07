# Decision log

Short records of choices that shape the code. Newest first.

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
