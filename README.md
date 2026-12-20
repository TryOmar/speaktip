# SpeakTip

![SpeakTip Acoustic Atelier Preview](docs/speaktip-hero.gif)

Real-time spoken English coaching in two local-first apps: an **in-browser offline studio** at **[speaktip.vercel.app/app](https://speaktip.vercel.app/app/)** (zero install, zero sign-up, works offline) and a **Windows Desktop Studio** (`desktop/`) for 24/7 private listening across Discord calls and meetings.

Built to be **free, ad-free, and privacy-first**: recordings, transcripts, and learning journals stay on your own machine.

## Monorepo Layout

| Directory | Purpose |
| --- | --- |
| `web-pwa/` | Vite + React 19 offline-ready PWA studio (`speaktip.vercel.app/app/`), reusing `web/src/lib/` with IndexedDB storage, built-in offline coach, Ollama, and optional BYO Groq |
| `website/` | Acoustic Atelier landing page, privacy policy, Remotion motion assets, and compiled `/app/` studio deployed on Vercel |
| `desktop/` | Windows Python / PyQt6 app with CUDA `faster-whisper`, Silero VAD, dual-track mic + Discord capture, echo cancellation, and Groq / Ollama coaching |
| `web/` | Full local Next.js 16 + Drizzle/SQLite studio and shared pure-TypeScript coaching engine (`web/src/lib/`) |
| `discord/` | Modular Discord server architect scripts (Joy Ecosystem Gold Standard) |
| `docs/` | GitHub README preview GIF and docs assets |

## Quick Start

### Web Studio (`web/`)
```powershell
cd web
copy .env.example .env.local
# Add your free GROQ_API_KEY, or keep ACTIVE_BACKEND=ollama for offline use
npm install
npm run dev
```
Open `http://localhost:3000` in **Chrome** or **Microsoft Edge**.

### Desktop Studio (`desktop/`)
```powershell
cd desktop
copy .env.example .env
.\run_coach.bat
```
Or run tests:
```powershell
$env:PYTHONIOENCODING = "utf-8"
.\.venv\Scripts\python.exe -m pytest tests -q
```
*(Known pre-existing test note: `tests/test_gui_flow.py::test_timeline_newest_at_top_and_bidi` currently fails because `DashboardView.add_transcript` intentionally filters out `lang == "ar"` segments from the English activity timeline.)*

## Contributing & Support

- **Open Source:** Contributions and ideas are welcome. Please reach out on [Discord](https://discord.gg/g299X7QjFk) first to align on scope before opening large pull requests.
- **Support:** If SpeakTip helps you speak more confidently, you can support ongoing development on [Buy Me a Coffee](https://buymeacoffee.com/tryomar). Supporters are added manually to the supporters wall and receive the `Supporter` Discord role.
- **Privacy:** Zero accounts, zero tracking, zero ads. See [`website/privacy.html`](website/privacy.html).

## Links

- **Website:** https://speaktip.vercel.app/
- **Privacy Policy:** https://speaktip.vercel.app/privacy
- **Discord:** https://discord.gg/g299X7QjFk
- **GitHub:** https://github.com/TryOmar/speaktip
- **Support:** https://buymeacoffee.com/tryomar
- **Contact:** tryomarabbas@gmail.com
