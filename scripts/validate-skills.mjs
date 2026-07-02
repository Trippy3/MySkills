import { access, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const marketplacePath = path.join(root, ".claude-plugin", "marketplace.json");
const pluginPath = path.join(root, "plugins", "public-skills", ".claude-plugin", "plugin.json");
const canonicalSkills = path.join(root, "plugins", "public-skills", "skills");
const mirroredSkills = path.join(root, "skills");
const errors = [];

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    errors.push(`${path.relative(root, filePath)} is not valid JSON: ${error.message}`);
    return null;
  }
}

function requireField(object, field, label) {
  if (!object || object[field] === undefined || object[field] === "") {
    errors.push(`${label} is missing required field "${field}"`);
  }
}

async function listSkillNames(directory) {
  if (!(await exists(directory))) {
    errors.push(`${path.relative(root, directory)} does not exist`);
    return [];
  }

  const entries = await readdir(directory, { withFileTypes: true });
  const names = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const skillMd = path.join(directory, entry.name, "SKILL.md");
    if (!(await exists(skillMd))) {
      errors.push(`${path.relative(root, skillMd)} is missing`);
      continue;
    }

    const content = await readFile(skillMd, "utf8");
    if (!content.trim()) {
      errors.push(`${path.relative(root, skillMd)} is empty`);
    }

    names.push(entry.name);
  }

  return names.sort();
}

const marketplace = await readJson(marketplacePath);
requireField(marketplace, "name", "marketplace.json");
requireField(marketplace, "owner", "marketplace.json");
requireField(marketplace, "plugins", "marketplace.json");

if (marketplace?.plugins && !Array.isArray(marketplace.plugins)) {
  errors.push("marketplace.json field \"plugins\" must be an array");
}

for (const plugin of marketplace?.plugins ?? []) {
  requireField(plugin, "name", "marketplace plugin entry");
  requireField(plugin, "source", "marketplace plugin entry");
}

const plugin = await readJson(pluginPath);
requireField(plugin, "name", "plugin.json");
requireField(plugin, "version", "plugin.json");
requireField(plugin, "skills", "plugin.json");

const canonical = await listSkillNames(canonicalSkills);
const mirrored = await listSkillNames(mirroredSkills);

if (canonical.length === 0) {
  errors.push("No canonical skills found");
}

for (const skill of canonical) {
  if (!mirrored.includes(skill)) {
    errors.push(`skills/${skill} is missing from the root compatibility mirror`);
  }
}

for (const skill of mirrored) {
  if (!canonical.includes(skill)) {
    errors.push(`skills/${skill} does not exist in the canonical plugin skills directory`);
  }
}

for (const directory of [
  path.join(root, "plugins", "public-skills", "agents"),
  path.join(root, "plugins", "public-skills", "hooks"),
  path.join(root, "plugins", "public-skills", "bin")
]) {
  if (!(await exists(directory))) {
    errors.push(`${path.relative(root, directory)} does not exist`);
    continue;
  }

  const info = await stat(directory);
  if (!info.isDirectory()) {
    errors.push(`${path.relative(root, directory)} is not a directory`);
  }
}

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join("\n"));
  process.exit(1);
}

console.log(`Validated ${canonical.length} canonical skills and ${mirrored.length} mirrored skills`);
