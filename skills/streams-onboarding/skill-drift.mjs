import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function installedSkillDrift(catalog, installed) {
  const findings = [];
  for (const skill of catalog.skills) {
    const directory = join(installed, skill.name);
    if (!existsSync(directory)) continue;
    const changed = [];
    let versionMatches = false;
    for (const [file, expected] of Object.entries(skill.files)) {
      const path = join(directory, file);
      const bytes = existsSync(path) ? readFileSync(path) : undefined;
      if (!bytes || createHash("sha256").update(bytes).digest("hex") !== expected) changed.push(file);
      if (file === "SKILL.md" && bytes) {
        const text = bytes.toString("utf8");
        const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
        const version = header?.match(/^version: (\d+\.\d+\.\d+)\r?$/m)?.[1];
        versionMatches = version !== undefined && version === skill.version;
      }
    }
    if (!versionMatches || changed.length) findings.push({ skill: skill.name, versionMatches, changed });
  }
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const [catalogFile, ...roots] = process.argv.slice(2);
    if (!catalogFile || !roots.length) throw Error();
    const catalog = JSON.parse(readFileSync(catalogFile, "utf8"));
    const findings = roots.flatMap(root => installedSkillDrift(catalog, root).map(finding => ({ root, ...finding })));
    console.log(JSON.stringify(findings));
    process.exitCode = findings.length ? 1 : 0;
  } catch {
    console.error("Skill drift check incomplete. Check the catalog and installed skill directories.");
    process.exitCode = 2;
  }
}
