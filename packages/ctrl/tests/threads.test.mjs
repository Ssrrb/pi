// The coordinator's threads against a mock ctrl-agent: a thread runs on DeepSeek V4.1 Flash without the
// thread tools and reports to /agent/thread-done; the fifth is refused; a stopped one still reports.
// Run: CTRL_PI_BIN=<path to pi 1.10.0> node --test packages/ctrl/tests/*.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { procOf } from "../lib/obra.mjs";
import { runTurn } from "./run-turn.mjs";
import { declaredTools, lastUserText, startMockCtrl } from "./mock-ctrl.mjs";

const until = async (check, what, timeoutMs = 60_000) => {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		const value = check();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error(`Timed out waiting for ${what}`);
};

const obraDb = (home) => new DatabaseSync(join(home, ".ctrl", "obra.db"));

/** A coordinator that starts or stops a thread when asked, and a thread model given by `thread`. */
const coordinatorMock = (thread) =>
	startMockCtrl({
		reply: (call) => {
			const last = lastUserText(call.body);
			if (last.startsWith("[hilo ")) return thread(call);
			if (last.includes("arrancá")) return { tool: { name: "thread_start", input: { name: "factura-ana-1", brief: "Cargá la factura de ~/work/inbox/f.jpg" } } };
			if (last.includes("pará")) return { tool: { name: "thread_stop", input: { name: "factura-ana-1" } } };
			return { text: `coordinador: ${last.slice(0, 200)}` };
		},
	});

test("a thread runs on DeepSeek V4.1 Flash without the thread tools and reports with the turn's ticket", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-threads-"));
	const mock = await coordinatorMock(() => ({ text: "Factura 001-002-0000123 cargada." }));
	try {
		const turn = await runTurn(home, mock.url, { text: "arrancá", ticket: "ticket-1" });
		assert.equal(turn.code, 0, turn.err);
		assert.match(turn.out.text, /Started factura-ana-1/);
		const [report] = await until(() => mock.reports.length && mock.reports, "the report");
		assert.equal(report.thread, "factura-ana-1");
		assert.equal(report.ticket, "ticket-1");
		assert.equal(report.report, "Factura 001-002-0000123 cargada.");
		assert.equal(report.auth, "Bearer ctrl1.test.token");
		assert.match(report.run, /^[0-9a-f-]{36}$/);
		const threadCall = mock.calls.find((c) => lastUserText(c.body).startsWith("[hilo "));
		assert.equal(threadCall.provider, "opencode-go");
		assert.equal(threadCall.body.model, "deepseek-v4.1-flash");
		const tools = declaredTools(threadCall.body);
		assert.ok(tools.includes("bash"));
		for (const name of ["thread_start", "thread_send", "thread_stop", "thread_list", "send_file"]) assert.ok(!tools.includes(name), name);
		assert.match(lastUserText(threadCall.body), /\[hilo factura-ana-1\]\nCargá la factura/);
		const db = obraDb(home);
		await until(() => db.prepare("select status from threads").get()?.status === "idle", "the thread to go idle", 10_000);
		assert.equal(db.prepare("select report from threads").get().report, report.report);
		assert.equal(db.prepare("select count(*) as n from reports_fts where reports_fts match 'factura'").get().n, 1);
		db.close();
	} finally {
		await mock.close();
	}
});

test("a fifth running thread is refused", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-threads-"));
	const mock = await coordinatorMock(() => ({ text: "no debería correr" }));
	try {
		assert.equal((await runTurn(home, mock.url, { text: "hola" })).code, 0);
		const db = obraDb(home);
		// Four threads whose process is alive (this test's own)
		for (let i = 1; i <= 4; i++) {
			db.prepare("insert into threads (name, status, brief, proc, created_at, updated_at) values (?, 'running', 'x', ?, '', '')").run(
				`hilo-${i}`,
				procOf(process.pid),
			);
		}
		db.close();
		const turn = await runTurn(home, mock.url, { text: "arrancá" });
		assert.equal(turn.code, 0, turn.err);
		assert.match(turn.out.text, /4 threads are running, the most at once/);
		assert.ok(!mock.calls.some((c) => lastUserText(c.body).startsWith("[hilo ")));
	} finally {
		await mock.close();
	}
});

test("a thread stopped mid-run still reports how far it got", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-threads-"));
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	const mock = await coordinatorMock(() => held);
	try {
		assert.equal((await runTurn(home, mock.url, { text: "arrancá", ticket: "ticket-2" })).code, 0);
		await until(() => mock.calls.some((c) => lastUserText(c.body).startsWith("[hilo ")), "the thread's model call");
		const stop = await runTurn(home, mock.url, { text: "pará" });
		assert.equal(stop.code, 0, stop.err);
		assert.match(stop.out.text, /Stopping factura-ana-1/);
		const [report] = await until(() => mock.reports.length && mock.reports, "the report");
		assert.equal(report.ticket, "ticket-2");
		assert.match(report.report, /^Detenido/);
		const db = obraDb(home);
		await until(() => db.prepare("select status from threads").get()?.status === "stopped", "the thread to be stopped", 10_000);
		db.close();
	} finally {
		release({ text: "tarde" });
		await mock.close();
	}
});

test("in the app with hilos, the coordinator starts threads, and they report to the app with the thread token", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-threads-"));
	const mock = await coordinatorMock(() => ({ text: "Certificado 11: Gs. 1.250.000.000." }));
	const app = { platform: "App", modo: "app", hilos: true, chat: "chat-1", ticket: "chat-1", obra: { codigo: "", nombre: "Constructora Sur" } };
	try {
		const turn = await runTurn(home, mock.url, { ...app, text: "arrancá" }, { CTRL_THREAD_TOKEN: "app1.thread.token" });
		assert.equal(turn.code, 0, turn.err);
		const system = JSON.stringify(mock.calls[0].body.system);
		assert.match(system, /construction company Constructora Sur, in its desktop app/);
		assert.match(system, /<threads>/);
		const tools = declaredTools(mock.calls[0].body);
		assert.ok(tools.includes("thread_start"), tools.join(","));
		const [report] = await until(() => mock.reports.length && mock.reports, "the report");
		assert.equal(report.ticket, "chat-1");
		assert.equal(report.auth, "Bearer app1.thread.token");
		const threadCall = mock.calls.find((c) => lastUserText(c.body).startsWith("[hilo "));
		// DeepSeek speaks the OpenAI API: the system prompt is the first message
		assert.match(JSON.stringify(threadCall.body.messages[0]), /construction company Constructora Sur, in its desktop app/);
		const db = obraDb(home);
		await until(() => db.prepare("select status from threads").get()?.status === "idle", "the thread to go idle", 10_000);
		assert.equal(db.prepare("select chat from threads").get().chat, "chat-1");
		db.close();
	} finally {
		await mock.close();
	}
});
