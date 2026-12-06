// The obra memory is ~/.ctrl/agent/AGENTS.md, loaded by pi into every run's prompt. Only the
// coordinator may change it, and it stays under MAX_MEMORY_CHARS: an edit or write that grows it
// past the cap is undone and the model is told to drop what no longer matters.
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { MAX_MEMORY_CHARS, MEMORY_PATH } from "../lib/obra.mjs";

const isThread = () => process.env.CTRL_ROLE === "thread";

/** Where a path argument of read/edit/write points, with ~ expanded like pi does. */
const target = (path: string, cwd: string) => resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()));

const readMemory = () => {
	try {
		return readFileSync(MEMORY_PATH, "utf8");
	} catch {
		return "";
	}
};

export default function memory(pi: ExtensionAPI) {
	// The memory before each coordinator edit, by tool call, to undo an edit past the cap
	const before = new Map<string, string>();

	pi.on("tool_call", async (event, ctx) => {
		if (isToolCallEventType("edit", event) || isToolCallEventType("write", event)) {
			if (target(event.input.path, ctx.cwd) !== MEMORY_PATH) return;
			if (isThread()) {
				return { block: true, reason: "Threads do not edit the obra memory. Put lasting facts in your report." };
			}
			before.set(event.toolCallId, readMemory());
			return;
		}
		// shortcut: a thread's shell write to the memory is caught by name only; a script that builds the
		// path is not. Move the memory out of the threads' reach (file permissions) if that ever matters
		if (isThread() && isToolCallEventType("bash", event) && /AGENTS\.md/i.test(event.input.command)) {
			return { block: true, reason: "Threads do not touch the obra memory. Put lasting facts in your report." };
		}
	});

	pi.on("tool_result", async (event) => {
		const previous = before.get(event.toolCallId);
		if (previous === undefined) return;
		before.delete(event.toolCallId);
		const now = readMemory();
		if (now.length <= MAX_MEMORY_CHARS) return;
		writeFileSync(MEMORY_PATH, previous);
		return {
			isError: true,
			content: [
				{
					type: "text",
					text: `Not saved: the obra memory would be ${now.length} characters, and it must stay under ${MAX_MEMORY_CHARS}. It is unchanged. Drop what no longer matters and save again.`,
				},
			],
		};
	});
}
