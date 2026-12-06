// pi cuts a shell result to 2000 lines or 50 KB, keeping its end. A document read through the shell
// (a certificado, a presupuesto) needs its start, and the rest read by parts. So when pi cut a
// result, the model gets the start of pi's saved full output instead, up to MAX_KEPT_BYTES in whole
// lines, and a note saying from which line to read on. Codemode scripts are left alone: they filter
// their output before anything reaches the model.
import { closeSync, copyFileSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, isBashToolResult } from "@earendil-works/pi-coding-agent";
import { HOME } from "../lib/obra.mjs";

// pi's own limit: about 12K tokens per result, kept in the session until pi compacts it
export const MAX_KEPT_BYTES = 50 * 1024;

// Kept a week: long enough for a thread to come back to an output, short enough not to fill the disk
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

// Threads share the folder: a file another one removed meanwhile is skipped
const pruneOld = (dir: string) => {
	for (const name of readdirSync(dir)) {
		const stat = statSync(join(dir, name), { throwIfNoEntry: false });
		if (stat?.isFile() && Date.now() - stat.mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true });
	}
};

/**
 * The start of pi's saved output, up to MAX_KEPT_BYTES and ending at a line break (so no character
 * is split), with the file's size; undefined when the file is gone. Never reads more than that.
 */
const savedStart = (path: string) => {
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return undefined;
	}
	try {
		const { size } = fstatSync(fd);
		const buffer = Buffer.alloc(Math.min(size, MAX_KEPT_BYTES));
		const read = readSync(fd, buffer, 0, buffer.length, 0);
		const whole = read === size;
		const end = whole ? read : buffer.lastIndexOf(0x0a, read - 1) + 1;
		// One line longer than the limit: cut inside it, at a character boundary
		const start = end > 0 ? buffer.subarray(0, end).toString("utf8") : buffer.subarray(0, read).toString("utf8").replace(/�+$/, "");
		return { start, whole, size };
	} finally {
		closeSync(fd);
	}
};

/** A copy of pi's saved output in ~/.ctrl/tmp, which outlasts a restart; pi's own path if that fails. */
const keep = (path: string, toolCallId: string) => {
	try {
		const dir = join(HOME, "tmp");
		mkdirSync(dir, { recursive: true });
		pruneOld(dir);
		const file = join(dir, `${Date.now()}-${toolCallId.replace(/[^\w-]/g, "_")}.txt`);
		copyFileSync(path, file);
		return file;
	} catch {
		return path;
	}
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		const path = event.details?.fullOutputPath;
		if (!isBashToolResult(event) || event.parentToolCallId || !event.details?.truncation || !path) return;
		const saved = savedStart(path);
		// Without pi's file, what pi kept (the end, and its own note) is all there is
		if (!saved) return;
		// pi adds a failed command's exit code to its text only, never to the file: kept
		const kept = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		const exit = kept.match(/\n*Command exited with code \d+\s*$/)?.[0] ?? "";
		if (saved.whole) return { content: [{ type: "text", text: saved.start + exit }] };
		const shown = saved.start.split("\n").length - (saved.start.endsWith("\n") ? 1 : 0);
		const file = keep(path, event.toolCallId);
		const note = `[… ${saved.size - Buffer.byteLength(saved.start)} more bytes not shown. The full output is in ${file}: read on from line ${shown + 1} with \`read\` (offset ${shown + 1}) before relying on what is missing …]`;
		return { content: [{ type: "text", text: `${saved.start}${saved.start.endsWith("\n") ? "" : "\n"}${note}${exit}` }] };
	});
}
