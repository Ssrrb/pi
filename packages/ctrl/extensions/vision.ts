// Active visual inspection and bounded visual-window memory for pi (VISTA principles, Phase 0 / MM-0).
// - visual_inspect: fetches lossless frames or zoomed crops from the host's Visual Store over
//   /agent/tools/inspeccionarVisual and returns native ImageContent blocks directly to the model.
// - visual_list: lists available visual captures or one capture's manifest (frames, timestamps, GPS).
// - context hook: keeps at most MAX_ACTIVE_IMAGES (default 6, env CTRL_VISUAL_WINDOW) inline images
//   in the active prompt and collapses older images into compact lossless <visual ...> placeholders,
//   so long visual sessions never overflow the 32 MB /llm cap while every original frame stays
//   re-inspectable on demand.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const TIMEOUT_MS = 120_000;
const DEFAULT_WINDOW = 6;
const VISUAL_TAG_RE = /<visual\s+id="([^"]+)"/;

type VisualImage = {
	visualId: string;
	frameId: string;
	crop?: number[] | null;
	cropPx?: number[];
	width?: number;
	height?: number;
	origWidth?: number;
	origHeight?: number;
	mimeType: string;
	data: string;
};

const activeWindowLimit = () => {
	const raw = Number.parseInt(process.env.CTRL_VISUAL_WINDOW ?? "", 10);
	return Number.isFinite(raw) && raw >= 1 && raw <= 20 ? raw : DEFAULT_WINDOW;
};

const callAgentTool = async (name: string, body: unknown, signal?: AbortSignal) => {
	const base = process.env.CTRL_AGENT_URL?.replace(/\/+$/, "");
	const token = process.env.CTRL_TOKEN;
	if (!base || !token) throw new Error("Visual Store is not available outside an active ctrl turn.");
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
	let res: Response;
	try {
		res = await fetch(`${base}/agent/tools/${name}`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify(body),
			signal: merged,
		});
	} catch (error) {
		throw new Error(`Visual Store could not be reached (${error instanceof Error ? error.name : "error"}).`);
	}
	const raw = await res.text();
	let parsed: { text?: string; error?: string; isError?: boolean; images?: VisualImage[] };
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(`Visual Store ${name} failed (${res.status}).`);
	}
	if (res.status === 401) throw new Error("The turn token expired or is invalid.");
	if (!res.ok || parsed.isError) {
		throw new Error(parsed.text ?? parsed.error ?? `Visual Store ${name} failed (${res.status}).`);
	}
	return parsed;
};

/**
 * Pure helper exported for unit tests: replaces images older than the newest `limit` inline images
 * with lossless archive placeholders naming their visualId so the model can reopen them anytime.
 */
export const pruneVisualWindow = <M extends { content?: unknown }>(messages: M[], limit: number): M[] | null => {
	let seen = 0;
	const toDrop = new Set<string>();
	for (let i = messages.length - 1; i >= 0; i--) {
		const content = messages[i]?.content;
		if (!Array.isArray(content)) continue;
		for (let j = content.length - 1; j >= 0; j--) {
			const block = content[j] as { type?: string } | null;
			if (block?.type === "image") {
				seen++;
				if (seen > limit) toDrop.add(`${i}:${j}`);
			}
		}
	}
	if (toDrop.size === 0) return null;
	return messages.map((msg, i) => {
		const content = msg?.content;
		if (!Array.isArray(content)) return msg;
		let changed = false;
		const next = content.map((block, j) => {
			if (!toDrop.has(`${i}:${j}`)) return block;
			changed = true;
			const prev = content[j - 1] as { type?: string; text?: string } | undefined;
			const match = prev?.type === "text" && typeof prev.text === "string" ? prev.text.match(VISUAL_TAG_RE) : null;
			if (match) {
				return {
					type: "text" as const,
					text: `[visual archivado sin pérdida: ${match[1]}; usá visual_inspect para reabrirlo a resolución completa]`,
				};
			}
			return {
				type: "text" as const,
				text: `[imagen anterior archivada sin pérdida (ref ${i}:${j}); volvé a abrir el archivo con read o visual_inspect si la necesitás]`,
			};
		});
		return changed ? { ...msg, content: next } : msg;
	});
};

export default function vision(pi: ExtensionAPI) {
	// Visual window pruning runs on every turn (also bounds images loaded via `read`)
	pi.on("context", (event) => {
		const pruned = pruneVisualWindow(event.messages, activeWindowLimit());
		return pruned ? { messages: pruned } : undefined;
	});

	pi.registerTool({
		name: "visual_list",
		label: "List visual captures",
		description:
			"List visual captures in the company's lossless Visual Store, or inspect the full manifest (frame ids, timestamps, dimensions, GPS) of one captureId.",
		parameters: Type.Object({
			captureId: Type.Optional(Type.String({ description: "Optional captureId (cap_...) to list all its frames" })),
		}),
		async execute(_id, { captureId }, signal) {
			const result = await callAgentTool("listarVisual", captureId ? { captureId } : {}, signal);
			return { content: [{ type: "text" as const, text: result.text ?? "{}" }], details: undefined };
		},
	});

	pi.registerTool({
		name: "visual_inspect",
		label: "Inspect visual frames",
		description:
			"Inspect lossless original frames or zoomed crops from the Visual Store. Pass captureId and 1-4 frames (frameId 'f001'..'fNNN' or 'contact_sheet', optional normalized crop [x1,y1,x2,y2] in 0..1).",
		parameters: Type.Object({
			captureId: Type.String({ description: "Capture id (cap_...) from the visual manifest or contact sheet" }),
			frames: Type.Array(
				Type.Object({
					frameId: Type.String({ description: "Frame id (e.g. f001) or contact_sheet" }),
					crop: Type.Optional(
						Type.Array(Type.Number(), {
							minItems: 4,
							maxItems: 4,
							description: "Optional normalized [x1, y1, x2, y2] crop box in 0..1 for lossless zoom",
						}),
					),
					maxPx: Type.Optional(Type.Number({ description: "Optional max side in pixels (256..2048)" })),
				}),
				{ minItems: 1, maxItems: 4 },
			),
			maxPx: Type.Optional(Type.Number({ description: "Default max side in pixels (256..2048, default 1568)" })),
		}),
		async execute(_id, params, signal) {
			const result = await callAgentTool("inspeccionarVisual", params, signal);
			const images = Array.isArray(result.images) ? result.images : [];
			const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
				{ type: "text", text: result.text ?? `Inspección visual de ${params.captureId}` },
			];
			for (const img of images) {
				const attrs = [
					`id="${img.visualId}"`,
					`frame="${img.frameId}"`,
					img.origWidth && img.origHeight ? `orig="${img.origWidth}x${img.origHeight}"` : "",
					Array.isArray(img.cropPx) ? `cropPx="${img.cropPx.join(",")}"` : "",
				]
					.filter(Boolean)
					.join(" ");
				content.push({ type: "text", text: `<visual ${attrs}/>` });
				content.push({ type: "image", data: img.data, mimeType: img.mimeType });
			}
			return { content, details: { visualIds: images.map((i) => i.visualId) } };
		},
	});
}
