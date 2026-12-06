// pi cuts a shell result to 2000 lines or 50 KB, keeping its end. A document read through the shell
// (a certificado, a presupuesto) needs its start, and the rest read by parts. So when pi cut a
// result, the model gets the start of pi's saved full output instead, up to MAX_KEPT_BYTES in whole
// lines, the last few lines (where a build's or a test run's verdict is), and a note saying from
// which line to read on. Codemode scripts are left alone: they filter
// their output before anything reaches the model.
import { closeSync, copyFileSync, fstatSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, isBashToolResult } from "@earendil-works/pi-coding-agent";
import { HOME } from "../lib/obra.mjs";

// pi's own limit: about 12K tokens per result, kept in the session until pi compacts it
export const MAX_KEPT_BYTES = 50 * 1024;
// The end of the output, shown under the note
const TAIL_BYTES = 4 * 1024;

// What pi strips from shell output before the model sees it, plus colour codes
const clean = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFF9-\uFFFB]/g, "");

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
 * is split), its last lines, and its size; undefined when the file is gone. Reads only those parts.
 */
const savedParts = (path: string) => {
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return undefined;
	}
	try {
		const { size } = fstatSync(fd);
		const head = Buffer.alloc(Math.min(size, MAX_KEPT_BYTES));
		const read = readSync(fd, head, 0, head.length, 0);
		if (read === size) return { kind: "whole" as const, text: head.toString("utf8") };
		const lineEnd = head.lastIndexOf(0x0a, read - 1) + 1;
		// One line longer than the limit: cut inside it, and the rest is read by byte
		const headBytes = lineEnd > 0 ? lineEnd : read;
		const tail = Buffer.alloc(Math.min(TAIL_BYTES, size - headBytes));
		readSync(fd, tail, 0, tail.length, size - tail.length);
		const tailStart = tail.indexOf(0x0a) + 1;
		return {
			kind: "cut" as const,
			head: head.subarray(0, headBytes).toString("utf8").replace(/\uFFFD+$/, ""),
			headBytes,
			inLine: lineEnd === 0,
			// Whole lines only; nothing when the last line alone is longer than the tail
			tail: tailStart > 0 ? tail.subarray(tailStart).toString("utf8") : "",
			size,
		};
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
		return { file, lasting: true };
	} catch (error) {
		console.error(`ctrl trim: output not kept (${(error as Error).message})`);
		return { file: path, lasting: false };
	}
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		const path = event.details?.fullOutputPath;
		if (!isBashToolResult(event) || event.parentToolCallId || !event.details?.truncation || !path) return;
		const saved = savedParts(path);
		// Without pi's file, what pi kept (the end, and its own note) is all there is
		if (!saved) return;
		// pi adds a failed command's exit code to its text only, never to the file: kept
		const kept = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		const exit = kept.match(/\n*Command exited with code \d+\s*$/)?.[0] ?? "";
		if (saved.kind === "whole") return { content: [{ type: "text", text: clean(saved.text) + exit }] };
		const { file, lasting } = keep(path, event.toolCallId);
		const where = `The full output is in ${file}${lasting ? "" : " (a temporary file)"}`;
		const lines = saved.head.split("\n").length - 1;
		const next = saved.inLine
			? `its first line is cut at byte ${saved.headBytes}: read on with \`tail -c +${saved.headBytes + 1} ${file} | head -c ${MAX_KEPT_BYTES}\``
			: `read on from line ${lines + 1} with \`read\` (offset ${lines + 1})`;
		const note = `[… ${saved.size - saved.headBytes} more bytes, of which only the last lines are shown below. ${where}: ${next} before relying on what is missing …]`;
		const head = clean(saved.head);
		return { content: [{ type: "text", text: `${head}${head.endsWith("\n") ? "" : "\n"}${note}\n${clean(saved.tail)}${exit}` }] };
	});
}
