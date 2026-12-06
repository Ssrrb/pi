// The obra memory is ~/.ctrl/agent/AGENTS.md, loaded by pi into every run's prompt. Only the
// coordinator may change it; it has no size cap, the coordinator keeps it current.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { MEMORY_PATH } from "../lib/obra.mjs";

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

export default function memory(pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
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

}
