// The obra memory is ~/.ctrl/agent/AGENTS.md, loaded by pi into every run's prompt. Only the
// coordinator may change it, and it stays under MAX_MEMORY_CHARS: whatever grows it past the cap
// (edit, write or shell) is undone back to the last memory under the cap, and the model is told.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { MAX_MEMORY_CHARS, MEMORY_PATH } from "../lib/obra.mjs";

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

/** The memory's text: "" when there is none yet, null when it can't be read (then nothing is undone). */
const readMemory = (): string | null => {
	try {
		return readFileSync(MEMORY_PATH, "utf8");
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? "" : null;
	}
};

export default function memory(pi: ExtensionAPI) {
	// The last memory seen under the cap (or the smallest seen over it): what an overgrown memory goes back to
	let lastGood: string | null = null;

	pi.on("tool_call", async (event, ctx) => {
		lastGood ??= readMemory();
		if (!isThread()) return;
		if (isToolCallEventType("edit", event) || isToolCallEventType("write", event)) {
			if (target(event.input.path, ctx.cwd) !== realDir(MEMORY_PATH)) return;
			return { block: true, reason: "Threads do not edit the obra memory. Put lasting facts in your report." };
		}
		// shortcut: a thread's shell write to the memory is caught by name only; a script that builds the
		// path is not. Move the memory out of the threads' reach (file permissions) if that ever matters
		if (isToolCallEventType("bash", event) && /AGENTS\.md/i.test(event.input.command)) {
			return { block: true, reason: "Threads do not touch the obra memory. Put lasting facts in your report." };
		}
	});

	pi.on("tool_result", async (event) => {
		const now = readMemory();
		if (now === null) return;
		// Within the cap, or shrinking toward it: kept, so cleaning up an overgrown memory step by step works
		if (lastGood === null || now.length <= MAX_MEMORY_CHARS || now.length <= lastGood.length) {
			lastGood = now;
			return;
		}
		writeFileSync(MEMORY_PATH, lastGood);
		// Only a call that could have written it gets the error; another tool's result is left as it is
		if (!["edit", "write", "bash", "codemode"].includes(event.toolName)) return;
		return {
			isError: true,
			content: [
				{
					type: "text",
					text: `Not saved: the obra memory would be ${now.length} characters, and it must stay under ${MAX_MEMORY_CHARS}. It is back to its last ${lastGood.length} characters. Drop what no longer matters and save again.`,
				},
			],
		};
	});
}
