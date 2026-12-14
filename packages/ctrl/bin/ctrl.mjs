#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
// The obra's Ctrl+ tools as one command, so pi needs no MCP and carries no tool definitions in its
// context: a skill names the calls it needs. The tools run in ctrl-agent (/agent/tools), which holds the
// Ctrl+ credentials; this sandbox only has CTRL_TOKEN, which names this obra and nothing else.
//   ctrl                        one line per tool
//   ctrl help <tool>            what it does and its arguments (JSON schema)
//   ctrl <tool> '<json args>'   calls it (or the JSON on stdin: ctrl <tool> -)
// Prints the tool's answer. Exit 0 on success, 1 when the tool refused or failed, 2 on bad usage.

const TIMEOUT_MS = 10 * 60_000;
const [first, second] = process.argv.slice(2);

const fail = (message, code = 1) => {
	process.stderr.write(`${message}\n`);
	process.exit(code);
};

const base = process.env.CTRL_AGENT_URL?.replace(/\/+$/, "");
if (!base || !process.env.CTRL_TOKEN) fail("ctrl: CTRL_AGENT_URL and CTRL_TOKEN must be set (they are, inside a turn).", 2);

const request = async (path, init = {}) => {
	try {
		const res = await fetch(`${base}/agent/tools${path}`, {
			...init,
			headers: { Authorization: `Bearer ${process.env.CTRL_TOKEN}`, "Content-Type": "application/json" },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		const text = await res.text();
		if (res.status === 401) fail("ctrl: the obra token expired or is invalid.");
		return { status: res.status, text };
	} catch (error) {
		return fail(`ctrl: Ctrl+ could not be reached (${error?.name ?? "error"}). Try again in a minute.`);
	}
};

// The server's JSON, or a one-line failure naming the status: never a stack trace in the model's context
const json = ({ status, text }, what) => {
	try {
		return JSON.parse(text);
	} catch {
		return fail(`ctrl: ${what} failed (${status}).`);
	}
};

const readStdin = async () => {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	return Buffer.concat(chunks).toString("utf8");
};

const name = /^[A-Za-z][A-Za-z0-9_]{0,99}$/;

if (!first || first === "--help" || first === "-h") {
	const { status, text } = await request("");
	if (status !== 200) fail(`ctrl: listing failed (${status}).`);
	process.stdout.write(text + "\nctrl help <tool> shows one's arguments; ctrl <tool> '<json>' calls it.\n");
} else if (first === "help") {
	if (!second || !name.test(second)) fail("ctrl help <tool>", 2);
	const response = await request(`/${second}`);
	const body = json(response, "help");
	if (response.status !== 200) fail(body.error ?? `ctrl: help failed (${response.status}).`);
	const { description, input } = body;
	process.stdout.write(`${second}: ${description}\n\nArguments (JSON schema):\n${JSON.stringify(input, null, 2)}\n`);
} else {
	if (!name.test(first)) fail(`ctrl: not a tool name: ${first}`, 2);
	const raw = second === "-" ? await readStdin() : (second ?? "{}");
	try {
		JSON.parse(raw);
	} catch {
		fail(`ctrl: the arguments must be one JSON object, e.g. ctrl ${first} '{"query":"hormigón"}'`, 2);
	}
	const response = await request(`/${first}`, { method: "POST", body: raw });
	const result = json(response, first);
	// Only a 200 with the tool's text is an answer: a 413 or a gateway error is a failure, never an empty success
	if (response.status !== 200 || typeof result.text !== "string") {
		fail(result.text ?? result.error ?? `ctrl: ${first} failed (${response.status}).`);
	}
	process.stdout.write(`${result.text}\n`);
	if (result.isError) process.exit(1);
}
