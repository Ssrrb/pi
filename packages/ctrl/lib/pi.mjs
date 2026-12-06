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

const COMPLETE = new Set(["stop", "length"]);

/**
 * Runs pi with the obra's agent directory and session store. Resolves with the final reply; rejects
 * when pi cannot start, exits non-zero, stops mid-run, or runs past timeoutMs. The rejection's
 * `partial` holds the last text the run wrote, for a report of how far it got.
 */
export const runPi = ({ args, prompt, env = {}, timeoutMs = 20 * 60_000, onChild }) =>
	new Promise((resolve, reject) => {
		// The prompt goes on stdin: an argument is capped at 128 KiB and visible to every process in `ps`
		const child = spawn(process.env.CTRL_PI_BIN ?? "pi", ["--mode", "json", ...args], {
			cwd: homedir(),
			env: {
				...process.env,
				PI_CODING_AGENT_DIR: AGENT_DIR,
				PI_CODING_AGENT_SESSION_DIR: SESSIONS_DIR,
				PI_OFFLINE: "1",
				...env,
			},
			stdio: ["pipe", "pipe", "pipe"],
		});
		child.stdin.on("error", () => {});
		child.stdin.end(prompt);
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
			// Only a run that exited cleanly and ended its last message normally has a final answer; a
			// killed run's last message is an intermediate one ("voy a buscar…" before a tool call)
			if (code !== 0 || !COMPLETE.has(reply.stopReason)) {
				const why = reply.errorMessage ?? stderr.trim().split("\n").slice(-3).join(" | ");
				reject(Object.assign(new Error(`pi exited with ${signal ?? code}: ${why}`), { partial: reply.text }));
				return;
			}
			resolve({ ...reply, exitCode: code, signal });
		});
	});
