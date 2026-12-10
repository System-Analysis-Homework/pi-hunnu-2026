import { listCheckpoints, undoLastCheckpoint } from "file:///D:/pi-hunnu-2026/packages/coding-agent/dist/core/checkpoints.js";
const [cwd, sessionId] = process.argv.slice(2);
console.log("剩余检查点:", listCheckpoints(cwd, sessionId).length);
const r = undoLastCheckpoint({ cwd, sessionId });
console.log(r.message);
process.exit(r.ok ? 0 : 1);
