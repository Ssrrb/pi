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
