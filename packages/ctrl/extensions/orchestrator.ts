// The orchestrator: thread_start, thread_send, thread_stop, thread_list and send_file for the obra's
// coordinator. Threads run in the background as `ctrl-thread <name>` with their own pi session, so
// their tool calls never enter the coordinator's context. In a thread (CTRL_ROLE=thread) this
// extension registers nothing, so threads cannot start threads (depth 1).
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { MAX_RUNNING_THREADS, now, openDb, procAlive, procOf, THREAD_NAME, THREADS_DIR, transaction } from "../lib/obra.mjs";

const CTRL_THREAD_BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "ctrl-thread.mjs");

type ThreadRow = {
	name: string;
	status: string;
	chat: string | null;
	requested_by: string | null;
	brief: string;
	report: string | null;
	proc: string | null;
	updated_at: string;
};

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });

/** Starts `ctrl-thread <name>` in its own process group, so thread_stop can end it and its pi together. */
const launch = (name: string) => {
	mkdirSync(THREADS_DIR, { recursive: true });
	const log = openSync(join(THREADS_DIR, `${name}.log`), "a");
	try {
		const child = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", CTRL_THREAD_BIN, name], {
			cwd: homedir(),
			detached: true,
			stdio: ["ignore", log, log],
			// A thread outlives the turn that started it: it carries the token meant for that, when there is one
			env: { ...process.env, CTRL_TOKEN: process.env.CTRL_THREAD_TOKEN || process.env.CTRL_TOKEN, CTRL_THREAD_TOKEN: "" },
		});
		// A spawn failure (process limit) leaves no pid, which started() reports; unheard it would end this pi
		child.on("error", () => {});
		child.unref();
		return child.pid ? (procOf(child.pid) ?? String(child.pid)) : null;
	} finally {
		closeSync(log);
	}
};

/** Records the launched process, or fails the thread when it could not start. */
const started = (db: ReturnType<typeof openDb>, name: string, proc: string | null) => {
	if (proc) {
		db.prepare("update threads set proc = ? where name = ? and status = 'running' and proc is null").run(proc, name);
		return;
	}
	db.prepare("update threads set status = 'failed', updated_at = ? where name = ?").run(now(), name);
	throw new Error(`${name} could not start. Try again later.`);
};

// A launch records its process within moments; a running thread without one after this never started
const LAUNCH_GRACE_MS = 2 * 60_000;

/** A thread whose process died without finishing (killed with the sandbox) is failed, not running. */
const reapDead = (db: ReturnType<typeof openDb>) => {
	for (const row of db.prepare("select name, proc, updated_at from threads where status = 'running'").all() as ThreadRow[]) {
		const lost = row.proc === null ? Date.now() - Date.parse(row.updated_at) > LAUNCH_GRACE_MS : !procAlive(row.proc);
		if (lost) {
			db.prepare("update threads set status = 'failed', proc = null, updated_at = ? where name = ?").run(now(), row.name);
		}
	}
};

