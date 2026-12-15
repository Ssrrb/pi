// The desktop app's approval guard (modo app only, CTRL_APPROVAL=on): before each bash command pi asks the app
// (POST <CTRL_AGENT_URL>/agent/approval) whether it may run now. Once the chat read company documents, the app
// lets only a lone `ctrl` call through; any other command becomes a card for the person, and pi is told to end
// its turn. The app runs it if they approve. Fails closed: no clear yes, no command.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event) => {
		if (process.env.CTRL_APPROVAL !== "on" || event.toolName !== "bash") return;
		const command = (event.input as { command?: unknown }).command;
		let answer: { allow?: unknown; reason?: unknown } = {};
		try {
			const response = await fetch(`${process.env.CTRL_AGENT_URL?.replace(/\/+$/, "")}/agent/approval`, {
				method: "POST",
				headers: { Authorization: `Bearer ${process.env.CTRL_TOKEN}`, "Content-Type": "application/json" },
				body: JSON.stringify({ command }),
				signal: AbortSignal.timeout(30_000),
			});
			if (response.ok) answer = await response.json();
		} catch {
			// refused below
		}
		if (answer.allow === true) return;
		return {
			block: true,
			reason: typeof answer.reason === "string" ? answer.reason : "The app did not approve this command. Do not run it another way; tell the person.",
		};
	});
}
