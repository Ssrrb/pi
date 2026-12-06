// The obra memory is ~/.ctrl/agent/AGENTS.md, loaded by pi into every run's prompt. Only the
// coordinator may change it. It is meant to be a short index of current facts with sources
// (agent/SYSTEM.md), detail found on demand in obra.db and the files. A change that leaves it past
// MEMORY_BUDGET is kept and the coordinator reminded to prune; only a runaway past MEMORY_CEILING
// (a pasted document, a shell append) is undone, so no turn's prompt ever carries an unbounded memory.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { MEMORY_BUDGET, MEMORY_CEILING, MEMORY_PATH } from "../lib/obra.mjs";

const isThread = () => process.env.CTRL_ROLE === "thread";

const realDir = (path: string) => {
	try {
		return join(realpathSync(dirname(path)), basename(path));
	} catch {
		return path;
	}
};

/** Where a path argument of edit/write lands, spelled the way pi's own tools resolve it. */
const target = (path: string, cwd: string) =>
	realDir(
		resolve(
			cwd,
			path
				.replace(/[  -   　]/g, " ")
				.replace(/^@/, "")
				.replace(/^~(?=\/|$)/, homedir()),
		),
	);

/** The memory's text: "" when there is none yet, null when it can't be read. */
const readMemory = (): string | null => {
	try {
		return readFileSync(MEMORY_PATH, "utf8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : null;
	}
};

export default function memory(pi: ExtensionAPI) {
	// The memory as last seen after a tool call: a reminder or an undo only follows a change to it
	let seen: string | null = null;

	pi.on("tool_call", async (event, ctx) => {
		seen ??= readMemory();
		if (!isThread()) return;
		if (isToolCallEventType("edit", event) || isToolCallEventType("write", event)) {
			if (target(event.input.path, ctx.cwd) !== realDir(MEMORY_PATH)) return;
			return { block: true, reason: "Threads do not edit the obra memory. Put lasting facts in your report." };
		}
		// shortcut: a thread's shell or codemode write to the memory is caught by name only; a script that
		// builds the path is not. Move the memory out of the threads' reach (file permissions) if that ever matters
		if ((event.toolName === "bash" || event.toolName === "codemode") && /AGENTS\.md/i.test(JSON.stringify(event.input))) {
			return { block: true, reason: "Threads do not touch the obra memory. Put lasting facts in your report." };
		}
	});

	pi.on("tool_result", async (event) => {
		// Only the coordinator acts: a thread's older copy would overwrite the coordinator's newer saves
		if (isThread()) return;
		const now = readMemory();
		if (now === null || now === seen) return;
		let text: string;
		if (now.length > MEMORY_CEILING && seen !== null && now.length > seen.length) {
			writeFileSync(MEMORY_PATH, seen);
			text = `Not saved: the obra memory would be ${now.length} characters, past the ${MEMORY_CEILING} it can never exceed, so it is back to its last ${seen.length}. It is an index: one line per current fact with its source and date. Leave documents and history in the files and obra.db, and look them up when needed.`;
		} else {
			seen = now;
			if (now.length <= MEMORY_BUDGET) return;
			text = `Note: the obra memory is now ${now.length} characters and is read on every turn. Keep it a short index: replace changed facts, drop what no longer holds, and leave detail in the files and obra.db, where you can look it up.`;
		}
		return { content: [...event.content, { type: "text" as const, text }] };
	});
}
