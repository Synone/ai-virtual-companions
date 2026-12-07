# Architecture

The full proposal (comparisons, costs, roadmap) lives in the project's planning doc. This file summarises how the code is organised.

## Layers

1. **Web UI** (`apps/web`): renders and captures input, nothing else. It talks to the backend only over HTTP (and, from Phase 4, WebSocket for audio).
2. **Core backend** (`services/core`): all product logic. It runs on the user's laptop today and can be hosted later without changes to the UI.
3. **Adapters**: storage (`repositories/`) and AI services (`@avc/providers`). Business logic depends only on their interfaces.

## A conversation turn

1. The UI posts the user's text to `POST /api/conversations/:id/messages`.
2. `ConversationEngine` stores the message, checks the monthly cap, and assembles the request:
   - **Persona block** (cached): who the character is, their life story and the conversation rules.
   - **User context block** (cached): the profile and the memories this character may see.
   - **Session block**: mode (casual / practice) and the current time.
   - **History**: the last N messages (Settings → *Recent messages sent each turn*).
3. The reply streams back from the LLM provider and is forwarded to the UI as server-sent events.
4. When the stream ends (or the user presses *Stop*), the reply is stored with status `complete`, `interrupted` or `error`, and the token usage and cost are recorded.

## Memory scopes

Each memory item has a scope: `shared` (every character sees it) or `character:<id>` (only that character). Scope filtering happens in the repository query, not in the prompt, so one character can never load another's private memories. Corrections create a new item that supersedes the old one, so history is kept; deletion is permanent.

## Storage rules

- SQLite with WAL mode, foreign keys on, and an integrity check at startup.
- UUIDv7 ids and UTC ISO timestamps: portable to Postgres or any cloud store.
- Versioned migrations in `db/migrations.ts`; never edit a shipped migration.
- Derived data (keyword index now, vector index later) can always be rebuilt from source rows.
- The export bundle (`manifest` + `data`, with a SHA-256 checksum) is the backup, import and future cloud-migration format.

## Interfaces that keep vendors replaceable

| Interface | Today | Later |
|---|---|---|
| `LLMProvider` | Claude (Haiku 5.5 / Sonnet 5.5), fake provider | Any other model |
| `TTSProvider` | not used yet | Kokoro-82M, local (Phase 2) |
| `STTProvider` | not used yet | Moonshine / Whisper via OpenVINO, local (Phase 4) |
| `EmbeddingProvider` | not used yet | Local small model (Phase 3) |
| `*Repository` | SQLite | Postgres + pgvector |
| `MemoryRetriever` | pinned + keyword + importance | Hybrid vector + keyword + recency (Phase 3) |
