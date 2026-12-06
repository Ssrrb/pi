// pi cuts a shell result to 2000 lines or 50 KB, keeping its end. Obra documents (certificados of
// 28-53 KB, larger presupuestos) need to be read whole, and the models have 1M-token windows, so the
// whole output goes back to the model, read from the file pi saved. Only a runaway output past
// RUNAWAY_CHARS (a log, a binary, a whole folder) is cut, keeping its start and end, with the full
// output saved in ~/.ctrl/tmp to read by parts. Codemode scripts are left alone: they filter first.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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

/** pi's saved full output, or undefined when it is gone (a cleaned temp folder). */
const fullOutput = (path: string | undefined) => {
	if (!path) return undefined;
	try {
		return readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
};

/** Whole lines from the start of `text` up to `max` characters (cut mid-line only for one huge line). */
const headOf = (text: string, max: number) => {
	const cut = text.lastIndexOf("\n", max);
	return text.slice(0, cut > 0 ? cut : max);
};

/** The start and end of a runaway output, with a note saying how to read the middle. */
export const trimmed = (text: string, file: string) => {
	const head = headOf(text, RUNAWAY_CHARS / 2);
	const tail = [...headOf([...text].reverse().join(""), RUNAWAY_CHARS / 2)].reverse().join("");
	const skipped = text.length - head.length - tail.length;
	return `${head}\n[… ${skipped} characters not shown here; the full output is in ${file}. Read the part you need with \`read\` (offset and limit in lines) or \`sed -n 'A,Bp'\` …]\n${tail}`;
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		if (!isBashToolResult(event) || event.parentToolCallId || !event.details?.truncation) return;
		const full = fullOutput(event.details.fullOutputPath);
		// Without pi's file, what pi kept (the end, and its own note) is all there is
		if (full === undefined) return;
		if (full.length <= RUNAWAY_CHARS) return { content: [{ type: "text", text: full }] };
		const dir = join(HOME, "tmp");
		mkdirSync(dir, { recursive: true });
		pruneOld(dir);
		const file = join(dir, `${Date.now()}-${event.toolCallId.replace(/[^\w-]/g, "_")}.txt`);
		// Copied out of the OS temp folder, so it outlasts a restart as long as the note naming it
		try {
			copyFileSync(event.details.fullOutputPath!, file);
		} catch {
			writeFileSync(file, full);
		}
		return { content: [{ type: "text", text: trimmed(full, file) }] };
	});
}
