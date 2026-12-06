// Caps a shell result at write time, before it is kept in the session. pi never prunes old tool output
// (doing so would break the prompt cache), so a long output trimmed now keeps every later prefix valid.
// The full output goes to a file the agent can read when it needs the rest.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, isBashToolResult } from "@earendil-works/pi-coding-agent";
import { HOME } from "../lib/obra.mjs";

export const MAX_KEPT_CHARS = 8000;
const HEAD_LINES = 40;
const TAIL_LINES = 60;

/** The first and last lines of a long text, within the cap, with a note naming the full file. */
export const trimmed = (text: string, file: string) => {
	const lines = text.split("\n");
	const head = lines.slice(0, HEAD_LINES).join("\n").slice(0, MAX_KEPT_CHARS / 2);
	const tail = lines.slice(-TAIL_LINES).join("\n").slice(-MAX_KEPT_CHARS / 2);
	return `${head}\n[… ${text.length} characters in all; the full output is in ${file} …]\n${tail}`;
};

export default function trim(pi: ExtensionAPI) {
	pi.on("tool_result", async (event) => {
		// Codemode scripts get the full output: they filter it before anything reaches the model
		if (!isBashToolResult(event) || event.parentToolCallId) return;
		const text = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		if (text.length <= MAX_KEPT_CHARS) return;
		// pi already saved the whole output when it cut it to its own limit (2000 lines, 50 KB)
		let file = event.details?.fullOutputPath;
		if (!file) {
			const dir = join(HOME, "tmp");
			mkdirSync(dir, { recursive: true });
			file = join(dir, `${event.toolCallId.replace(/[^\w-]/g, "_")}.txt`);
			writeFileSync(file, text);
		}
		return { content: [{ type: "text", text: trimmed(text, file) }] };
	});
}
