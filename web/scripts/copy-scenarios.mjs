// Copies the bundled scenario files (data/scenarios/<name>.json.gz) into public/scenarios so Vite ships them.
// They are written as <name>.gzip.json: Amplify's single-page-app rewrite serves .json as a file but answers
// .gz with index.html. The bytes stay gzip; web/src/statewide.ts detects that and decompresses.
// public/scenarios is generated, not committed. Skips quietly when the folder is missing.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = fileURLToPath(new URL("../../data/scenarios/", import.meta.url));
const to = fileURLToPath(new URL("../public/scenarios/", import.meta.url));
if (existsSync(from)) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const files = readdirSync(from).filter((f) => f.endsWith(".json.gz"));
  for (const f of files) copyFileSync(from + f, to + f.replace(/\.json\.gz$/, ".gzip.json"));
  console.log(`scenarios: copied ${files.length} files to public/scenarios`);
} else console.log("scenarios: data/scenarios not found, skipping");
