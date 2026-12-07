# AI Virtual Companions

A local-first app for practising spoken English with AI companions who feel like real friends: they remember you, have their own personalities and opinions, and talk with you rather than at you.

The first companion is **Elena**, a 28-year-old technology researcher from Bristol who lives in London.

> **Status: Phase 2.** Chat with Elena by text and hear her answer in her own voice (local, free). Persistent conversations, a memory inspector, a shared profile, history search, cost tracking, backups and export/import all work. Speech recognition, automatic memory, English coaching and 3D come in later phases (see [Roadmap](#roadmap)).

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

### Running it in the background

- **`Start AI Companions.bat`**: double-click to run the app in a window (close the window to stop).
- **`Start AI Companions (background).vbs`**: double-click to run it with no window; output goes to `data/app.log`. It does nothing if the app is already running.
- **`Stop AI Companions.bat`**: stops the background app.
- **Start with Windows:** press Win+R, type `shell:startup`, and put a shortcut to the `.vbs` file in the folder that opens.

To run the optimised build instead (one server, no hot reload): `npm start`, then open <http://127.0.0.1:4310>.

> Never commit `.env` or paste your API key into chats, issues or pull requests. `.env` is already ignored by git.

## Elena's voice

Companions speak with **Kokoro**, a small open voice model that runs on your computer's CPU: free, and nothing leaves your laptop.

- The first time the app starts, it downloads the model (about 90 MB) into `data/models`. The chat screen shows the progress; after that it starts in a few seconds.
- Turn voice on or off with the **Voice on/off** button on the chat screen. **Stop** silences her immediately; typing a new message also cuts her off.
- Pick a different voice or speed in **Companions → Edit → Voice and language**, with a **Preview** button.
- To turn voice off entirely, set `TTS_ENABLED=false` in `.env`. `TTS_PROVIDER=fake` plays test tones instead (useful for development).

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
| 2 | Elena's voice (local Kokoro TTS), full character editor, local-time awareness | **This release** |
| 3 | Automatic memory: extraction from conversations, hybrid retrieval, relationship state | Next |
| 4 | Local speech recognition (Moonshine / Whisper on the Intel NPU), interruption | |
| 5 | English Practice Mode and IELTS speaking practice | |
| 6 | 3D Elena (free-tool GLB model, lip sync, expressions) | |
| 7 | More companions, cloud migration option, phone access | |
