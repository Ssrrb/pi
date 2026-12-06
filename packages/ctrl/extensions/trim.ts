// pi cuts a shell result to 2000 lines or 50 KB, keeping its end. Obra documents (certificados of
// 28-53 KB, larger presupuestos) need to be read whole, and the models have 1M-token windows, so the
// whole output goes back to the model, read from the file pi saved. Only a runaway output past
// RUNAWAY_CHARS (a log, a binary, a whole folder) is cut, keeping its start and end, with the full
// output saved in ~/.ctrl/tmp to read by parts. Codemode scripts are left alone: they filter first.
import { closeSync, copyFileSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, isBashToolResult } from "@earendil-works/pi-coding-agent";
import { HOME } from "../lib/obra.mjs";

// About 50K tokens: four times the largest certificado, far below the point where pi compacts
export const RUNAWAY_CHARS = 200_000;

// Kept a week: long enough for a thread to come back to an output, short enough not to fill the disk
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

// Threads share the folder: a file another one removed meanwhile is skipped
const pruneOld = (dir: string) => {
	for (const name of readdirSync(dir)) {
		const stat = statSync(join(dir, name), { throwIfNoEntry: false });
		if (stat?.isFile() && Date.now() - stat.mtimeMs > KEEP_MS) rmSync(join(dir, name), { force: true });
	}
};

/** `length` bytes of the file from `start`, as text (a split character at either end is dropped). */
const readPart = (fd: number, start: number, length: number) => {
	const buffer = Buffer.alloc(length);
	const read = readSync(fd, buffer, 0, length, start);
	return buffer.subarray(0, read).toString("utf8").replace(/^\uFFFD+|\uFFFD+$/g, "");
};

/**
 * pi's saved output: whole when it fits under RUNAWAY_CHARS, else only its start and end (never the
 * whole of a huge log in memory). undefined when it is gone (a cleaned temp folder).
 */
const savedOutput = (path: string | undefined) => {
	if (!path) return undefined;
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return undefined;
	}
	try {
		const { size } = statSync(path);
		// A character takes at least one byte: a file this small is never a runaway
		if (size <= RUNAWAY_CHARS) return { whole: readPart(fd, 0, size) };
		const half = RUNAWAY_CHARS / 2;
		const head = readPart(fd, 0, half);
		const tail = readPart(fd, Math.max(half, size - half), half);
		// Whole lines at both ends, unless one line is longer than the half
		const headCut = head.lastIndexOf("\n");
		const tailCut = tail.indexOf("\n");
		return {
			head: headCut > 0 ? head.slice(0, headCut) : head,
			tail: tailCut >= 0 && tailCut < tail.length - 1 ? tail.slice(tailCut + 1) : tail,
			size,
		};
	} finally {
		closeSync(fd);
	}
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		if (!isBashToolResult(event) || event.parentToolCallId || !event.details?.truncation) return;
		const saved = savedOutput(event.details.fullOutputPath);
		// Without pi's file, what pi kept (the end, and its own note) is all there is
		if (!saved) return;
		// pi adds a failed command's exit code to its text only, never to the file: kept
		const kept = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		const exit = kept.match(/\n*Command exited with code \d+\s*$/)?.[0] ?? "";
		if ("whole" in saved) return { content: [{ type: "text", text: saved.whole + exit }] };
		const dir = join(HOME, "tmp");
		mkdirSync(dir, { recursive: true });
		pruneOld(dir);
		const file = join(dir, `${Date.now()}-${event.toolCallId.replace(/[^\w-]/g, "_")}.txt`);
		// Copied out of the OS temp folder, so it outlasts a restart as long as the note naming it
		copyFileSync(event.details.fullOutputPath!, file);
		const note = `[… about ${saved.size - Buffer.byteLength(saved.head) - Buffer.byteLength(saved.tail)} bytes not shown here; the full output is in ${file}. Read the part you need with \`read\` (offset and limit in lines) or \`sed -n 'A,Bp'\` …]`;
		return { content: [{ type: "text", text: `${saved.head}\n${note}\n${saved.tail}${exit}` }] };
	});
}
