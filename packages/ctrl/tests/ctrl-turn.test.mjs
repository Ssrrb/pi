// ctrl-turn against a mock ctrl-agent: the reply, the obra.db log, the memory cap and the obra lock.
// Run: CTRL_PI_BIN=<path to pi 1.8.0> node --test packages/ctrl/tests/*.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lastUserText, startMockCtrl } from "./mock-ctrl.mjs";

const CTRL_TURN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "ctrl-turn.mjs");
const OBRA = { codigo: "TN-12", nombre: "Torre Norte" };

/** Runs one ctrl-turn in `home` as the sandbox would, with no provider key in its environment. */
export const runTurn = (home, agentUrl, message) =>
	new Promise((resolve) => {
		const child = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", CTRL_TURN], {
			env: { PATH: process.env.PATH, HOME: home, CTRL_TOKEN: "ctrl1.test.token", CTRL_PI_BIN: process.env.CTRL_PI_BIN ?? "pi" },
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (err += d));
		child.on("close", (code) => resolve({ code, out: out.trim() ? JSON.parse(out) : null, err: `${err}${out}` }));
		child.stdin.end(
			JSON.stringify({ kind: "message", date: "2026-12-06", platform: "Telegram", chat: "grupo TN-12", sender: "Ana", obra: OBRA, agentUrl, ...message }),
		);
	});

const dbRows = (home, sql) => {
	const db = new DatabaseSync(join(home, ".ctrl", "obra.db"), { readOnly: true });
	try {
		return db.prepare(sql).all();
	} finally {
		db.close();
	}
};

test("a turn answers through the agent's /llm and logs both messages", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: ({ body }) => ({ text: `recibido: ${lastUserText(body).slice(-30)}` }) });
	try {
		const { code, out, err } = await runTurn(home, mock.url, { text: "¿cuánto cemento queda?" });
		assert.equal(code, 0, err);
		assert.match(out.text, /cemento queda/);
		assert.deepEqual(out.files, []);
		// The sandbox's token is what reaches /llm, and the coordinator runs Claude Haiku
		assert.equal(mock.calls[0].auth, "Bearer ctrl1.test.token");
		assert.equal(mock.calls[0].body.model, "claude-haiku-5-5");
		// The prompt carries the obra's own name and the message's header
		assert.match(JSON.stringify(mock.calls[0].body.system), /Torre Norte/);
		assert.match(lastUserText(mock.calls[0].body), /\[2026-12-06 · Telegram, grupo TN-12\] Ana: "¿cuánto cemento queda\?"/);
		const rows = dbRows(home, "select role, sender, text from messages order by id");
		assert.deepEqual(
			rows.map((r) => [r.role, r.text]),
			[
				["user", "¿cuánto cemento queda?"],
				["assistant", out.text],
			],
		);
		assert.equal(dbRows(home, "select count(*) as n from messages_fts where messages_fts match 'cemento'")[0].n, 2);
	} finally {
		await mock.close();
	}
});

test("a memory write past the cap is undone and the model is told", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("guardá mucho")) return { tool: { name: "write", input: { path: "~/.ctrl/agent/AGENTS.md", content: "x".repeat(7000) } } };
			if (last.includes("guardá poco")) return { tool: { name: "write", input: { path: "~/.ctrl/agent/AGENTS.md", content: "- Ana es la jefa de obra\n" } } };
			toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const memory = join(home, ".ctrl", "agent", "AGENTS.md");
		const big = await runTurn(home, mock.url, { text: "guardá mucho" });
		assert.equal(big.code, 0, big.err);
		assert.match(toolResult, /Not saved: the obra memory would be 7000 characters/);
		assert.equal(readFileSync(memory, "utf8"), "");
		const small = await runTurn(home, mock.url, { text: "guardá poco" });
		assert.equal(small.code, 0, small.err);
		assert.equal(readFileSync(memory, "utf8"), "- Ana es la jefa de obra\n");
		// The next run carries the memory: pi keeps the session's first system prompt for the cache and
		// sends the changed section as a message
		await runTurn(home, mock.url, { text: "hola" });
		assert.match(JSON.stringify(mock.calls.at(-1).body.messages), /Updated system prompt section[^]*Ana es la jefa de obra/);
	} finally {
		await mock.close();
	}
});

test("a shell append that grows the memory past the cap is undone too", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("primero")) return { tool: { name: "write", input: { path: "@~/.ctrl/agent/AGENTS.md", content: "- base\n" } } };
			if (last.includes("anexá")) return { tool: { name: "bash", input: { command: "head -c 7000 /dev/zero | tr '\\0' y >> ~/.ctrl/agent/AGENTS.md" } } };
			toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const memory = join(home, ".ctrl", "agent", "AGENTS.md");
		assert.equal((await runTurn(home, mock.url, { text: "primero" })).code, 0);
		assert.equal(readFileSync(memory, "utf8"), "- base\n");
		assert.equal((await runTurn(home, mock.url, { text: "anexá" })).code, 0);
		assert.match(toolResult, /Not saved: the obra memory would be 7007 characters/);
		assert.equal(readFileSync(memory, "utf8"), "- base\n");
	} finally {
		await mock.close();
	}
});

test("two turns of one obra run one after the other", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: () => ({ text: "ok" }), delayMs: 400 });
	try {
		const [a, b] = await Promise.all([runTurn(home, mock.url, { text: "uno" }), runTurn(home, mock.url, { text: "dos" })]);
		assert.equal(a.code, 0, a.err);
		assert.equal(b.code, 0, b.err);
		assert.equal(mock.calls.length, 2);
		const [first, second] = [...mock.calls].sort((x, y) => x.start - y.start);
		assert.ok(first.end <= second.start, `calls overlapped: ${first.start}-${first.end} and ${second.start}-${second.end}`);
		// The second turn's session holds the first exchange: one coordinator conversation
		const seen = JSON.stringify(second.body.messages);
		assert.ok(seen.includes('\\"uno\\"') && seen.includes('\\"dos\\"'), seen.slice(0, 500));
		assert.equal(dbRows(home, "select count(*) as n from locks")[0].n, 0);
	} finally {
		await mock.close();
	}
});

test("a bash result past the cap is trimmed, and the full output kept in a file", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("listá")) return { tool: { name: "bash", input: { command: "seq 1 5000" } } };
			toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const { code, err } = await runTurn(home, mock.url, { text: "listá" });
		assert.equal(code, 0, err);
		assert.ok(toolResult.length < 9000, `kept ${toolResult.length} characters`);
		const file = toolResult.match(/the full output is in (\S+) …/)?.[1];
		assert.ok(file, toolResult.slice(0, 500));
		assert.equal(readFileSync(file, "utf8").trim().split("\n").length, 5000);
	} finally {
		await mock.close();
	}
});

test("a turn that fails prints an error and exits 1", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const { code, out } = await runTurn(home, "http://127.0.0.1:9", { text: "hola" });
	assert.equal(code, 1);
	assert.ok(out.error);
});
