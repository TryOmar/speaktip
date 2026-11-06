<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
---

# AI Agent Workflow & Git Commit Guidelines

All AI agents working in this repository must strictly adhere to the following workflow, staging, and commit rules. Never conclude any task or session leaving uncommitted changes or an unclean working tree behind.

## 1. Always Review & Commit Completed Work

Before concluding any user request, subtask, bugfix, or feature implementation:
1. **Never leave uncommitted work**: Ensure all created, modified, or deleted files relevant to your task are committed into git history.
2. **Review git diffs**: Run `git status` and `git diff` (or `git diff --cached`) to verify that all changes are intentional, correctly scoped, and free of extraneous debug logs or temporary edits.
3. **Verify clean working tree**: Before signaling completion, verify that:
   ```bash
   git status --porcelain
   ```
   returns empty output (with the only exception being untracked local environment secrets or internal agent session metadata that must remain ignored/uncommitted).

## 2. Conventional Commits Specification

Every commit message in this repository must follow the [Conventional Commits](https://www.conventionalcommits.org/) specification:

```
<type>(<scope>): <short imperative description>

[optional body explaining rationale and context]
```

### Allowed Types
- **`feat`**: New features or capabilities (e.g., `feat(coach): add streaming persona test message generator`)
- **`fix`**: Bug fixes or defect remediation (e.g., `fix(stt): reset emitted word cursor on recognition restart`)
- **`refactor`**: Code restructuring without behavioral changes (e.g., `refactor(audio): extract false-start detection into isolated gate`)
- **`test`**: Adding, updating, or fixing unit and integration tests (e.g., `test(persona): add edge-case tests for malformed voice URIs`)
- **`docs`**: Documentation only updates (e.g., `docs(audit): add transcription engine audit findings`)
- **`chore`**: Maintenance, build tooling, dependency adjustments (e.g., `chore(deps): update dependencies`)
- **`perf`**: Performance optimizations (e.g., `perf(render): memoize SentenceBlockCard to prevent audio-meter re-render flutter`)
- **`style`**: Code style/formatting changes that do not affect logic (e.g., `style(theme): standardize border radius tokens`)

### Scopes
Use concise, lowercase nouns representing the affected domain or subsystem:
- `coach` — AI coaching prompts, diff validation, grammar analysis
- `studio` — Main studio UI, practice controls, teleprompter, cards
- `audio` — Audio capture, MediaRecorder, AudioContext, audio meter, false-start gate
- `stt` — Web Speech recognition engine, lifecycle, speech-to-text
- `tts` — Speech synthesis, voice persona extraction, voice preview
- `journal` — Daily learning journal, shadowing drills, session history
- `db` — SQLite schema, Drizzle ORM queries, migrations
- `config` — Project configuration, TypeScript, Tailwind, ESLint
- `quality` — Multi-module fixes, lint fixes, type hardening

### Subject Line Rules
- Use lowercase imperative mood: "add", "fix", "implement", "update" (NOT "added", "fixes", "implementing").
- Do NOT end the subject line with a period (`.`).
- Keep the subject line under 72 characters.

## 3. Atomic, Logical Staging Discipline

- **Stage logically**: Do not lump unrelated modifications across disparate domains (e.g. audio engine refactor + UI CSS tweaks + package updates) into a single omnibus commit.
- **Group related files**: Create focused, atomic commits where each commit represents a single cohesive logical unit of work.
- **Maintain bisectability**: Every commit should leave the codebase in a building, functional state.

## 4. Pre-Commit Quality Verification Gate

Never commit broken code. Before running `git commit`, agents must execute and pass the project validation suite:
1. **Unit & Integration Tests**:
   ```bash
   npm test
   ```
   All tests must pass (0 failures).
2. **Linter**:
   ```bash
   npm run lint
   ```
   Must exit with code 0 without errors.
3. **Type Check**:
   ```bash
   npx tsc --noEmit
   ```
   Must compile cleanly with 0 TypeScript errors.

## 5. Security & Excluded Files (What NEVER to Commit)

AI agents must NEVER stage or commit:
- **Secrets & Credentials**: `.env`, `.env.local`, API keys (e.g., `GROQ_API_KEY`), tokens, or credentials.
- **Local Databases & WAL Files**: `data/*.db`, `data/*.db-wal`, `data/*.db-shm` or any local SQLite runtime data.
- **Build Artifacts & Caches**: `.next/`, `*.tsbuildinfo`, `next-env.d.ts`, `node_modules/`, or temporary test dumps.
- **Untracked Scratch Files**: Temporary debug scripts, throwaway files, or OS files (`.DS_Store`, `Thumbs.db`).
- **Internal Agent Session State**: `.agents/teamwork/` scratchpads and coordination metadata (unless explicitly instructed by the user).

## 6. End-of-Turn Agent Checklist

Before signaling completion or returning control to the user/orchestrator, run through this checklist:
- [ ] Tests pass: `npm test` runs with 0 errors.
- [ ] Static checks pass: `npm run lint` and `npx tsc --noEmit` report 0 errors.
- [ ] Diffs inspected: `git status` and `git diff` reviewed for unintended changes.
- [ ] Atomic staging: Changes grouped and staged with `git add <file1> <file2>`.
- [ ] Conventional Commit message: `git commit -m "<type>(<scope>): <description>"`.
- [ ] Clean working tree confirmed: `git status --porcelain` shows no remaining uncommitted work.
