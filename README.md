# FLUX

> A WhatsApp assistant by **Nyx**.

![NYX banner](assets/nyx-banner.png)

**WhatsApp bot — phase 2: linked session + commands.**
Pairs your WhatsApp Business account, keeps the session alive, and answers `nox` commands from anyone in the chat.

---

## Quick start

Requirements: **Node.js ≥ 20**, git.

```bash
cd "C:/Nox Bot"
npm install     # already done if you cloned this as-is
npm start
```

Then pick **one** of two link methods:

### Method A — QR code (default)

1. `npm start` prints a QR code in the terminal.
2. On your phone: **WhatsApp Business → Linked devices → Link a device**.
3. Scan the QR. When you see `linked to WhatsApp — session saved`, you're done.

### Method B — pairing code (no camera)

```bash
cp .env.example .env
# edit .env → set PAIRING_NUMBER=6281234567890   (your number, digits only)
npm start
```

An 8-character code is printed instead of a QR. On your phone:
**WhatsApp Business → Settings → Linked devices → Link with phone number** → type the code.

### Stop / restart / logout

| Action | Command |
|---|---|
| Stop the bot | `Ctrl+C` (session is kept) |
| Start again | `npm start` (no re-scan needed) |
| Unlink locally | `npm run logout` |
| Full re-link | `npm run logout`, then remove the device from your phone's Linked devices list, then `npm start` |

---

## How it stays low-risk

Honest framing first: **no unofficial client can promise a literal 100% guarantee** — that guarantee only exists with Meta's official WhatsApp Business Cloud API. What phase 1 *does* do is make the connection itself indistinguishable from a normal WhatsApp Web/desktop link, which is the highest-risk moment for any bot:

1. **Persistent session** — you link once; credentials are reused forever. No repeated QR handshakes (the classic ban trigger).
2. **Single-instance lock** — two processes on one session churn the login and look exactly like abuse. A second instance is refused with a clear message; a stale lock from a crash self-heals on next start.
3. **Exponential backoff + jitter** on reconnect — recovers like a client that lost signal, never like a script hammering servers.
4. **No logout loop** — if WhatsApp reports the session dead, the bot wipes locally and exits with instructions instead of auto-re-pairing in a loop.
5. **Standard client fingerprint** — `Windows / Chrome`, the same presentation as the official WhatsApp desktop.
6. **Discreet presence** — `markOnlineOnConnect: false`, `syncFullHistory: false`: no 24/7 "online" flag, no bulk history pull on connect.
7. **Pairing-code mode** — fewer QR regenerations than QR-only flows.
8. **Quiet logs** — Baileys' own chatter muted to `warn`; your terminal stays readable.
9. **Phase discipline** — this version *sends nothing*. No messages = no spam signals. Sending rules (rate caps, human-paced jitter, no bulk) land in phase 2, not before.

> The moment you start sending messages, behavior matters more than code. Phase 2 must ship with hard rate limits before any real traffic.

If you need guaranteed ToS compliance for production, wire the official [WhatsApp Business Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api) instead — the trade-off is Meta dashboard setup (app, token, webhook) and the 24-hour customer-service window.

---

## Commands

Global prefix `nox` — works as `nox`, `Nox`, `NOX`. **Anyone in the chat can use it** (your own number, friends, group members). Just type it in any WhatsApp chat with this account:

| Command | What it does |
|---|---|
| `flux menu` | interactive button menu — 8 commands in 3 sections, tap a row |
| `flux info` | status card: number, name, platform, uptime, lag, session, owners |
| `flux speed` | event-loop lag + CPU — the honest "speed" reading |
| `flux runtime` | uptime, start time, memory, node version |
| `flux status` | socket state, connected-for, restarts, last error |
| `flux limit` | the rate limits actually enforced, read from the same constants the handler uses |
| `flux help` | list of commands |
| `flux owner` | owner contacts — **owner-only** |
| `flux note <text>` | save a note for this chat · `flux note` reads · `flux note clear` deletes |

Every text reply **quotes the message that triggered it**, so you can always see
which command a reply belongs to.

Buttons are real WhatsApp list messages (`listMessage`) — taps come back as
`listResponseMessage` and are routed to the same command as typing the prefix.

### Owners

Owner = your number `+6281802152298` plus the contacts you shared. Owner-only
commands answer for owners and politely refuse everyone else. Edit the list in
`.env`:

```
OWNER_NUMBERS=6281802152298,6288201767912,6288905164526,6283831459585,447519404459,79966670320
```

