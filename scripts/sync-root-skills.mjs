import { cp, rm, mkdir, readdir } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const source = path.join(root, "plugins", "public-skills", "skills");
const target = path.join(root, "skills");

await mkdir(target, { recursive: true });
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });

const entries = await readdir(source, { withFileTypes: true });

for (const entry of entries) {
  if (!entry.isDirectory()) {
    continue;
  }

  await cp(path.join(source, entry.name), path.join(target, entry.name), {
    recursive: true,
    force: true
  });
}

console.log(`Synced ${entries.filter((entry) => entry.isDirectory()).length} skills to ${path.relative(root, target)}`);
