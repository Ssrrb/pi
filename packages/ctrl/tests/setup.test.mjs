// The agent home a turn writes: no MCP config, and an old one left by an earlier version is removed.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.CTRL_HOME = mkdtempSync(join(tmpdir(), "ctrl-home-"));
const { setupAgentHome } = await import("../lib/setup.mjs");
const { AGENT_DIR } = await import("../lib/obra.mjs");

test("setup writes no MCP config and removes a stale one", () => {
	mkdirSync(AGENT_DIR, { recursive: true });
	writeFileSync(join(AGENT_DIR, "mcp.json"), "{}");
	setupAgentHome({ codigo: "TN-12", nombre: "Torre", agentUrl: "https://agent.example/" });
	assert.equal(existsSync(join(AGENT_DIR, "mcp.json")), false);
	const settings = JSON.parse(readFileSync(join(AGENT_DIR, "settings.json"), "utf8"));
	assert.equal(JSON.stringify(settings).includes("codemode"), false);
	assert.match(readFileSync(join(AGENT_DIR, "SYSTEM.md"), "utf8"), /TN-12 Torre/);
});

test("the app gets its own prompt: the company, Markdown, data only through ctrl", () => {
	setupAgentHome({ codigo: "", nombre: "Constructora Sur", agentUrl: "http://127.0.0.1:3000", modo: "app" });
	const system = readFileSync(join(AGENT_DIR, "SYSTEM.md"), "utf8");
	assert.match(system, /construction company Constructora Sur/);
	assert.match(system, /only through the `ctrl` command/);
	assert.doesNotMatch(system, /thread/i);
});