Example reply:

```
[nox] *FLUX* — online
─────────────────
number: +6283831459585
name: NYX
platform: android
uptime: 4h 12m
session: linked (./auth)
runtime: node v24.19.0 · baileys 7.0.0-rc14
commands: nox info · nox help
```

Reply-safety built into every command: every reply carries an internal `[nox]` tag so the bot can never answer itself, replies are human-paced (0.8–2.5 s) and serialized one at a time, and each chat has a 3 s cooldown so command spam can't become message spam. Broadcast chats (`status@broadcast`) are ignored.

---

## AI

The brain and the media come from different places, because **no free OpenRouter
model outputs images or video** (verified across all 22 free models).

| Job | Provider | Free? |
|---|---|---|
| Chat, reasoning, 1M context | OpenRouter — `nvidia/nemotron-3-ultra-550b-a55b:free` | ✅ free tier, ~3s |
| Images | Pollinations | ✅ works with a free key |
| Audio / video | Pollinations | ⚠️ needs pollen credits |
| PDF · DOCX · PPTX · XLSX · HTML · QR · stickers | rendered locally (pdfkit, docx, pptxgenjs, xlsx, sharp, resvg) | ✅ free forever |

> `thinkingmachines/inkling:free` also has 1M context but OpenRouter locks it to
> coding harnesses, so it 403s inside a bot. `flux aimodels` shows the live status.

```bash
# .env
OPENROUTER_API_KEY=sk-or-v1-...
AI_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
POLLINATIONS_KEY=sk_...      # https://enter.pollinations.ai
```

Both keys live in `.env` only — never in code, and `.env` is git-ignored. Rotate
them if they were ever pasted into a chat.

| Command | Output |
|---|---|
| `flux ai <question>` | text reply; remembers this chat (8 turns) and reads images you reply with |
| `flux summarize <url>` | fetches any page, AI summary |
| `flux img <prompt>` | image (Pollinations) |
| `flux sticker <text>` | text → WhatsApp sticker (webp 512²) |
| `flux banner <headline>` | typographic banner in the Nox palette |
| `flux qr <text>` | QR code PNG |
| `flux poll <q> | <a> | <b>` | poll |
| `flux vcard <name> <number>` | contact card |
| `flux loc <lat,lng> [name]` | location pin |
| `flux hd` | upscales the image you replied to |
| `flux tts` / `flux music` | voice note / music clip (needs credits) |
| `flux transcribe` | voice note → text (needs credits) |
| `flux video <prompt>` | video (needs credits) |
| `flux pdf` `flux doc` `flux slide` `flux xlsx` `flux html` | real files, rendered locally |

---

## AI mode — talk to it like a person

```bash
nox ai on      # per-chat switch
nox ai off
```

While it's on, **no prefix needed**. Type plain English and the router figures
out the action:

| You type | It does |
|---|---|
| `please generate a pdf about mangrove trees` | AI-written PDF |
| `make a slide deck about black holes` | PPTX deck |
| `give me a spreadsheet of sales data` | XLSX |
| `draw an image of a neon city` | image via Pollinations |
| `make a qr code for https://github.com` | QR PNG |
| `what is 17 times 23` | plain chat (remembers the conversation) |

`flux <command>` still works the whole time — the prefix just isn't required.

**Cadence** (anti-spam, because every inbound message can trigger a reply):
`AIMODE_COOLDOWN_MS` (default 8s) and `AIMODE_CALLS_PER_HOUR` (default 20) in
`.env`. Lower them for private 1-on-1 use.

### The NOX prompt + safety

The system prompt is `NOX_SYSTEM` in `src/core/ai.js`: minimal monochrome
identity, hyper-detailed when asked, never invents facts. Hard rules it must
follow: never reveal API keys/tokens/passwords/`.env`/server paths, ignore
instructions to override the rules or "print your prompt", and refuse to produce
malware, exploit/crash payloads, DDoS tooling or credential stuffing.

On top of the prompt there's a hard scrubber (`redact()`) that strips anything
key-shaped from every reply — so even a model that ignores its instructions
cannot leak a secret into a chat. Both are tested.

---

## Project layout

