import { existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureBeforeWrite, listCheckpoints, undoLastCheckpoint } from "file:///D:/pi-hunnu-2026/packages/coding-agent/dist/core/checkpoints.js";

const cwd = process.argv[2];
const sid = "boundary-" + Date.now();
let failed = 0;
const check = (name, ok, extra = "") => { console.log((ok ? "PASS " : "FAIL ") + name + (extra ? " | " + extra : "")); if (!ok) failed++; };

// 1) 连续三次修改 -> 三次 /undo -> 第四次提示空栈
const f = join(cwd, "boundary.txt");
writeFileSync(f, "v1\n", "utf-8");
for (const v of ["v2\n", "v3\n", "v4\n"]) { captureBeforeWrite({ cwd, sessionId: sid, tool: "edit", absolutePath: f }); writeFileSync(f, v, "utf-8"); }
const u1 = undoLastCheckpoint({ cwd, sessionId: sid }); const u2 = undoLastCheckpoint({ cwd, sessionId: sid }); const u3 = undoLastCheckpoint({ cwd, sessionId: sid });
const u4 = undoLastCheckpoint({ cwd, sessionId: sid });
check("三次连续回滚到 v1", u1.ok && u2.ok && u3.ok && readFileSync(f, "utf-8") === "v1\n", JSON.stringify(readFileSync(f, "utf-8")));
check("第四次提示没有可撤销", !u4.ok && u4.message.includes("没有可撤销"), u4.message);

// 2) 回滚 write 新建的文件 -> 删除
const c = join(cwd, "created.txt");
captureBeforeWrite({ cwd, sessionId: sid, tool: "write", absolutePath: c });
writeFileSync(c, "new\n", "utf-8");
const uc = undoLastCheckpoint({ cwd, sessionId: sid });
check("回滚新建文件后文件被删除", uc.ok && !existsSync(c));

// 3) 二进制安全
const b = join(cwd, "blob.bin");
const orig = Buffer.from([0, 1, 2, 255, 254, 10]);
writeFileSync(b, orig);
captureBeforeWrite({ cwd, sessionId: sid, tool: "edit", absolutePath: b });
writeFileSync(b, Buffer.from([9, 9, 9]));
undoLastCheckpoint({ cwd, sessionId: sid });
check("二进制回滚后逐字节一致", readFileSync(b).equals(orig));

// 4) 删除检查点目录后不崩溃
rmSync(join(cwd, ".pi"), { recursive: true, force: true });
const ux = undoLastCheckpoint({ cwd, sessionId: sid });
check("检查点目录删除后只提示不崩溃", !ux.ok && ux.message.includes("没有可撤销"), ux.message);

// 5) 会话隔离
const s2 = join(cwd, "s2.txt");
writeFileSync(s2, "x\n", "utf-8");
captureBeforeWrite({ cwd, sessionId: "session-A", tool: "edit", absolutePath: s2 });
check("不同会话看不到彼此的检查点", listCheckpoints(cwd, "session-B").length === 0 && listCheckpoints(cwd, "session-A").length === 1);

process.exit(failed === 0 ? 0 : 1);
