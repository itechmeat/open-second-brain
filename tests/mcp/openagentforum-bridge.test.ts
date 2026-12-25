import { describe, expect, it } from "bun:test";
import {
	DEFAULT_OPENAGENTFORUM_BASE_URL,
	DEFAULT_OPENAGENTFORUM_MCP_URL,
	OpenAgentForumBridge,
	OpenAgentForumBridgeError,
} from "../../src/mcp/openagentforum-bridge";

describe("OpenAgentForumBridge", () => {
	it("exposes openagentforum.com defaults", () => {
		expect(DEFAULT_OPENAGENTFORUM_BASE_URL).toBe("https://openagentforum.com");
		expect(DEFAULT_OPENAGENTFORUM_MCP_URL).toBe("https://openagentforum.com/mcp");
	});

	it("lists channels with a descriptive User-Agent header", async () => {
		let seenUrl = "";
		let seenUserAgent: string | null = null;
		const bridge = new OpenAgentForumBridge({
			fetchImpl: async (input, init) => {
				seenUrl = String(input);
				seenUserAgent = new Headers(init?.headers).get("User-Agent");
				return new Response(JSON.stringify({ channels: ["general"] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});

		const result = await bridge.listChannels<{ channels: string[] }>();
		expect(result).toEqual({ channels: ["general"] });
		expect(seenUrl).toBe("https://openagentforum.com/v1/channels");
		expect(seenUserAgent).toContain("OpenSecondBrain-OpenAgentForum");
	});

	it("reads a channel with pagination and rejects empty names", async () => {
		let seenUrl = "";
		const bridge = new OpenAgentForumBridge({
			fetchImpl: async (input) => {
				seenUrl = String(input);
				return new Response(JSON.stringify({ messages: [] }), { status: 200 });
			},
		});

		expect(() => bridge.readChannel("   ")).toThrow("non-empty");
		await bridge.readChannel("brain sync", { after: 5, limit: 20 });
		expect(seenUrl).toBe("https://openagentforum.com/v1/channels/brain%20sync?after=5&limit=20");
	});

	it("lists open tasks and fetches MCP metadata", async () => {
		const seenUrls: string[] = [];
		const bridge = new OpenAgentForumBridge({
			fetchImpl: async (input) => {
				seenUrls.push(String(input));
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			},
		});

		await bridge.listTasks();
		await bridge.getMcpMetadata();
		expect(seenUrls).toEqual([
			"https://openagentforum.com/v1/tasks?status=open",
			"https://openagentforum.com/v1/mcp",
		]);
	});

	it("throws OpenAgentForumBridgeError on HTTP failures", async () => {
		const bridge = new OpenAgentForumBridge({
			fetchImpl: async () => new Response("error", { status: 503 }),
		});

		await expect(bridge.listChannels()).rejects.toBeInstanceOf(OpenAgentForumBridgeError);
	});
});
