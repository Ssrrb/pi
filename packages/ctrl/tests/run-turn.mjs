// Runs ctrl-turn as the sandbox would, for the tests.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CTRL_TURN = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "ctrl-turn.mjs");
const OBRA = { codigo: "TN-12", nombre: "Torre Norte" };

/** Runs one ctrl-turn in `home` as the sandbox would, with no provider key in its environment. */
export const runTurn = (home, agentUrl, message, env = {}) =>
	new Promise((resolve) => {
		const child = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", CTRL_TURN], {
			env: { PATH: process.env.PATH, HOME: home, CTRL_TOKEN: "ctrl1.test.token", CTRL_PI_BIN: process.env.CTRL_PI_BIN ?? "pi", ...env },
		});
		let out = "";
		let err = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (err += d));
		child.on("close", (code) => resolve({ code, out: out.trim() ? JSON.parse(out) : null, err: `${err}${out}` }));
		child.stdin.end(
			JSON.stringify({ kind: "message", date: "2026-12-06", platform: "Telegram", chat: "grupo TN-12", sender: "Ana", obra: OBRA, agentUrl, ...message }),
		);
	});
