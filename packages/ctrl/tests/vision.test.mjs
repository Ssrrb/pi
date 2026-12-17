// Vision extension tests against the real pi binary + mock /llm and /agent/tools:
// visual_inspect delivers native ImageContent blocks, visual_list reads manifests, and the
// VISTA visual-window hook caps active inline images while keeping older ones re-inspectable.
// Run: CTRL_PI_BIN=<path to pi 1.10.0> node --test packages/ctrl/tests/vision.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { declaredTools, startMockCtrl } from "./mock-ctrl.mjs";
import { runTurn } from "./run-turn.mjs";

// Valid 1x1 JPEG base64
const TINY_JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

/** Count Anthropic image blocks anywhere inside a provider request's messages. */
const countAnthropicImages = (messages) => {
	let n = 0;
	const walk = (node) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) {
			for (const item of node) walk(item);
			return;
		}
		if (node.type === "image") n++;
		if (node.content) walk(node.content);
	};
	walk(messages);
	return n;
};

test("visual_inspect sends native ImageContent, caps the active visual window, and can reopen evicted frames", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-vision-"));
	let step = 0;
	const mock = await startMockCtrl({
		tools: ({ name, body }) => {
			if (name === "listarVisual") {
				return { text: JSON.stringify({ capturas: [{ captureId: "cap_0123456789abcdef0123", frames: 3 }] }) };
			}
			if (name === "inspeccionarVisual") {
				const images = (body.frames ?? []).map((f) => ({
					visualId: `${body.captureId}:${f.frameId}:${f.crop ? f.crop.join(",") : "full"}`,
					frameId: f.frameId,
					crop: f.crop ?? null,
					cropPx: [0, 0, 100, 100],
					width: 100,
					height: 100,
					origWidth: 100,
					origHeight: 100,
					mimeType: "image/jpeg",
					data: TINY_JPEG,
				}));
				return { text: `Inspección de ${body.captureId}: ${images.map((i) => i.frameId).join(",")}`, images };
			}
			return { status: 404, body: { error: "not found" } };
		},
		reply: () => {
			step++;
			if (step === 1) return { tool: { name: "visual_list", input: {} } };
			if (step === 2) {
				return {
					tool: {
						name: "visual_inspect",
						input: { captureId: "cap_0123456789abcdef0123", frames: [{ frameId: "f001" }, { frameId: "f002" }] },
					},
				};
			}
			if (step === 3) {
				return {
					tool: {
						name: "visual_inspect",
						input: { captureId: "cap_0123456789abcdef0123", frames: [{ frameId: "f003" }] },
					},
				};
			}
			if (step === 4) {
				// Reopen evicted f001 with a crop
				return {
					tool: {
						name: "visual_inspect",
						input: { captureId: "cap_0123456789abcdef0123", frames: [{ frameId: "f001", crop: [0, 0, 0.5, 0.5] }] },
					},
				};
			}
			return { text: "Inspección completa." };
		},
	});

	try {
		const { code, out, err } = await runTurn(
			home,
			mock.url,
			{
				text: "Revisá el video",
				platform: "App",
				chat: "chat-vis-1",
				modo: "app",
				obra: { codigo: "", nombre: "Constructora Sur" },
			},
			{ CTRL_VISUAL_WINDOW: "2" },
		);
		assert.equal(code, 0, err);
		assert.equal(out.text, "Inspección completa.");

		// Tools declared to the model
		const tools = declaredTools(mock.calls[0].body);
		assert.ok(tools.includes("visual_inspect"), tools.join(","));
		assert.ok(tools.includes("visual_list"), tools.join(","));

		// Every /agent/tools call carried the turn's Bearer token
		assert.equal(mock.toolCalls.length, 4);
		assert.ok(mock.toolCalls.every((c) => c.auth === "Bearer ctrl1.test.token"));

		// Call 3 (after inspecting f001 + f002): 2 inline images sent to /llm
		assert.equal(countAnthropicImages(mock.calls[2].body.messages), 2);

		// Call 4 (after inspecting f003 -> 3 total, window=2): only 2 inline images sent, f001 archived losslessly!
		assert.equal(countAnthropicImages(mock.calls[3].body.messages), 2);
		const call4Json = JSON.stringify(mock.calls[3].body.messages);
		assert.match(call4Json, /visual archivado sin pérdida: cap_0123456789abcdef0123:f001:full/);

		// Call 5 (after reopening f001 crop -> 4 total, window=2): still <= 2 inline images, f001 crop present!
		assert.equal(countAnthropicImages(mock.calls[4].body.messages), 2);
		const call5Json = JSON.stringify(mock.calls[4].body.messages);
		assert.match(call5Json, /cap_0123456789abcdef0123:f001:0,0,0\.5,0\.5/);
	} finally {
		await mock.close();
	}
});

test("visual_inspect surfaces backend refusals cleanly without crashing the turn", async () => {
	const home = mkdtempSync(join(tmpdir(), "ctrl-vision-err-"));
	let step = 0;
	const mock = await startMockCtrl({
		tools: () => ({ status: 200, body: { text: "No encuentro la captura cap_00000000000000000000", isError: true } }),
		reply: ({ body }) => {
			step++;
			if (step === 1) {
				return {
					tool: {
						name: "visual_inspect",
						input: { captureId: "cap_00000000000000000000", frames: [{ frameId: "f001" }] },
					},
				};
			}
			const sawErr = JSON.stringify(body.messages).includes("No encuentro la captura");
			return { text: sawErr ? "Captura no encontrada." : "unexpected" };
		},
	});
	try {
		const { code, out, err } = await runTurn(home, mock.url, {
			text: "mirá cap_00000000000000000000",
			platform: "App",
			chat: "chat-vis-err",
			modo: "app",
			obra: { codigo: "", nombre: "Constructora Sur" },
		});
		assert.equal(code, 0, err);
		assert.equal(out.text, "Captura no encontrada.");
	} finally {
		await mock.close();
	}
});
