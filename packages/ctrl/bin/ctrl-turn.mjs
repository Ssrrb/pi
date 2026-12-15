#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
// One coordinator turn. Reads a JSON message on stdin, logs it to obra.db, runs the coordinator's pi
// session under the obra lock, and prints {"text", "files"}: the reply and the files it chose to send.
//
// stdin: {
//   kind: "message" | "report",
//   text, date ("2026-12-06"), platform ("WhatsApp"), chat ("grupo TN-12"), sender, senderId,
//   attachments: ["/home/daytona/work/inbox/factura-1.jpg"],
//   thread (kind "report": the thread's name),
//   ticket (opaque; handed to threads so their report returns to this chat),
//   obra: { codigo, nombre }, agentUrl,
//   modo ("app": the company's desktop app: its own prompt and no threads; absent: an obra's chats)
// }
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { HOME, logMessage, openDb, withCoordinatorLock } from "../lib/obra.mjs";
import { runPi } from "../lib/pi.mjs";
import { setupAgentHome } from "../lib/setup.mjs";

const readStdin = async () => {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

// Header fields come from chat platforms (display names, group titles): one line, no brackets or quotes
const field = (value) => String(value ?? "").replace(/[\r\n[\]"]+/g, " ").trim();

/**
 * The message as the coordinator sees it: who, where and which day ride at the top; never the time.
 * Text and reports are JSON-quoted, so no one can write a line that passes for another message.
 */
const promptFor = (input) => {
	if (input.kind === "report") {
		const head = `[${field(input.date)} · informe de ${field(input.thread)}] ${JSON.stringify(input.text ?? "")}`;
		// A stopped or failed run's figures are partial: nothing from it belongs in the memory
		if (/^(Falló: |Detenido(: | antes de terminar\.))/.test(input.text ?? "")) return head;
		// Outside the quoted report: in the A/B the coordinator answered a report without saving anything
		return `${head}\n(Once the report checks out, add to your notes the facts a later request will need, one line each with source and date.)`;
	}
	const files = (input.attachments ?? []).map((path) => `(adjunto: ${JSON.stringify(path)})`).join(" ");
	return `[${field(input.date)} · ${field(input.platform)}, ${field(input.chat)}] ${field(input.sender)}: ${JSON.stringify(input.text ?? "")}${files ? ` ${files}` : ""}`;
};

const chatId = (chat) => {
	if (!/^[A-Za-z0-9_-]{1,100}$/.test(chat ?? "")) throw new Error("An app turn needs its chat id (letters, digits, - and _).");
	return chat;
};

const readOutbox = (path) =>
	existsSync(path)
		? readFileSync(path, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((line) => JSON.parse(line))
		: [];

const main = async () => {
	const input = await readStdin();
	setupAgentHome({ ...input.obra, agentUrl: input.agentUrl, modo: input.modo });
	const db = openDb();
	logMessage(db, {
		platform: input.platform,
		chat: input.chat,
		sender: input.kind === "report" ? input.thread : input.sender,
		senderId: input.senderId,
		role: input.kind === "report" ? "report" : "user",
		text: input.text ?? "",
		attachments: input.attachments,
	});
	for (const path of input.attachments ?? []) {
		db.prepare("insert into files (path, origin, at) values (?, 'chat', ?)").run(path, new Date().toISOString());
	}

	mkdirSync(join(HOME, "outbox"), { recursive: true });
	const outbox = join(HOME, "outbox", `${process.pid}.jsonl`);
	rmSync(outbox, { force: true });
	// The app keeps one session per chat (its chats are separate conversations); an obra has one coordinator
	const session = input.modo === "app" ? `app-${chatId(input.chat)}` : "coordinator";
	const reply = await withCoordinatorLock(
		db,
		() =>
			runPi({
				args: ["--session-id", session],
				prompt: promptFor(input),
				env: {
					CTRL_ROLE: "coordinator",
					// The app answers in the same request: a thread's report would have no chat to come back to
					CTRL_THREADS: input.modo === "app" ? "off" : "on",
					// The app asks the person before a command that isn't a lone ctrl call, once the chat read documents (extensions/approval.ts)
					CTRL_APPROVAL: input.modo === "app" ? "on" : "off",
					// Threads started in this turn post their report here
					CTRL_AGENT_URL: input.agentUrl,
					CTRL_OUTBOX: outbox,
					CTRL_TICKET: input.ticket ?? "",
					CTRL_CHAT: input.chat ?? "",
					CTRL_REQUESTER: input.kind === "report" ? "" : (input.sender ?? ""),
				},
			}),
		{ name: session },
	);
	const files = readOutbox(outbox);
	rmSync(outbox, { force: true });
	logMessage(db, { platform: input.platform, chat: input.chat, role: "assistant", text: reply.text });
	process.stdout.write(`${JSON.stringify({ text: reply.text, files })}\n`);
};

main().catch((error) => {
	process.stdout.write(`${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })}\n`);
	process.exit(1);
});
