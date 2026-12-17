#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
// One background thread: `ctrl-thread <name>`. Started detached by the orchestrator's thread_start
// or thread_send. Runs the thread's own pi session on every queued message until the queue is
// empty, then stores the report in obra.db and posts it to ctrl-agent's /agent/thread-done, which
// starts a coordinator turn with it. A stopped or failed run still reports.
import { randomUUID } from "node:crypto";
import { now, openDb, procOf, THREAD_PROMPT_PATH, transaction } from "../lib/obra.mjs";
import { runPi } from "../lib/pi.mjs";

const THREAD_MODEL = "opencode-go/deepseek-v4.1-flash";
const name = process.argv[2];
const db = openDb();

const thread = db.prepare("select * from threads where name = ?").get(name);
if (!thread) {
	console.error(`No thread named ${name}`);
	process.exit(1);
}

let child;
let stopped = false;
// thread_stop signals the whole process group; pi gets it too and ends its run
process.on("SIGTERM", () => {
	stopped = true;
	child?.kill("SIGTERM");
});

/** Takes every queued message, or marks the thread idle when there is none, in one write. */
const nextBatch = () =>
	transaction(db, () => {
		const rows = db.prepare("select id, message from thread_queue where name = ? order by id").all(name);
		if (!rows.length) return null;
		db.prepare("delete from thread_queue where name = ? and id <= ?").run(name, rows.at(-1).id);
		return rows.map((row) => row.message).join("\n\n");
	});

/** Stores the run's outcome. Returns true when messages queued meanwhile need another run. */
const finish = (status, report) =>
	transaction(db, () => {
		const pending = db.prepare("select count(*) as n from thread_queue where name = ?").get(name).n > 0;
		const rerun = pending && status === "idle";
		db.prepare("update threads set status = ?, report = ?, proc = ?, updated_at = ? where name = ?").run(
			rerun ? "running" : status,
			report,
			rerun ? (procOf(process.pid) ?? String(process.pid)) : null,
			now(),
			name,
		);
		db.prepare("delete from reports_fts where name = ?").run(name);
		db.prepare("insert into reports_fts (name, report) values (?, ?)").run(name, report);
		return rerun;
	});

// ctrl-agent's limit on a report; the end of a long one says how it finished
const MAX_REPORT_CHARS = 30_000;

const postReport = async (report) => {
	// Read now: a thread_send while it ran may have pointed it at another chat
	const ticket = db.prepare("select ticket from threads where name = ?").get(name)?.ticket;
	if (!ticket) {
		console.error(`Report of ${name} has no chat to go to; it stays in obra.db`);
		return;
	}
	const url = `${process.env.CTRL_AGENT_URL}/agent/thread-done`;
	// One id per report, the same on every attempt: ctrl-agent answers a report once
	const run = randomUUID();
	// A cut keeps the status line ("Falló: …", "Detenido…") that ctrl-turn reads
	const status = /^(Falló: |Detenido)/.test(report) ? `${report.split("\n", 1)[0].slice(0, 300)}\n` : "";
	const text = report.length > MAX_REPORT_CHARS ? `${status}[…]\n${report.slice(-MAX_REPORT_CHARS)}` : report;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const res = await fetch(url, {
				method: "POST",
				headers: { Authorization: `Bearer ${process.env.CTRL_TOKEN}`, "Content-Type": "application/json" },
				body: JSON.stringify({ thread: name, report: text, ticket, run }),
				signal: AbortSignal.timeout(30_000),
			});
			if (res.ok) return;
			// 4xx will not get better: the token expired or the ticket is not this obra's
			if (res.status < 500) break;
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
	}
	console.error(`Report of ${name} not delivered; it stays in obra.db`);
};

const main = async () => {
	let report = "";
	let status = "idle";
	let ran = false;
	// Checked before taking the queue: a stopped thread leaves its waiting messages for a later resume
	for (let batch = stopped ? null : nextBatch(); batch !== null; batch = stopped ? null : nextBatch()) {
		ran = true;
		try {
			const reply = await runPi({
				args: ["--session-id", `thread-${name}`, "--system-prompt", THREAD_PROMPT_PATH, "--model", THREAD_MODEL],
				prompt: `[hilo ${name}]\n${batch}`,
				env: { CTRL_ROLE: "thread", CTRL_THREAD: name },
				onChild: (spawned) => {
					child = spawned;
				},
			});
			report = reply.text;
		} catch (error) {
			status = stopped ? "stopped" : "failed";
			const progress = error.partial || report;
			report = `${stopped ? "Detenido" : "Falló"}: ${error instanceof Error ? error.message : String(error)}${progress ? `\nÚltimo avance:\n${progress}` : ""}`;
			break;
		}
	}
	if (stopped && status === "idle") {
		status = "stopped";
		// Stopped before running anything (between runs): the last report stands and nothing new is said
		if (ran) report = `Detenido antes de terminar.\nÚltimo avance:\n${report}`;
	}
	const last = db.prepare("select report from threads where name = ?").get(name)?.report ?? "";
	const rerun = finish(status, ran ? report : last);
	if (ran) await postReport(report);
	// Messages that arrived while the report was being written get their own run
	if (rerun) await main();
};

main().then(
	() => db.close(),
	(error) => {
		console.error(error);
		process.exit(1);
	},
);
