// The obra's local storage: paths under ~/.ctrl, obra.db (SQLite, WAL) and the coordinator lock.
// Shared by bin/ctrl-* and the extensions, so every writer opens the database the same way.
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const HOME = process.env.CTRL_HOME ?? join(homedir(), ".ctrl");
export const AGENT_DIR = join(HOME, "agent");
export const SESSIONS_DIR = join(HOME, "sessions");
export const THREADS_DIR = join(HOME, "threads");
export const DB_PATH = join(HOME, "obra.db");
// Characters. Past the budget the coordinator is reminded to prune the memory; past the ceiling a change is undone
export const MEMORY_BUDGET = 6000;
export const MEMORY_CEILING = 30000;
export const MEMORY_PATH = join(AGENT_DIR, "AGENTS.md");
export const THREAD_PROMPT_PATH = join(HOME, "system", "thread.md");

export const MAX_RUNNING_THREADS = 4;
// Lowercase words joined by hyphens: also a pi session id and a file name
export const THREAD_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

const SCHEMA = `
create table if not exists messages (
	id integer primary key,
	at text not null,
	platform text,
	chat text,
	sender text,
	sender_id text,
	role text not null,
	text text not null,
	attachments text not null default '[]'
);
create table if not exists threads (
	name text primary key,
	status text not null,
	chat text,
	ticket text,
	requested_by text,
	brief text not null,
	report text,
	proc text,
	created_at text not null,
	updated_at text not null
);
create table if not exists thread_queue (
	id integer primary key,
	name text not null references threads(name),
	message text not null,
	at text not null
);
create table if not exists files (
	id integer primary key,
	path text not null,
	origin text not null,
	at text not null
);
create virtual table if not exists messages_fts using fts5(text, content='messages', content_rowid='id');
create trigger if not exists messages_ai after insert on messages begin
	insert into messages_fts(rowid, text) values (new.id, new.text);
end;
create table if not exists locks (
	name text primary key,
	proc text not null,
	at text not null
);
create virtual table if not exists reports_fts using fts5(name, report);
`;

/** Opens obra.db, creating it and its tables on first use. */
export const openDb = () => {
	mkdirSync(HOME, { recursive: true });
	const db = new DatabaseSync(DB_PATH);
	// Threads and coordinator turns write at once: WAL lets readers through, the timeout queues writers
	// The timeout first: switching a new file to WAL takes a lock another opener may hold
	db.exec("pragma busy_timeout = 10000; pragma journal_mode = wal; pragma foreign_keys = on;");
	db.exec(SCHEMA);
	return db;
};

export const now = () => new Date().toISOString();

/** Runs work inside BEGIN IMMEDIATE, so a check and the write that depends on it see no other writer. */
export const transaction = (db, work) => {
	db.exec("begin immediate");
	try {
		const result = work();
		db.exec("commit");
		return result;
	} catch (error) {
		db.exec("rollback");
		throw error;
	}
};

export const logMessage = (db, m) =>
	db
		.prepare(
			"insert into messages (at, platform, chat, sender, sender_id, role, text, attachments) values (?, ?, ?, ?, ?, ?, ?, ?)",
		)
		.run(
			now(),
			m.platform ?? null,
			m.chat ?? null,
			m.sender ?? null,
			m.senderId ?? null,
			m.role,
			m.text,
			JSON.stringify(m.attachments ?? []),
		);

/**
 * A process's identity: its pid and start time (/proc/<pid>/stat field 22). A pid alone is reused
 * after a sandbox restart, so a stale row would look alive; the start time tells them apart.
 */
export const procOf = (pid) => {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		// The command name (field 2) may hold spaces and parentheses: count fields after its closing paren
		return `${pid}:${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`;
	} catch {
		return null;
	}
};

/** Whether the process a procOf() value names is still running. Without /proc (macOS), by pid only. */
export const procAlive = (proc) => {
	if (typeof proc !== "string") return false;
	const pid = Number.parseInt(proc, 10);
	if (proc.includes(":")) return procOf(pid) === proc;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs work while holding the coordinator lock, so the coordinator's session file has one writer.
 * The lock is a row in obra.db taken inside BEGIN IMMEDIATE; a row left by a dead process is taken over.
 * `name` is the session it guards: the app has one per chat.
 */
export const withCoordinatorLock = async (db, work, { timeoutMs = 25 * 60_000, name = "coordinator" } = {}) => {
	const deadline = Date.now() + timeoutMs;
	const self = procOf(process.pid) ?? String(process.pid);
	const take = () =>
		transaction(db, () => {
			const row = db.prepare("select proc from locks where name = ?").get(name);
			if (row && row.proc !== self && procAlive(row.proc)) return false;
			db.prepare("insert or replace into locks (name, proc, at) values (?, ?, ?)").run(name, self, now());
			return true;
		});
	// Another writer holding obra.db past the busy timeout is a wait, not a failed turn
	const tryTake = () => {
		try {
			return take();
		} catch (error) {
			if (error.errcode === 5 || /locked|busy/i.test(error.message)) return false;
			throw error;
		}
	};
	while (!tryTake()) {
		if (Date.now() > deadline) throw new Error("The obra is busy with another message.");
		await sleep(250);
	}
	try {
		return await work();
	} finally {
		db.prepare("delete from locks where name = ? and proc = ?").run(name, self);
	}
};

/** Fills {codigo}, {nombre} and {{NAME}} placeholders of a packaged template. */
export const fill = (template, values) =>
	template.replace(/\{\{([A-Z_]+)\}\}|\{(codigo|nombre)\}/g, (match, upper, lower) => values[upper ?? lower] ?? match);
