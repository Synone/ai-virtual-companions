# AI Virtual Companions

A local-first app for practising spoken English with AI companions who feel like real friends: they remember you, have their own personalities and opinions, and talk with you rather than at you.

The first companion is **Elena**, a 28-year-old technology researcher from Bristol who lives in London.

> **Status: Phase 3.** Chat with Elena by text and hear her answer in her own voice (local, free). She remembers what you tell her: facts, follow-ups and your past conversations, each memory linked to where it came from. Persistent conversations, history search, cost tracking, backups and export/import all work. Speech recognition, English coaching and 3D come in later phases (see [Roadmap](#roadmap)).

## Quick start (Windows 11)

1. **Install the tools** (one time):
   - [Node.js 22 LTS](https://nodejs.org/) (the installer's defaults are fine)
   - [Git for Windows](https://git-scm.com/download/win)
2. **Get the code** in PowerShell:
   ```powershell
   git clone https://github.com/Synone/ai-virtual-companions.git
   cd ai-virtual-companions
   npm install
   ```
3. **Add your Claude API key:**
   ```powershell
   copy .env.example .env
   notepad .env
   ```
   Paste your key after `ANTHROPIC_API_KEY=` and save. Create the key in the [Claude Console](https://platform.claude.com), and set a monthly spend limit there too.
   Without a key, the app runs in **offline test mode** with canned replies, which is useful for trying the interface at no cost.
4. **Run it:**
   ```powershell
   npm run dev
   ```
   Open <http://127.0.0.1:5173> in Chrome or Edge.

To run the optimised build instead (one server, no hot reload): `npm start`, then open <http://127.0.0.1:4310>.

> Never commit `.env` or paste your API key into chats, issues or pull requests. `.env` is already ignored by git.

## Elena's voice

Companions speak with a small open voice model that runs on your computer's CPU: free, and nothing leaves your laptop. There are two:

- **Kokoro** (default): fast and clear, with British and American voices.
- **Pocket TTS** by Kyutai: more natural intonation. It downloads (about 125 MB) the first time a companion uses one of its voices. Its voices are listed under "Pocket TTS" in the voice menu. Voices and model © Kyutai, CC-BY-4.0.

- The first time the app starts, it downloads the model (about 310 MB) into `data/models`. The chat screen shows the progress; after that it starts in a few seconds.
- Turn voice on or off with the **Voice on/off** button on the chat screen. **Stop** silences her immediately; typing a new message also cuts her off.
- Pick a different voice or speed in **Companions → Edit → Voice and language**, with a **Preview** button (Pocket TTS ignores the speed).
- To turn voice off entirely, set `TTS_ENABLED=false` in `.env`. `TTS_PROVIDER=fake` plays test tones instead (useful for development).

## Memory

Companions remember you the way a friend would:

- **Facts about you.** After each reply, Claude Haiku reads the new messages and saves lasting facts ("has a younger sister named Mai"). Facts about you come only from your own words, and each one links to the message it came from (**Memory → source**). When you correct something ("actually I moved jobs"), the old fact is kept as history and the new one replaces it.
- **Follow-ups and shared moments.** Upcoming events become reminders ("Ask how the interview went"), resolved once you've told her. Running jokes and things Elena said about her own life are kept too, so she stays consistent.
- **Past conversations.** Each conversation gets a short summary from Elena's point of view, so she knows what you talked about last time.
- **Recall.** While her memory is small, everything is in her context. As it grows, the most important facts stay and the rest are searched for each message: a small local model (~34 MB, downloaded on first start) finds related facts by meaning, together with keyword search, importance and recency.
- **Privacy between companions.** Each companion's memories are private to her. **Share** moves a fact to the shared profile, which every companion sees and only you edit.
- **Your existing chats.** **Memory → Learn from past conversations** reads conversations from before automatic memory existed.
- Turn automatic memory off in **Settings**. It costs about $0.05 per hour of conversation with Haiku and counts towards the monthly cap.

## Costs

Claude is the only paid service. Defaults keep it cheap:

- **Claude Haiku 5.5** is the default model (about $0.08 per hour of conversation by our estimate). You can switch to **Claude Sonnet 5.5** per companion or globally in Settings for richer conversation (about $0.55/hour).
- A **monthly spending cap** (default $5) blocks paid replies once reached. Change it in Settings.
- Settings shows this month's spend, replies and tokens. Costs are computed from the [published prices](https://platform.claude.com/docs/en/about-claude/pricing) in `packages/providers/src/pricing.ts`.
- Prompt caching is on: the stable parts of each request (Elena's persona, what she knows about you, earlier messages) are billed at the cache rate after the first turn.

## Your data

Everything stays on your computer in `data/` (ignored by git):

| What | Where |
|---|---|
| Database (companions, conversations, memories, settings, usage) | `data/app.db` |
| Automatic backups (daily, before imports, before upgrades; last 14 kept) | `data/backups/` |

- **Back up now:** Settings → *Back up now*, or `npm run backup`.
- **Export / import:** Settings → *Export everything (JSON)* gives you one portable file. *Import* replaces all current data with a file's contents (a backup is taken first).
- **Restore a backup:** stop the app, then `npm run restore` to list backups and `npm run restore -- <name>` to restore one. The previous database is kept as `app.db.before-restore`.
- **Recovering data:** if the database is ever damaged, the app restores the newest healthy backup automatically at startup and keeps the damaged file for inspection.

Only the **text** of your conversation is sent to Claude, and only when you send a message. The backend listens on `127.0.0.1` only, so other devices on your network can't reach it.

## Project layout

```
apps/web            Browser UI (React + Vite)
services/core       Local backend (Fastify + SQLite): characters, conversations, memory, data
  src/db            Connection and versioned migrations
  src/repositories  Data-access interfaces + SQLite implementation
  src/modules       The product modules (see src/modules/README.md)
packages/contracts  Shared types and validation (Zod), used by UI and backend
packages/providers  Adapters for AI services (Claude, fake provider, speech interfaces)
docs/               Architecture notes and decision log
```

## Development

| Command | What it does |
|---|---|
| `npm run dev` | Backend + UI with hot reload |
| `npm test` | Backend and provider tests (Vitest) |
| `npm run typecheck` | TypeScript checks for every package |
| `npm start` | Build the UI and serve everything from the backend |

Architecture and decisions: [`docs/architecture.md`](docs/architecture.md), [`docs/decisions.md`](docs/decisions.md).

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: storage, migrations, backup/export, Claude provider, app shell | Done |
| 2 | Elena's voice (local Kokoro and Pocket TTS), full character editor, local-time awareness | Done |
| 3 | Automatic memory: extraction from conversations, hybrid retrieval, relationship state | **This release** |
| 4 | Local speech recognition (Moonshine / Whisper on the Intel NPU), interruption | Next |
| 5 | English Practice Mode and IELTS speaking practice | |
| 6 | 3D Elena (free-tool GLB model, lip sync, expressions) | |
| 7 | More companions, cloud migration option, phone access | |