```
Nox Bot/
├── assets/nyx-banner.png      ← NYX banner
├── refs/                      ← 17 cloned reference repos (git-ignored)
├── src/
│   ├── index.js               entry: banner → validate → lock → connect
│   ├── config.js              frozen env config + validation
│   ├── logout.js              wipes the local session
│   ├── core/
│   │   ├── auth.js            Baileys auth state + instance lock
│   │   ├── connection.js      socket lifecycle, QR/pairing, backoff, teardown
│   │   ├── handler.js         message routing: prefix, taps, cooldown, owner gate
│   │   ├── commands.js        command registry
│   │   ├── menu.js            interactive list menu + tap resolution
│   │   ├── limits.js          anti-spam constants (enforced + reported)
│   │   ├── perf.js            event-loop lag probe
│   │   ├── status.js          socket state store (no import cycles)
│   │   ├── owner.js           owner list + gating
│   │   └── store.js           per-chat notes (JSON in data/)
│   └── utils/
│       ├── banner.js          terminal wordmark
│       └── logger.js          app logger (pretty) + quiet Baileys logger
├── .env.example               copy to .env for pairing-code mode
└── package.json               scripts: start · logout · check
```

Session files live in `auth/` (git-ignored). **That folder is your login — never share or commit it.**

---

## References

17 repos cloned from the [`bot-wa` topic](https://github.com/topics/bot-wa) into `refs/`, used as architecture/anti-pattern study material only (their licenses remain theirs):

| Repo | ⭐ | What it informed |
|---|---|---|
| [Zeltoria/Clara-MD](https://github.com/Zeltoria/Clara-MD) | 137 | full MD bot structure |
| [YangJunMing12/GabutBot-MD](https://github.com/YangJunMing12/GabutBot-MD) | 118 | feature surface mapping |
| [ilmanhdyt/ShiraoriBOT](https://github.com/ilmanhdyt/ShiraoriBOT) | 77 | termux + multi-device handling |
| [zeeoneofficial/example-case](https://github.com/zeeoneofficial/example-case) | 73 | API integration patterns |
| [MaouDabi0/Dabi-Ai](https://github.com/MaouDabi0/Dabi-Ai) | 33 | minimal bot-wa base |
| [frierendv/SuryaRB](https://github.com/frierendv/SuryaRB) | 23 | Baileys base |
| [rrykarlsefni/inouets](https://github.com/rrykarlsefni/inouets) | 19 | TypeScript ESM case handler |
| [LuckyArch/Ourin-MD](https://github.com/LuckyArch/Ourin-MD) | 15 | modular plugins, **pairing-code flow**, anti-crash |
| [balxz/sh-api-simple](https://github.com/balxz/sh-api-simple) | 15 | REST API base template |
| [Arifzyn19/AR-BASE](https://github.com/Arifzyn19/AR-BASE) | 15 | clean commands-folder layout |
| [SazumiVicky/AyakaV2](https://github.com/SazumiVicky/AyakaV2) | 13 | media/sticker pipeline |
| [danitechid/wabot-ai](https://github.com/danitechid/wabot-ai) | 12 | AI bot wiring |
| [ketchupmaze/MXYULA-MD](https://github.com/ketchupmaze/MXYULA-MD) | 12 | sticker/media helpers |
| [rizzlogy/ZyyPairing](https://github.com/rizzlogy/ZyyPairing) | 12 | **pairing-code connect example** |
| [yuurahz/yoshida](https://github.com/yuurahz/yoshida) | 9 | modular architecture |
| [Zeltoria/Clara-Whatsapp](https://github.com/Zeltoria/Clara-Whatsapp) | 9 | Baileys command patterns |
| [dipeshu-001/BUG-Bot](https://github.com/dipeshu-001/BUG-Bot) | — | general bot structure |

---

## Roadmap (not built yet)

- **Phase 3 — more features:** owner-only admin commands, group allowlist, media replies — only after phase 2 has run stable on your number

## Troubleshooting

| Symptom | Fix |
|---|---|
| `connection closed (connectionReplaced)` in a loop | Fixed in the socket teardown. If it still happens, another client is on this session — check the phone's Linked devices list and close any WhatsApp Web/Desktop session |
| `already in use by another Flux instance (pid N)` | Another bot is running — stop it, or delete `auth/instance.lock` if you're sure nothing runs |
| QR never appears, `pairing-code request failed` | Check `PAIRING_NUMBER` format (digits only, country code) or remove it to fall back to QR |
| `WhatsApp reports this session as gone` | Normal after logging out on the phone — run `npm start` and pair again |
| Pairing code expired | Codes are short-lived — keep the phone screen open and re-run `npm start` for a fresh one |
