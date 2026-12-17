// A stand-in for ctrl-agent in tests: /llm for Anthropic and OpenCode Go (scripted replies, streamed
// in each provider's SSE format), /agent/thread-done and /agent/tools (absent: no Ctrl+ in tests).
import { createServer } from "node:http";

const sse = (res, events) => {
	res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
	for (const event of events) res.write(event);
	res.end();
};

const anthropicEvents = (reply, n) => {
	const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
	const usage = { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: n > 1 ? 80 : 0 };
	const out = [
		ev("message_start", {
			message: { id: `msg_${n}`, type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, usage },
		}),
	];
	if (reply.tool) {
		out.push(
			ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: `toolu_${n}`, name: reply.tool.name, input: {} } }),
			ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(reply.tool.input) } }),
			ev("content_block_stop", { index: 0 }),
			ev("message_delta", { delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } }),
		);
	} else {
		out.push(
			ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
			ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: reply.text } }),
			ev("content_block_stop", { index: 0 }),
			ev("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 20 } }),
		);
	}
	out.push(ev("message_stop", {}));
	return out;
};

const openaiEvents = (reply, n) => {
	const chunk = (delta, finish = null) =>
		`data: ${JSON.stringify({ id: `chatcmpl_${n}`, object: "chat.completion.chunk", model: "deepseek-v4.1-flash", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
	const out = [chunk({ role: "assistant", content: "" })];
	if (reply.tool) {
		out.push(
			chunk({
				tool_calls: [
					{ index: 0, id: `call_${n}`, type: "function", function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.input) } },
				],
			}),
			chunk({}, "tool_calls"),
		);
	} else {
		out.push(chunk({ content: reply.text }), chunk({}, "stop"));
	}
	out.push(
		`data: ${JSON.stringify({ id: `chatcmpl_${n}`, object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } })}\n\n`,
		"data: [DONE]\n\n",
	);
	return out;
};

const readBody = async (req) => {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	const text = Buffer.concat(chunks).toString("utf8");
	return text ? JSON.parse(text) : {};
};

/**
 * Starts the mock. `reply({ provider, body, n })` returns `{ text }` or `{ tool: { name, input } }`,
 * or a Promise of one; `delayMs` holds each model answer to make overlapping turns visible.
 */
export const startMockCtrl = async ({ reply, tools, delayMs = 0 }) => {
	const calls = [];
	const reports = [];
	const toolCalls = [];
	let n = 0;
	const server = createServer(async (req, res) => {
		const body = await readBody(req);
		const auth = req.headers.authorization ?? (req.headers["x-api-key"] ? `Bearer ${req.headers["x-api-key"]}` : "");
		if (req.url === "/agent/thread-done") {
			reports.push({ auth, ...body });
			res.writeHead(200).end("{}");
			return;
		}
		if (req.url?.startsWith("/agent/tools/") && tools) {
			const name = req.url.slice("/agent/tools/".length);
			toolCalls.push({ name, auth, body });
			const out = await tools({ name, auth, body });
			res.writeHead(out.status ?? 200, { "Content-Type": "application/json" }).end(JSON.stringify(out.body ?? out));
			return;
		}
		const provider = req.url?.startsWith("/llm/anthropic/") ? "anthropic" : req.url?.startsWith("/llm/opencode-go/") ? "opencode-go" : null;
		if (!provider) {
			res.writeHead(404).end();
			return;
		}
		const call = { provider, body, auth, start: Date.now(), end: 0, n: ++n };
		calls.push(call);
		if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
		const answer = await reply(call);
		call.end = Date.now();
		sse(res, provider === "anthropic" ? anthropicEvents(answer, call.n) : openaiEvents(answer, call.n));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	return { url: `http://127.0.0.1:${port}`, calls, reports, toolCalls, close: () => new Promise((resolve) => server.close(resolve)) };
};

/** The last user text a provider request carries, whatever the API shape. */
export const lastUserText = (body) => {
	const messages = body.messages ?? [];
	const last = messages.findLast((m) => m.role === "user" || m.role === "tool");
	if (!last) return "";
	if (typeof last.content === "string") return last.content;
	return last.content
		.map((part) => part.text ?? (typeof part.content === "string" ? part.content : JSON.stringify(part.content ?? "")))
		.join("");
};

/** Tool names a provider request declares. */
export const declaredTools = (body) => (body.tools ?? []).map((t) => t.name ?? t.function?.name);