export default function orchestrator(pi: ExtensionAPI) {
	if (process.env.CTRL_ROLE === "thread") return;
	const db = openDb();

	// In the app (CTRL_THREADS=off) the coordinator works itself: only send_file
	if (process.env.CTRL_THREADS !== "off") registerThreadTools(pi, db);

	pi.registerTool({
		name: "send_file",
		label: "Send file",
		description: "Attach a file from this computer to your reply, so the person receives it in the chat.",
		parameters: Type.Object({
			path: Type.String({ description: "Path of the file on this computer" }),
			caption: Type.Optional(Type.String({ description: "Optional short caption" })),
		}),
		async execute(_id, { path, caption }) {
			const outbox = process.env.CTRL_OUTBOX;
			if (!outbox) throw new Error("Files can only be sent while answering a message.");
			const full = resolve(homedir(), path.replace(/^~\//, ""));
			const stat = statSync(full, { throwIfNoEntry: false });
			if (!stat?.isFile()) throw new Error(`${full} is not a file. Zip a folder first.`);
			appendFileSync(outbox, `${JSON.stringify({ path: full, caption })}\n`);
			return text(`Attached ${full}.`);
		},
	});
}

function registerThreadTools(pi: ExtensionAPI, db: ReturnType<typeof openDb>) {
	pi.registerTool({
		name: "thread_start",
		label: "Start thread",
		description:
			"Start a thread: a teammate that does one piece of work on this obra's computer in the background and reports back. Returns at once; the report arrives later as a new message.",
		parameters: Type.Object({
			name: Type.String({ description: "Short name, lowercase words joined by hyphens, e.g. factura-ana-1" }),
			brief: Type.String({
				description:
					"Self-contained brief: the goal, what the person said, attached file paths, the skill to use, and what to report",
			}),
		}),
		async execute(_id, { name, brief }) {
			if (!THREAD_NAME.test(name)) throw new Error("Use a short name of lowercase words joined by hyphens.");
			transaction(db, () => {
				reapDead(db);
				if (db.prepare("select 1 from threads where name = ?").get(name)) {
					throw new Error(`A thread named ${name} exists. Use thread_send to give it more work, or pick another name.`);
				}
				const running = (db.prepare("select count(*) as n from threads where status = 'running'").get() as { n: number }).n;
				if (running >= MAX_RUNNING_THREADS) {
					throw new Error(`${running} threads are running, the most at once. Wait for a report or reuse a thread with thread_send.`);
				}
				db.prepare(
					"insert into threads (name, status, chat, ticket, requested_by, brief, created_at, updated_at) values (?, 'running', ?, ?, ?, ?, ?, ?)",
				).run(name, process.env.CTRL_CHAT || null, process.env.CTRL_TICKET || null, process.env.CTRL_REQUESTER || null, brief, now(), now());
				db.prepare("insert into thread_queue (name, message, at) values (?, ?, ?)").run(name, brief, now());
			});
			started(db, name, launch(name));
			return text(`Started ${name}.`);
		},
	});

	pi.registerTool({
		name: "thread_send",
		label: "Message thread",
		description:
			"Give an existing thread more work or an answer it asked for. Queued if it is running; otherwise it resumes with its earlier context.",
		parameters: Type.Object({
			name: Type.String(),
			message: Type.String(),
		}),
		async execute(_id, { name, message }) {
			const resume = transaction(db, () => {
				reapDead(db);
				const row = db.prepare("select status from threads where name = ?").get(name) as ThreadRow | undefined;
				if (!row) throw new Error(`No thread named ${name}. See thread_list.`);
				db.prepare("insert into thread_queue (name, message, at) values (?, ?, ?)").run(name, message, now());
				// The report goes to whoever asked last, also when the message only joins a running thread's queue.
				// A turn that names no chat or person (a report) keeps the earlier ones
				const asker = [process.env.CTRL_TICKET || null, process.env.CTRL_CHAT || null, process.env.CTRL_REQUESTER || null, now(), name];
				const keepAsker = "ticket = coalesce(?, ticket), chat = coalesce(?, chat), requested_by = coalesce(?, requested_by), updated_at = ?";
				if (row.status === "running") {
					db.prepare(`update threads set ${keepAsker} where name = ?`).run(...asker);
					return false;
				}
				const running = (db.prepare("select count(*) as n from threads where status = 'running'").get() as { n: number }).n;
				if (running >= MAX_RUNNING_THREADS) {
					throw new Error(`${running} threads are running, the most at once. Wait for a report first.`);
				}
				db.prepare(`update threads set status = 'running', proc = null, ${keepAsker} where name = ?`).run(...asker);
				return true;
			});
			if (!resume) return text(`Queued for ${name}.`);
			started(db, name, launch(name));
			return text(`Resumed ${name}.`);
		},
	});

	pi.registerTool({
		name: "thread_stop",
		label: "Stop thread",
		description: "Stop a running thread. Its context is kept, so thread_send can resume it later.",
		parameters: Type.Object({ name: Type.String() }),
		async execute(_id, { name }) {
			const row = db.prepare("select status, proc from threads where name = ?").get(name) as ThreadRow | undefined;
			if (!row) throw new Error(`No thread named ${name}.`);
			if (row.status !== "running" || !procAlive(row.proc)) return text(`${name} is not running.`);
			// The negative pid signals the thread's process group: ctrl-thread and its pi
			process.kill(-Number.parseInt(row.proc as string, 10), "SIGTERM");
			return text(`Stopping ${name}; its report will say how far it got.`);
		},
	});

	pi.registerTool({
		name: "thread_list",
		label: "List threads",
		description: "This obra's threads: status, who asked, and the last report.",
		parameters: Type.Object({}),
		async execute() {
			transaction(db, () => reapDead(db));
			const rows = db
				.prepare("select name, status, chat, requested_by, report, updated_at from threads order by updated_at desc limit 30")
				.all() as ThreadRow[];
			if (!rows.length) return text("No threads yet.");
			return text(
				rows
					.map(
						(row) =>
							`- ${row.name} (${row.status}, ${row.updated_at.slice(0, 10)}), pedido por ${row.requested_by ?? "?"} en ${row.chat ?? "?"}${row.report ? `\n  último informe: ${row.report.slice(0, 300)}` : ""}`,
					)
					.join("\n"),
			);
		},
	});
}
