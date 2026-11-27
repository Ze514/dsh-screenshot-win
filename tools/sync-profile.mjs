/**
 * Mirror this repository into the profile's installed copy of dsh-screenshot-win.
 *
 * `install_bundle target="file:..."` deliberately copies (or hard-links) the package into
 * `<home>/profiles/<profile>/node_modules/dsh-screenshot-win`, so later edits in this
 * checkout are invisible there until they are copied again. This script is that copy step:
 * it writes the packaged files over the installed copy, refreshing their mtimes so the
 * client-module graph recomputes its revision.
 *
 * Two halves, two rules:
 *   * browser half (`client/client.js`) — refreshing the page loads the new bytes;
 *   * host half (`lib/index.js`, `scripts/*.ps1`) — the host imported it once at boot,
 *     so a copy only takes effect after restarting DSH.
 *
 * Do NOT replace the installed copy with a directory junction back to this checkout: the
 * DSH runtime resolver only covers the profile and the installation anchors, and a linked
 * root falls back to plain Node resolution, which cannot find `@deepseek-ai/*`.
 *
 * Usage: node tools/sync-profile.mjs [profileDirName]
 */
import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? os.homedir(), ".dsh");
const profileName = process.argv[2] ?? process.env.DSH_PROFILE ?? "web";
const profileDir = path.join(home, "profiles", profileName);
const target = path.join(profileDir, "node_modules", "dsh-screenshot-win");

/** The files `package.json.files` ships, plus the manifest itself. */
function packagedEntries() {
  const manifest = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
  return [...new Set([...(manifest.files ?? []), "package.json"])];
}

if (!existsSync(target)) {
  console.error(`installed copy not found: ${target}\ninstall the bundle first (plugin_manager action=install_bundle target="file:<checkout>").`);
  process.exit(2);
}
if (lstatSync(target).isSymbolicLink()) {
  console.log(`already linked: ${target} -> ${readlinkSync(target)}\nnothing to copy; edits apply directly.`);
  process.exit(0);
}
const targetManifest = path.join(target, "package.json");
if (!existsSync(targetManifest) || JSON.parse(readFileSync(targetManifest, "utf8")).name !== "dsh-screenshot-win") {
  console.error(`refusing to overwrite an unrelated directory: ${target}`);
  process.exit(2);
}

/** Bump every copied file's mtime to now: the client graph recomputes its revision from it. */
function touchTree(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      touchTree(full);
    } else if (entry.isFile()) {
      utimesSync(full, new Date(), new Date());
    }
  }
}

let copied = 0;
for (const entry of packagedEntries()) {
  const from = path.join(repo, entry);
  if (!existsSync(from)) continue;
  const to = path.join(target, entry);
  /* Drop the old copy first so deleted source files disappear here too, and so a hard
     link pnpm made at install time cannot write back into this checkout. */
  if (existsSync(to)) rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, filter: (source) => !/(^|[\\/])\.git([\\/]|$)/.test(source) });
  if (statSync(to).isDirectory()) touchTree(to);
  else utimesSync(to, new Date(), new Date());
  copied += 1;
}
console.log(`synced ${copied} entr${copied === 1 ? "y" : "ies"} -> ${target}`);
console.log("browser half: refresh the page. host half: restart DSH.");
