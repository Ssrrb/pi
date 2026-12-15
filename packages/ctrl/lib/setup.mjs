// Writes the obra's agent home (~/.ctrl/agent and ~/.ctrl/system) from the packaged templates.
// Runs at the start of every turn: cheap, and a new image's prompts and settings apply at once.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_DIR, fill, MEMORY_PATH, THREAD_PROMPT_PATH } from "./obra.mjs";

export const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

const AGENT_FILES = ["models.json"];
// Each mode loads only the skills whose tools it has: the app serves the company's tables and Biblioteca,
// an obra its Ctrl+ tools (ctrl-agent's /agent/tools)
// Each app skill says "Only where `ctrl` lists X": a company without that tool skips it
const APP_ONLY_SKILLS = ["tablas", "biblioteca", "panel", "digitalizar", "revisar", "pronosticar", "nube", "ctrlmas", "presupuesto", "flota"];
const APP_SKILLS = [...APP_ONLY_SKILLS, "historial"];
const NOT_OBRA_SKILLS = APP_ONLY_SKILLS;
// Left by an earlier version, when Ctrl+ was an MCP server: pi would still load it
const RETIRED_FILES = ["mcp.json"];

/**
 * Writes a file only when its content changed, so pi's cached prompt prefix stays byte-identical.
 * Through a rename: a turn or thread starting meanwhile reads the old file or the new, never half of one.
 */
const writeIfChanged = (path, content) => {
	if (existsSync(path) && readFileSync(path, "utf8") === content) return;
	mkdirSync(dirname(path), { recursive: true });
	const temp = `${path}.${process.pid}.tmp`;
	try {
		writeFileSync(temp, content);
		renameSync(temp, path);
	} finally {
		rmSync(temp, { force: true });
	}
};

/**
 * Fills the templates for this obra (or, with modo "app", this company in its desktop app) and gateway.
 * Never touches the memory beyond creating it.
 */
export const setupAgentHome = ({ codigo, nombre, agentUrl, modo }) => {
	if (!agentUrl) throw new Error("agentUrl is required");
	const values = { codigo, nombre, CTRL_AGENT_URL: agentUrl.replace(/\/+$/, ""), CTRL_PACKAGE: PACKAGE_DIR };
	// The app has its own prompt: one company rather than one obra, Markdown, no threads, data only through ctrl
	const system = modo === "app" ? "SYSTEM-app.md" : "SYSTEM.md";
	writeIfChanged(join(AGENT_DIR, "SYSTEM.md"), fill(readFileSync(join(PACKAGE_DIR, "agent", system), "utf8"), values));
	const settings = JSON.parse(fill(readFileSync(join(PACKAGE_DIR, "agent", "settings.json"), "utf8"), values));
	settings.packages = [
		{
			source: PACKAGE_DIR,
			skills: modo === "app" ? APP_SKILLS.map((name) => `skills/${name}`) : NOT_OBRA_SKILLS.map((name) => `!skills/${name}`),
		},
	];
	writeIfChanged(join(AGENT_DIR, "settings.json"), `${JSON.stringify(settings, null, "\t")}\n`);
	for (const file of AGENT_FILES) {
		writeIfChanged(join(AGENT_DIR, file), fill(readFileSync(join(PACKAGE_DIR, "agent", file), "utf8"), values));
	}
	for (const file of RETIRED_FILES) rmSync(join(AGENT_DIR, file), { force: true });
	writeIfChanged(THREAD_PROMPT_PATH, fill(readFileSync(join(PACKAGE_DIR, "system", "thread.md"), "utf8"), values));
	// "wx": never empties a memory another turn created a moment ago
	try {
		writeFileSync(MEMORY_PATH, "", { flag: "wx" });
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
	}
};
