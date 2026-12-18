// Active visual inspection and bounded visual-window memory for pi (VISTA principles, Phase 0 / MM-0).
// - visual_inspect: fetches lossless frames or zoomed crops from the host's Visual Store over
//   /agent/tools/inspeccionarVisual and returns native ImageContent blocks directly to the model.
// - visual_list: lists available visual captures or one capture's manifest (frames, timestamps, GPS).
// - space_reconstruct / space_measure: optional 3D estimates over a capture (/agent/tools/reconstruirEspacio,
//   medirEspacio); measurements come back with the annotated photo. CTRL_SPACE_TOOLS=0 hides them (ablations).
// - context hook: keeps at most MAX_ACTIVE_IMAGES (default 6, env CTRL_VISUAL_WINDOW) inline images
//   in the active prompt and collapses older images into compact lossless <visual ...> placeholders,
//   so long visual sessions never overflow the 32 MB /llm cap while every original frame stays
//   re-inspectable on demand.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const TIMEOUT_MS = 120_000;
const RECONSTRUCT_TIMEOUT_MS = 20 * 60_000;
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

const callAgentTool = async (name: string, body: unknown, signal?: AbortSignal, timeoutMs = TIMEOUT_MS) => {
	const base = process.env.CTRL_AGENT_URL?.replace(/\/+$/, "");
	const token = process.env.CTRL_TOKEN;
	if (!base || !token) throw new Error("The visual tools are not available outside an active ctrl turn.");
	const timeout = AbortSignal.timeout(timeoutMs);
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
		throw new Error(`The visual tools could not be reached (${error instanceof Error ? error.name : "error"}).`);
	}
	const raw = await res.text();
	let parsed: { text?: string; error?: string; isError?: boolean; images?: VisualImage[] };
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error(`${name} failed (${res.status}).`);
	}
	if (res.status === 401) throw new Error("The turn token expired or is invalid.");
	if (!res.ok || parsed.isError) {
		throw new Error(parsed.text ?? parsed.error ?? `${name} failed (${res.status}).`);
	}
	return parsed;
};

/** The tool's text followed by each image behind its <visual id/> tag, which the window hook archives by. */
const imageContent = (result: { text?: string; images?: VisualImage[] }, fallback: string) => {
	const images = Array.isArray(result.images) ? result.images : [];
	const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [
		{ type: "text", text: result.text ?? fallback },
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
					// A measurement photo is drawn on demand: only measuring again brings it back
					text: match[1].startsWith("medicion:")
						? `[foto de medición archivada: ${match[1]}; el resultado sigue en el texto anterior, repetí space_measure si necesitás verla]`
						: `[visual archivado sin pérdida: ${match[1]}; usá visual_inspect para reabrirlo a resolución completa]`,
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
			return imageContent(result, `Inspección visual de ${params.captureId}`);
		},
	});

	if (process.env.CTRL_SPACE_TOOLS === "0") return;

	pi.registerTool({
		name: "space_reconstruct",
		label: "Reconstruct space in 3D",
		description:
			"Reconstruct a visual capture (2+ photos or a video) in 3D and return an escenaId for space_measure. Takes minutes: use it only when a distance or area really has to be estimated.",
		parameters: Type.Object({
			captureId: Type.String({ description: "Capture id (cap_...) to reconstruct" }),
			motor: Type.Optional(Type.String({ enum: ["mapanything", "da3"], description: "Default mapanything (metric scale)" })),
		}),
		async execute(_id, params, signal) {
			const result = await callAgentTool("reconstruirEspacio", params, signal, RECONSTRUCT_TIMEOUT_MS);
			return { content: [{ type: "text" as const, text: result.text ?? "{}" }], details: undefined };
		},
	});

	const point = Type.Object({
		frameId: Type.String({ description: "Frame id, e.g. f001" }),
		x: Type.Number({ minimum: 0, maximum: 1, description: "Normalized 0..1 from the left of the original frame" }),
		y: Type.Number({ minimum: 0, maximum: 1, description: "Normalized 0..1 from the top of the original frame" }),
	});
	const region = Type.Object({
		frameId: Type.String({ description: "Frame id, e.g. f001" }),
		bbox: Type.Array(Type.Number({ minimum: 0, maximum: 1 }), {
			minItems: 4,
			maxItems: 4,
			description: "Normalized [x1, y1, x2, y2] box in 0..1 (x1 < x2, y1 < y2)",
		}),
	});

	pi.registerTool({
		name: "space_measure",
		label: "Measure in the 3D space",
		description:
			"Measure on the reconstructed MapAnything 3D point cloud (prefer area_ambiente, tamano_region, distancia_regiones over single points). Returns the value with its uncertainty band and annotated photo. NEVER invent referencia_contrato: use it only when an exact dimension comes from the Ctrl+ budget/contract/drawing or the user.",
		parameters: Type.Object({
			escenaId: Type.String({ description: "Id returned by space_reconstruct" }),
			tipo: Type.String({ enum: ["distancia", "area_poligono", "tamano_region", "distancia_regiones", "area_ambiente"] }),
			puntos: Type.Optional(Type.Array(point, { minItems: 2, maxItems: 2, description: "distancia only: both ends" })),
			frameId: Type.Optional(Type.String({ description: "area_poligono only: frame holding the polygon" })),
			vertices: Type.Optional(
				Type.Array(Type.Array(Type.Number(), { minItems: 2, maxItems: 2 }), {
					minItems: 3,
					maxItems: 12,
					description: "area_poligono only: normalized [x, y] vertices in order",
				}),
			),
			region: Type.Optional(region),
			regiones: Type.Optional(Type.Array(region, { minItems: 1, maxItems: 6 })),
			regionA: Type.Optional(region),
			regionB: Type.Optional(region),
			referencia_contrato: Type.Optional(
				Type.Object(
					{
						puntoA: point,
						puntoB: point,
						metrosReales: Type.Number({ exclusiveMinimum: 0 }),
						fuente: Type.Optional(Type.String({ description: "Literal source (e.g. 'presupuesto 03.01', 'plano A-1', 'usuario')" })),
					},
					{ description: "ONLY an exact dimension from the Ctrl+ budget/contract/drawing or the user; never guess" },
				),
			),
		}),
		async execute(_id, params, signal) {
			const result = await callAgentTool("medirEspacio", params, signal);
			return imageContent(result, `Medición en ${params.escenaId}`);
		},
	});
}
