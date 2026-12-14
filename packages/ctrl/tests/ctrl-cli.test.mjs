// The `ctrl` command against a stand-in /agent/tools: listing, help, a call, a refusal, bad usage.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CTRL = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "ctrl.mjs");
const seen = [];
const server = createServer(async (req, res) => {
	let body = "";
	for await (const chunk of req) body += chunk;
	seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
	if (req.headers.authorization !== "Bearer tok") return res.writeHead(401).end("{}");
	const send = (status, value) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
	if (req.method === "GET" && req.url === "/agent/tools") return res.writeHead(200).end("searchObra: Search everything.\n");
	if (req.method === "GET" && req.url === "/agent/tools/searchObra") return send(200, { description: "Search.", input: { type: "object" } });
	if (req.method === "GET") return send(404, { error: "No tool named x." });
	if (body.length > 50) return send(413, { error: "Request too large." });
	if (req.url === "/agent/tools/html") return res.writeHead(502).end("<html>bad gateway</html>");
	const args = JSON.parse(body);
	if (args.query === "no") return send(200, { text: "Ctrl+ doesn't show that.", isError: true });
	return send(200, { text: `found ${args.query}` });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

const run = (args, { token = "tok", input } = {}) =>
	new Promise((resolve) => {
		const child = execFile(process.execPath, [CTRL, ...args], { env: { CTRL_AGENT_URL: url, CTRL_TOKEN: token } }, (error, stdout, stderr) =>
			resolve({ code: error?.code ?? 0, stdout, stderr }),
		);
		if (input !== undefined) child.stdin.end(input);
		else child.stdin.end();
	});

test("ctrl lists the tools, and help shows one's arguments", async () => {
	const list = await run([]);
	assert.equal(list.code, 0);
	assert.match(list.stdout, /^searchObra: Search everything\./);
	const help = await run(["help", "searchObra"]);
	assert.equal(help.code, 0);
	assert.match(help.stdout, /searchObra: Search\.[\s\S]*"type": "object"/);
	assert.equal((await run(["help", "x"])).code, 1);
});

test("ctrl calls a tool with JSON from the argument or stdin, with the obra token", async () => {
	const a = await run(["searchObra", '{"query":"hormigón"}']);
	assert.deepEqual([a.code, a.stdout], [0, "found hormigón\n"]);
	const b = await run(["searchObra", "-"], { input: '{"query":"acero"}' });
	assert.deepEqual([b.code, b.stdout], [0, "found acero\n"]);
	const call = seen.findLast((r) => r.method === "POST");
	assert.deepEqual([call.url, call.auth], ["/agent/tools/searchObra", "Bearer tok"]);
});

test("a refusal exits 1 with the tool's words; bad usage exits 2 before any request", async () => {
	const refused = await run(["searchObra", '{"query":"no"}']);
	assert.deepEqual([refused.code, refused.stdout], [1, "Ctrl+ doesn't show that.\n"]);
	const before = seen.length;
	assert.equal((await run(["searchObra", "not json"])).code, 2);
	assert.equal((await run(["../x", "{}"])).code, 2);
	assert.equal(seen.length, before);
	assert.match((await run([], { token: "bad" })).stderr, /token expired or is invalid/);
});

test("an error status is a failure with one line, never an empty success or a stack trace", async () => {
	const big = await run(["searchObra", JSON.stringify({ query: "x".repeat(100) })]);
	assert.deepEqual([big.code, big.stderr], [1, "Request too large.\n"]);
	const html = await run(["html", "{}"]);
	assert.deepEqual([html.code, html.stderr], [1, "ctrl: html failed (502).\n"]);
	const helpHtml = await run(["help", "html"]);
	assert.equal(helpHtml.code, 1);
	assert.doesNotMatch(helpHtml.stderr, /SyntaxError|at /);
	server.close();
	const down = await run(["searchObra", "{}"]);
	assert.equal(down.code, 1);
	assert.match(down.stderr, /could not be reached/);
});
