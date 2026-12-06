// ctrl-turn against a mock ctrl-agent: the reply, the obra.db log, the memory and the obra lock.
// Run: CTRL_PI_BIN=<path to pi 1.8.0> node --test packages/ctrl/tests/*.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { lastUserText, startMockCtrl } from "./mock-ctrl.mjs";
import { runTurn } from "./run-turn.mjs";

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

test("a memory past the budget is kept, the coordinator is reminded to prune, and the next run carries it", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const big = `- Ana es la jefa de obra\n${"x".repeat(7000)}\n`;
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("guardá")) return { tool: { name: "write", input: { path: "@~/.ctrl/agent/AGENTS.md", content: big } } };
			if (/obra memory/.test(last)) toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const saved = await runTurn(home, mock.url, { text: "guardá" });
		assert.equal(saved.code, 0, saved.err);
		assert.equal(readFileSync(join(home, ".ctrl", "agent", "AGENTS.md"), "utf8"), big);
		assert.match(toolResult, /obra memory is now 7026 characters[^]*short index/);
		// pi keeps the session's first system prompt for the cache and sends the changed section as a message
		await runTurn(home, mock.url, { text: "hola" });
		assert.match(JSON.stringify(mock.calls.at(-1).body.messages), /Updated system prompt section[^]*Ana es la jefa de obra/);
	} finally {
		await mock.close();
	}
});

test("a shell append past the ceiling is undone, and the model told", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("primero")) return { tool: { name: "write", input: { path: "~/.ctrl/agent/AGENTS.md", content: "- base\n" } } };
			if (last.includes("anexá")) return { tool: { name: "bash", input: { command: "head -c 40000 /dev/zero | tr '\\0' y >> ~/.ctrl/agent/AGENTS.md" } } };
			if (/obra memory/.test(last)) toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const memory = join(home, ".ctrl", "agent", "AGENTS.md");
		assert.equal((await runTurn(home, mock.url, { text: "primero" })).code, 0);
		assert.equal((await runTurn(home, mock.url, { text: "anexá" })).code, 0);
		assert.match(toolResult, /Not saved: the obra memory would be 40007 characters/);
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

const rows = (n) => `awk 'BEGIN{for(i=1;i<=${n};i++) printf "%d %095d\\n", i, 0}'`;

/** The text of the tool result the model got back for a bash command. */
const bashResult = async (command) => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("corré")) return { tool: { name: "bash", input: { command } } };
			toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const { code, err } = await runTurn(home, mock.url, { text: "corré" });
		assert.equal(code, 0, err);
		return toolResult;
	} finally {
		await mock.close();
	}
};

test("many short lines under 50 KB reach the model whole, though pi cuts at 2000 lines", async () => {
	const text = await bashResult("seq 1 3000");
	assert.match(text, /^1\n2\n3\n/);
	assert.match(text, /\n3000\s*$/);
});

test("a long output keeps its first 50 KB in whole lines, and says from which line to read on", async () => {
	// 70 KB of long rows, like a certificado's tables: pi alone would keep only the end
	const text = await bashResult(rows(700));
	assert.match(text, /^1 0+\n2 0+\n/);
	assert.ok(text.length < 57_000, `kept ${text.length} characters`);
	const [, file, line] = text.match(/The full output is in (\S+): read on from line (\d+)/) ?? [];
	assert.ok(file, text.slice(-500));
	const all = readFileSync(file, "utf8").trim().split("\n");
	assert.equal(all.length, 700);
	// The line it says to read on from is the first one not shown
	assert.match(text, new RegExp(`\\n${Number(line) - 1} 0+\\n\\[…`));
	// and the last lines, where a verdict would be
	assert.match(text, /…\]\n(\d+ 0+\n)+700 0+\n?$/);
});

test("a failed command's exit code survives", async () => {
	assert.match(await bashResult("seq 1 3000; exit 3"), /\n3000\n*Command exited with code 3\s*$/);
	assert.match(await bashResult(`${rows(700)}; exit 3`), /\n700 0+\n*Command exited with code 3\s*$/);
});

test("one line longer than 50 KB says to read on by byte", async () => {
	const text = await bashResult("head -c 80000 /dev/zero | tr '\\0' x");
	assert.match(text, /its first line is cut at byte 51200: read on with `tail -c \+51201 /);
});

test("a turn that fails prints an error and exits 1", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const { code, out } = await runTurn(home, "http://127.0.0.1:9", { text: "hola" });
	assert.equal(code, 1);
	assert.ok(out.error);
});
