# SpeakTip

Real-time spoken English coaching in two local-first apps: a **Windows Desktop Studio** (`desktop/`) for 24/7 private listening across calls and apps, and a **Web Studio** (`web/`) for live practice, teleprompter reading, audio replay, shadowing drills, and flashcards.

Built to be **free, ad-free, and privacy-first**: recordings, transcripts, and learning journals stay on your own machine.

## Monorepo Layout

| Directory | Purpose |
| --- | --- |
| `desktop/` | Windows Python / PyQt6 app with CUDA `faster-whisper`, Silero VAD, dual-track mic + Discord capture, echo cancellation, and Groq / Ollama coaching |
| `web/` | Next.js 16 + React 19 + Drizzle/SQLite local practice studio with browser speech recognition, teleprompter, sentence replay, shadowing scorer, SM-2 flashcards, and analytics |
| `website/` | Zero-build static landing page and privacy policy deployed on Vercel |
| `discord/` | Modular Discord server architect scripts (Joy Ecosystem Gold Standard) |
| `marketing/` | Launch scripts, storyboards, thumbnails, and media configs |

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
