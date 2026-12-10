/**
 * Tests for the file checkpoint stack used by the /undo command.
 *
 * Covers the acceptance cases from the F2 requirement:
 * byte-identical restore, step-by-step rollback, empty-stack message,
 * deletion of files created by the write tool, binary safety and a
 * missing checkpoint directory.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	captureBeforeWrite,
	listCheckpoints,
	sessionCheckpointRoot,
	undoLastCheckpoint,
} from "../../src/core/checkpoints.ts";

describe("checkpoints", () => {
	let cwd: string;
	const sessionId = "test-session";

	beforeEach(() => {
		cwd = mkdtempSync(join(tmpdir(), "pi-checkpoints-"));
	});

	afterEach(() => {
		rmSync(cwd, { recursive: true, force: true });
	});

	it("restores the previous bytes exactly after an edit", () => {
		const file = join(cwd, "demo.txt");
		writeFileSync(file, "ALPHA\nsecond line\n", "utf-8");
		const before = readFileSync(file);

		captureBeforeWrite({ cwd, sessionId, tool: "edit", absolutePath: file });
		writeFileSync(file, "BETA\nsecond line\n", "utf-8");

		const result = undoLastCheckpoint({ cwd, sessionId });

		expect(result.ok).toBe(true);
		expect(result.message).toContain("已回滚");
		expect(readFileSync(file).equals(before)).toBe(true);
	});

	it("rolls back three edits one by one and reports an empty stack", () => {
		const file = join(cwd, "demo.txt");
		writeFileSync(file, "v1\n", "utf-8");

		for (const value of ["v2\n", "v3\n", "v4\n"]) {
			captureBeforeWrite({ cwd, sessionId, tool: "edit", absolutePath: file });
			writeFileSync(file, value, "utf-8");
		}

		expect(listCheckpoints(cwd, sessionId)).toHaveLength(3);
		expect(readFileSync(file, "utf-8")).toBe("v4\n");

		expect(undoLastCheckpoint({ cwd, sessionId }).ok).toBe(true);
		expect(readFileSync(file, "utf-8")).toBe("v3\n");
		expect(undoLastCheckpoint({ cwd, sessionId }).ok).toBe(true);
		expect(readFileSync(file, "utf-8")).toBe("v2\n");
		expect(undoLastCheckpoint({ cwd, sessionId }).ok).toBe(true);
		expect(readFileSync(file, "utf-8")).toBe("v1\n");

		const empty = undoLastCheckpoint({ cwd, sessionId });
		expect(empty.ok).toBe(false);
		expect(empty.message).toContain("没有可撤销");
	});

	it("deletes a file that the write tool created", () => {
		const file = join(cwd, "new-file.txt");
		captureBeforeWrite({ cwd, sessionId, tool: "write", absolutePath: file });
		writeFileSync(file, "created\n", "utf-8");

		const result = undoLastCheckpoint({ cwd, sessionId });

		expect(result.ok).toBe(true);
		expect(existsSync(file)).toBe(false);
	});

	it("keeps binary content intact", () => {
		const file = join(cwd, "blob.bin");
		const original = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x0a]);
		writeFileSync(file, original);
		captureBeforeWrite({ cwd, sessionId, tool: "edit", absolutePath: file });
		writeFileSync(file, Buffer.from([9, 9, 9]));

		undoLastCheckpoint({ cwd, sessionId });

		expect(readFileSync(file).equals(original)).toBe(true);
	});

	it("stores checkpoints per session and survives a deleted directory", () => {
		const file = join(cwd, "demo.txt");
		writeFileSync(file, "one\n", "utf-8");
		captureBeforeWrite({ cwd, sessionId, tool: "edit", absolutePath: file });

		expect(listCheckpoints(cwd, "other-session")).toHaveLength(0);
		expect(existsSync(join(sessionCheckpointRoot(cwd, sessionId), "0001", "meta.json"))).toBe(true);

		rmSync(join(cwd, ".pi"), { recursive: true, force: true });
		const result = undoLastCheckpoint({ cwd, sessionId });
		expect(result.ok).toBe(false);
		expect(result.message).toContain("没有可撤销");
	});
});
