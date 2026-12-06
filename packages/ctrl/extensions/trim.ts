// Caps a shell result at write time, before it is kept in the session. pi never prunes old tool output
// (doing so would break the prompt cache), so a long output trimmed now keeps every later prefix valid.
// The full output goes to a file the agent can read when it needs the rest.
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, isBashToolResult } from "@earendil-works/pi-coding-agent";
import { HOME } from "../lib/obra.mjs";

export const MAX_KEPT_CHARS = 8000;
const HEAD_LINES = 40;
const TAIL_LINES = 60;

// Kept a week: long enough for a thread to come back to an output, short enough not to fill the disk
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

// Threads share the folder: a file another one removed meanwhile is skipped
const pruneOld = (dir: string) => {
	for (const name of readdirSync(dir)) {
		const stat = statSync(join(dir, name), { throwIfNoEntry: false });
		if (stat?.isFile() && Date.now() - stat.mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true });
	}
};

/** Copies pi's saved output, or false when it is gone (a cleaned temp folder). */
const copied = (from: string | undefined, to: string) => {
	if (!from) return false;
	try {
		copyFileSync(from, to);
		return true;
	} catch {
		return false;
	}
};

/** The first and last lines of a long text, within the cap, with a note naming the saved file. */
export const trimmed = (text: string, file: string, whole = true) => {
	const lines = text.split("\n");
	const head = lines.slice(0, HEAD_LINES).join("\n").slice(0, MAX_KEPT_CHARS / 2);
	const tail = lines.slice(-TAIL_LINES).join("\n").slice(-MAX_KEPT_CHARS / 2);
	const note = whole ? `the full output is in ${file}` : `only these ${text.length} characters of the output could be kept, in ${file}`;
	return `${head}\n[… ${note} …]\n${tail}`;
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		// Codemode scripts get the full output: they filter it before anything reaches the model
		if (!isBashToolResult(event) || event.parentToolCallId) return;
		const text = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		if (text.length <= MAX_KEPT_CHARS) return;
		const dir = join(HOME, "tmp");
		mkdirSync(dir, { recursive: true });
		pruneOld(dir);
		const file = join(dir, `${Date.now()}-${event.toolCallId.replace(/[^\w-]/g, "_")}.txt`);
		// pi already saved the whole output when it cut it to its own limit (2000 lines, 50 KB), in the
		// OS temp folder: copied here, where it outlasts a restart as long as the note naming it
		const saved = copied(event.details?.fullOutputPath, file);
		if (!saved) writeFileSync(file, text);
		// Without pi's file, only what pi kept could be saved
		const whole = saved || !event.details?.truncation;
		return { content: [{ type: "text", text: trimmed(text, file, whole) }] };
	});
}
