// Runs one non-interactive pi process (`pi --mode json`) and returns its final assistant message.
// Tool events stay in the session log on this computer; only the final text leaves this module.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { AGENT_DIR, SESSIONS_DIR } from "./obra.mjs";

/** Splits a JSONL stream on LF only: pi's strings may hold Unicode line separators (see pi docs/json.md). */
export const parseJsonl = (output) =>
	output
		.split("\n")
		.map((line) => line.replace(/\r$/, ""))
		.filter((line) => line.startsWith("{"))
		.flatMap((line) => {
			try {
				return [JSON.parse(line)];
			} catch {
				return [];
			}
		});

/** The final assistant message of a run: its text, why it stopped, and the error when it failed. */
export const finalReply = (events) => {
	const last = events.findLast((e) => e.type === "message_end" && e.message?.role === "assistant");
	if (!last) return { text: "", stopReason: "none" };
	const { content, stopReason, errorMessage } = last.message;
	const text = (Array.isArray(content) ? content : [{ type: "text", text: String(content ?? "") }])
		.filter((part) => part.type === "text")
		.map((part) => part.text)
		.join("")
		.trim();
	return { text, stopReason, errorMessage };
};

/**
 * Runs pi with the obra's agent directory and session store. Resolves with the final reply; rejects
 * when pi cannot start, exits non-zero without a reply, or runs past timeoutMs.
 */
export const runPi = ({ args, prompt, env = {}, timeoutMs = 20 * 60_000, onChild }) =>
	new Promise((resolve, reject) => {
		const child = spawn(process.env.CTRL_PI_BIN ?? "pi", ["--mode", "json", ...args, prompt], {
			cwd: homedir(),
			env: {
				...process.env,
				PI_CODING_AGENT_DIR: AGENT_DIR,
				PI_CODING_AGENT_SESSION_DIR: SESSIONS_DIR,
				PI_OFFLINE: "1",
				...env,
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		onChild?.(child);
		const out = [];
		let stderr = "";
		child.stdout.on("data", (chunk) => out.push(chunk));
		// Only the tail: enough to explain a failure without holding a chatty run's whole log
		child.stderr.on("data", (chunk) => {
			stderr = (stderr + chunk).slice(-4000);
		});
		const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("close", (code, signal) => {
			clearTimeout(timer);
			const reply = finalReply(parseJsonl(Buffer.concat(out).toString("utf8")));
			const failed = code !== 0 || reply.stopReason === "error" || reply.stopReason === "aborted";
			if (reply.stopReason === "none" || (failed && !reply.text)) {
				const why = reply.errorMessage ?? stderr.trim().split("\n").slice(-3).join(" | ");
				reject(new Error(`pi exited with ${signal ?? code}: ${why}`));
				return;
			}
			resolve({ ...reply, exitCode: code, signal });
		});
	});
