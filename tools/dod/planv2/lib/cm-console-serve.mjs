// Boots the REAL Control Machine console (CM8 HTTP boundary) on 127.0.0.1:0 for the OWNER-ICONS check.
// The Agent Center has no hosted URL in the registry, so its installability is proved on the real console server
// (a localhost origin IS a secure context, so PWA install works there). Prints one JSON line with the port.
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const cm = await import(pathToFileURL("D:/CONTROL_MACHINE/apps/daemon/src/index.ts").href);
const { ControlMachineApi, LocalDaemon, createControlMachineServer } = cm;

const dir = mkdtempSync(join(tmpdir(), "cm-icons-serve-"));
const root = join(dir, "scope");
mkdirSync(root, { recursive: true });
const daemon = new LocalDaemon({ dbPath: join(dir, "state.sqlite"), allowedRoots: [root], allowedCommands: ["node"] });
daemon.start();
const api = new ControlMachineApi(daemon);
const { server } = createControlMachineServer(api);
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
const address = server.address();
console.log(JSON.stringify({ port: typeof address === "object" && address ? address.port : 0, db: dir }));
