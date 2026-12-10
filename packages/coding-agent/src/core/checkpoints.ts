import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname, isAbsolute, join, relative, resolve } from "path";

/** Root directory (relative to the working directory) that holds all checkpoints. */
export const CHECKPOINT_DIR = join(".pi", "checkpoints");

export type CheckpointKind = "modified" | "created";

export interface CheckpointMeta {
	/** Monotonic sequence number inside the session directory. */
	seq: number;
	sessionId: string;
	tool: "edit" | "write";
	/** Path relative to the working directory when possible, otherwise absolute. */
	path: string;
	absolutePath: string;
	kind: CheckpointKind;
	createdAt: string;
}

export interface CheckpointRecord extends CheckpointMeta {
	dir: string;
}

export interface UndoResult {
	ok: boolean;
	message: string;
	record?: CheckpointRecord;
}

function sanitizeSessionKey(sessionId: string): string {
	const cleaned = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
	return cleaned.length > 0 ? cleaned : "default";
}

export function checkpointRoot(cwd: string): string {
	return join(cwd, CHECKPOINT_DIR);
}

export function sessionCheckpointRoot(cwd: string, sessionId: string): string {
	return join(checkpointRoot(cwd), sanitizeSessionKey(sessionId));
}

function readMeta(dir: string): CheckpointMeta | undefined {
	try {
		const raw = readFileSync(join(dir, "meta.json"), "utf-8");
		return JSON.parse(raw) as CheckpointMeta;
	} catch {
		return undefined;
	}
}

/** All checkpoints of a session, oldest first. Safe when the directory is missing. */
export function listCheckpoints(cwd: string, sessionId: string): CheckpointRecord[] {
	const root = sessionCheckpointRoot(cwd, sessionId);
	if (!existsSync(root)) return [];
	const records: CheckpointRecord[] = [];
	for (const name of readdirSync(root)) {
		if (!/^\d+$/.test(name)) continue;
		const dir = join(root, name);
		const meta = readMeta(dir);
		if (meta) records.push({ ...meta, dir });
	}
	records.sort((a, b) => a.seq - b.seq);
	return records;
}

/**
 * Snapshot a file right before a tool overwrites it.
 *
 * The previous bytes are copied verbatim (binary safe); a file that does not exist yet is
 * recorded as "created" so undo can delete it again. Never throws: a broken checkpoint
 * directory must not break editing.
 */
export function captureBeforeWrite(params: {
	cwd: string;
	sessionId: string;
	tool: "edit" | "write";
	absolutePath: string;
}): CheckpointRecord | undefined {
	try {
		const { cwd, sessionId, tool, absolutePath } = params;
		const root = sessionCheckpointRoot(cwd, sessionId);
		const existing = listCheckpoints(cwd, sessionId);
		const seq = existing.length === 0 ? 1 : existing[existing.length - 1]!.seq + 1;
		const dir = join(root, String(seq).padStart(4, "0"));
		const existed = existsSync(absolutePath);
		mkdirSync(dir, { recursive: true });
		if (existed) {
			copyFileSync(absolutePath, join(dir, "backup"));
		}
		const rel = relative(cwd, absolutePath);
		const meta: CheckpointMeta = {
			seq,
			sessionId,
			tool,
			path: rel.startsWith("..") || isAbsolute(rel) ? resolve(absolutePath) : rel,
			absolutePath: resolve(absolutePath),
			kind: existed ? "modified" : "created",
			createdAt: new Date().toISOString(),
		};
		writeFileSync(join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf-8");
		return { ...meta, dir };
	} catch {
		return undefined;
	}
}

/**
 * Roll back the most recent checkpoint of a session and pop it from the stack.
 * Restores previous bytes for an edit, deletes the file for a "created" checkpoint.
 */
export function undoLastCheckpoint(params: { cwd: string; sessionId: string }): UndoResult {
	const records = listCheckpoints(params.cwd, params.sessionId);
	if (records.length === 0) {
		return { ok: false, message: "没有可撤销的操作（本会话没有文件检查点）" };
	}
	const record = records[records.length - 1]!;
	const target = record.absolutePath;
	try {
		if (record.kind === "modified") {
			const backup = join(record.dir, "backup");
			if (!existsSync(backup)) {
				return { ok: false, message: `检查点 ${record.seq} 缺少备份文件，无法回滚 ${record.path}` };
			}
			mkdirSync(dirname(target), { recursive: true });
			copyFileSync(backup, target);
		} else if (existsSync(target)) {
			const st = statSync(target);
			if (st.isDirectory()) {
				return { ok: false, message: `${record.path} 是目录，跳过删除` };
			}
			rmSync(target, { force: true });
		}
		rmSync(record.dir, { recursive: true, force: true });
		const action = record.kind === "modified" ? "已回滚" : "已删除新建文件";
		return {
			ok: true,
			message: `${action} ${record.path}（检查点 ${record.seq}，由 ${record.tool} 工具产生）`,
			record,
		};
	} catch (error) {
		return { ok: false, message: `回滚 ${record.path} 失败：${error instanceof Error ? error.message : String(error)}` };
	}
}
