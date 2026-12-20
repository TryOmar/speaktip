# Voice Coach Discord Server Architect

Modular zero-dependency Discord REST v10 scripts following the Joy Ecosystem Gold Standard.

## Setup

1. Create a blank Discord server named **Voice Coach**.
2. Invite **`Joy#4607`** (`CLIENT_ID: 1538247541311930539`, Administrator permission).
3. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` and `GUILD_ID`.
4. Run scripts in order (after confirming the server blueprint):

```powershell
npm run inspect
npm run sync:roles
npm run sync:channels
npm run sync:onboarding
npm run sync:welcome
npm run post:info
npm run post:rules
npm run post:roles
npm run post:servers
```
