# Modules

The product brief defines 12 modules. This is where each one lives.

| # | Module | Location | Status |
|---|---|---|---|
| 1 | Character Management | `modules/characters`, `routes` (characters) | Phase 1 |
| 2 | Character Personality and Configuration | `@avc/contracts` `CharacterCard`, `modules/characters/seed` | Phase 1 |
| 3 | AI Conversation Engine | `modules/conversation` (engine, prompt) | Phase 1 (text) |
| 4 | Memory Management | `modules/memory`, `MemoryRepository` | Phase 1 manual, Phase 3 automatic |
| 5 | Shared User Profile | `SettingsRepository.getProfile`, shared-scope memories | Phase 1 |
| 6 | Real-Time Voice Processing | `modules/voice`, `@avc/providers` speech interfaces | Phase 2 (TTS), Phase 4 (STT) |
| 7 | English Evaluation | `modules/english` | Phase 5 |
| 8 | IELTS Simulation | `modules/ielts` | Phase 5 |
| 9 | 3D Character Rendering | `apps/web/src/components/Portrait.tsx` (2D now) | Phase 6 (3D) |
| 10 | Conversation History | `ConversationRepository`, `routes` (history) | Phase 1 |
| 11 | Data Storage and Migration | `db/`, `repositories/`, `modules/data` | Phase 1 |
| 12 | User Interface | `apps/web` | Phase 1 shell |

Rule: modules depend on interfaces (`repositories/types.ts`, `@avc/providers`), never on SQLite or a vendor SDK directly.
