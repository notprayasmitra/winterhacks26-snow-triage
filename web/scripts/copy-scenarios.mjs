// Copies the bundled scenario files (data/scenarios/*.json.gz) into public/ so Vite serves and ships them.
// public/scenarios is generated, not committed. Skips quietly when the folder is missing.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../../data/scenarios", import.meta.url));
const to = fileURLToPath(new URL("../public/scenarios", import.meta.url));
if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
  console.log("scenarios: copied to public/scenarios");
} else console.log("scenarios: data/scenarios not found, skipping");
