# packages/ctrl

Everything ctrl-specific in this fork of [earendil-works/pi](https://github.com/earendil-works/pi). pi runs inside each CTRL obra's sandbox; ctrl-agent (Ssrrb/ctrl-agent) hands it one chat message at a time and sends back the reply.

**Rule that keeps upstream merges clean:** no file outside `packages/ctrl` is edited. This folder has no `package.json` on purpose: a `package.json` would make it an npm workspace of the monorepo and change the root lockfile. pi loads it as a local pi package through its conventional folders (`extensions/`, `skills/`).

```text
packages/ctrl/
├── agent/              # templates for ~/.ctrl/agent (PI_CODING_AGENT_DIR)
│   ├── SYSTEM.md       # coordinator prompt ({codigo} {nombre} filled per obra)
│   ├── SYSTEM-app.md   # the company's desktop app (ctrl-turn with modo "app"): one company, Markdown; threads only with hilos
│   ├── threads-app.md  # the app's thread rules, added to SYSTEM-app.md when the turn has hilos
│   ├── settings.json   # model, compaction, this package (no MCP: Ctrl+ is the `ctrl` command)
│   ├── models.json     # Anthropic (coordinator and threads) and OpenCode Go (DeepSeek, kept as an option) through ctrl-agent's /llm
├── system/thread.md    # thread system prompt (not under prompts/: that folder is for prompt templates); thread-app.md in the app
├── extensions/         # orchestrator.ts (thread_*, send_file), memory.ts (coordinator-only, prune reminder); long shell output keeps pi's own 50 KB cut and "Full output: <path>" note, read on in parts as the prompts say
├── skills/             # cargar-factura, certificados, contratos, buscar-en-obra, historial, formularios; tablas, biblioteca (the app's own tools through ctrl)
├── lib/                # obra.db, the coordinator lock, template filling, running pi
├── bin/
│   ├── ctrl-turn.mjs   # one coordinator turn: stdin JSON in, {"text","files"} out
│   ├── ctrl-thread.mjs # one background thread; reports to /agent/thread-done
│   └── ctrl.mjs        # `ctrl`: the obra's Ctrl+ tools as a command (ctrl-agent's /agent/tools)
└── tests/              # node --test against a mock ctrl-agent (no provider keys)
```

## On the obra's computer

- `~/.ctrl/agent/`: pi's agent directory, written from `agent/` by every `ctrl-turn` (only when a file changed, so the cached prompt prefix stays byte-identical). `AGENTS.md` there is the obra memory: a short index of current facts with sources, past 6,000 characters the coordinator is reminded to prune, and a change past 30,000 is undone.
- `~/.ctrl/sessions/`: pi's JSONL sessions, `coordinator` plus `thread-<name>`.
- `~/.ctrl/obra.db`: SQLite (WAL) with `messages`, `threads`, `thread_queue`, `files`, full-text indexes, and the coordinator lock.
- The sandbox never holds a provider key: `CTRL_TOKEN`, an obra-bound token minted by ctrl-agent per turn, is the API key for `/llm` and the bearer for `/agent/tools`, which the `ctrl` command calls.

## ctrl-turn

```bash
echo '{"kind":"message","text":"cuánto llevamos certificado","date":"2026-12-06","platform":"WhatsApp","chat":"grupo TN-12","sender":"Ana Pérez","obra":{"codigo":"TN-12","nombre":"Torre Norte"},"agentUrl":"https://agent.example"}' \
  | CTRL_TOKEN=... ctrl-turn
# {"text":"...","files":[{"path":"/home/daytona/work/out/x.pdf","caption":"..."}]}
```

## Tests

```bash
CTRL_PI_BIN=/path/to/pi node --test packages/ctrl/tests/*.test.mjs
```

`CTRL_PI_BIN` defaults to `pi` on the PATH. The tests start a mock ctrl-agent that streams scripted replies in Anthropic and OpenAI formats, so no keys or paid tokens are used.

## Updating from upstream

```bash
git fetch upstream && git merge upstream/main   # no conflicts: no upstream file is edited
CTRL_PI_BIN=... node --test packages/ctrl/tests/*.test.mjs
```

ctrl-agent pins pi's npm version and this folder's commit in `src/trigger/pi-runtime.ts`; a new pi reaches the obras only when those pins move.
