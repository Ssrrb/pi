// ctrl-turn against a mock ctrl-agent: the reply, the obra.db log, the memory, long output and the obra lock.
// Run: CTRL_PI_BIN=<path to pi 1.10.0> node --test packages/ctrl/tests/*.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { declaredTools, lastUserText, startMockCtrl } from "./mock-ctrl.mjs";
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

test("a report turn is dated and reminds to save its facts, unless the run failed or stopped", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: () => ({ text: "ok" }) });
	try {
		for (const text of ["Certificado 9 listo: bruto 172.791.808", "Falló: pi exited with 1", "Detenido antes de terminar.\nÚltimo avance:\nx"]) {
			const { code, err } = await runTurn(home, mock.url, { kind: "report", thread: "cert-9", text });
			assert.equal(code, 0, err);
		}
		const prompts = mock.calls.map((c) => lastUserText(c.body));
		assert.match(prompts[0], /^\[2026-12-06 · informe de cert-9\] "Certificado 9 listo/);
		assert.match(prompts[0], /add to your notes/);
		assert.doesNotMatch(prompts[1], /add to your notes/);
		assert.doesNotMatch(prompts[2], /add to your notes/);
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

test("a long shell result keeps pi's own 50 KB cut, and names the file with the full output", async () => {
	// 70 KB of long rows, like a certificado's tables
	const text = await bashResult(rows(700));
	assert.ok(text.length < 55_000, `kept ${text.length} characters`);
	const file = text.match(/Full output: (\S+?)\]/)?.[1];
	assert.ok(file, text.slice(-500));
	assert.equal(readFileSync(file, "utf8").trim().split("\n").length, 700);
});

test("a turn that fails prints an error and exits 1", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const { code, out } = await runTurn(home, "http://127.0.0.1:9", { text: "hola" });
	assert.equal(code, 1);
	assert.ok(out.error);
});

test("in the app a turn gets the company prompt and no thread tools, only send_file", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: () => ({ text: "ok" }) });
	try {
		const { code, err } = await runTurn(home, mock.url, {
			text: "¿cuánto certificamos en noviembre?",
			platform: "App",
			chat: "chat-1",
			modo: "app",
			obra: { codigo: "", nombre: "Constructora Sur" },
		});
		assert.equal(code, 0, err);
		const system = JSON.stringify(mock.calls[0].body.system);
		assert.match(system, /construction company Constructora Sur, in its desktop app/);
		assert.doesNotMatch(system, /Hand the work to a thread/);
		const skills = () => [...system.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1]).sort().join(",");
		assert.equal(skills(), "biblioteca,ctrlmas,digitalizar,flota,historial,nube,panel,presupuesto,pronosticar,revisar,tablas", "the app loads only the skills whose tools it has");
		const tools = declaredTools(mock.calls[0].body);
		assert.ok(tools.includes("send_file"), tools.join(","));
		assert.equal(tools.some((t) => t.startsWith("thread_")), false, tools.join(","));
	} finally {
		await mock.close();
	}
});

test("in the app each chat is its own conversation, and a turn needs a chat id", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: () => ({ text: "ok" }) });
	const app = { platform: "App", modo: "app", obra: { codigo: "", nombre: "Constructora Sur" } };
	try {
		for (const [chat, text] of [["chat-1", "primero"], ["chat-2", "segundo"], ["chat-1", "tercero"]]) {
			const { code, err } = await runTurn(home, mock.url, { ...app, chat, text });
			assert.equal(code, 0, err);
		}
		const seen = mock.calls.map((call) => JSON.stringify(call.body.messages));
		assert.doesNotMatch(seen[1], /primero/);
		assert.match(seen[2], /primero/);
		assert.doesNotMatch(seen[2], /segundo/);
		const bad = await runTurn(home, mock.url, { ...app, chat: "grupo TN-12", text: "hola" });
		assert.equal(bad.code, 1);
		assert.match(bad.out.error, /chat id/);
	} finally {
		await mock.close();
	}
});

test("an obra loads its own skills and not the app's", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	const mock = await startMockCtrl({ reply: () => ({ text: "ok" }) });
	try {
		const { code, err } = await runTurn(home, mock.url, { text: "hola" });
		assert.equal(code, 0, err);
		const names = [...JSON.stringify(mock.calls[0].body.system).matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1]);
		assert.ok(names.includes("certificados"), names.join(","));
		assert.equal(names.some((n) => ["tablas", "biblioteca", "revisar", "ctrlmas"].includes(n)), false, names.join(","));
	} finally {
		await mock.close();
	}
});

test("in the app each command asks the app first, and a refused one doesn't run", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-turn-"));
	let toolResult = "";
	const mock = await startMockCtrl({
		approve: () => ({ allow: false, reason: "A card is waiting for the person. End your turn." }),
		reply: ({ body }) => {
			const last = lastUserText(body);
			if (last.includes("corré")) return { tool: { name: "bash", input: { command: "touch ~/hecho" } } };
			toolResult = last;
			return { text: "listo" };
		},
	});
	try {
		const { code, err } = await runTurn(home, mock.url, { text: "corré", platform: "App", chat: "chat-1", modo: "app", obra: { codigo: "", nombre: "Constructora Sur" } });
		assert.equal(code, 0, err);
		assert.deepEqual(mock.approvals.map((a) => [a.auth, a.command]), [["Bearer ctrl1.test.token", "touch ~/hecho"]]);
		assert.match(toolResult, /A card is waiting/);
		assert.equal(existsSync(join(home, "hecho")), false);
		// An obra's turn never asks
		await runTurn(home, mock.url, { text: "corré" });
		assert.equal(mock.approvals.length, 1);
		assert.equal(existsSync(join(home, "hecho")), true);
	} finally {
		await mock.close();
	}
});
