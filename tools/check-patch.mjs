/**
 * Pre-flight check for one profile (default `web`, override as the first argument): prove
 * that dsh-plugin-manager sees dsh-screenshot-win as an installed, enabled, removable
 * bundle, and that the loader composes exactly one `dsh-screenshot-win` row from the
 * bundle's own patch layer.
 *
 * Usage: node tools/check-patch.mjs [profileDirName]
 *
 * The install anchor comes from `DSH_INSTALL_DIR` (the running DSH CLI package directory)
 * and the profile home from `$USERPROFILE/.dsh` (or `DSH_HOME`). Neither is hard-coded:
 * a stale absolute path silently checks a profile that no longer exists.
 */
import { existsSync } from "node:fs";
import path from "node:path";

const home = process.env.DSH_HOME ?? path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".dsh");
const DSH_INSTALL = process.env.DSH_INSTALL_DIR;
const profileName = process.argv[2] ?? process.env.DSH_PROFILE ?? "web";
const profileDir = path.join(home, "profiles", profileName);
if (DSH_INSTALL === undefined || DSH_INSTALL === "") {
  console.error(`DSH_INSTALL_DIR is not set; it must name the running @deepseek-ai/dsh package directory.\nprofile home: ${home}\nprofile:     ${profileDir}`);
  process.exit(2);
}
/* App-boot wants an anchor *file* inside the dsh app package. */
const DSH_MANIFEST = path.join(DSH_INSTALL, "package.json");
if (!existsSync(DSH_MANIFEST)) {
  console.error(`DSH_INSTALL_DIR does not contain package.json: ${DSH_MANIFEST}`);
  process.exit(2);
}
if (!existsSync(profileDir)) {
  console.error(`profile directory does not exist: ${profileDir}`);
  process.exit(2);
}
/**
 * Resolve the installation root that carries `node_modules/@deepseek-ai/*`.
 * `DSH_INSTALL_DIR` names the running `@deepseek-ai/dsh` package directory on this layout
 * (`<root>/node_modules/@deepseek-ai/dsh`); accept an already-rooted value too, so an
 * older layout or a hand-set variable still works.
 */
function installRootOf(dir) {
  const parts = dir.replace(/[\\/]+$/, "").split(/[\\/]/);
  if (parts.at(-1) === "dsh" && parts.at(-2) === "@deepseek-ai" && parts.at(-3) === "node_modules") {
    /* Strip `<root>/node_modules/@deepseek-ai/dsh` down to `<root>`. */
    return parts.slice(0, -3).join("/");
  }
  return parts.join("/");
}

const ROOT = installRootOf(DSH_INSTALL);
const load = (spec) => import(new URL(`file:///${path.join(ROOT, "node_modules", "@deepseek-ai", spec).replace(/\\/g, "/")}`).href);

const appBoot = await load("dsh-app-boot/lib/index.js");
const { bundleManifest } = await load("dsh-plugin-manager/lib/types/operations.js");

let failures = 0;
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail === "" ? "" : ` — ${detail}`}`);
  if (!ok) failures += 1;
};

/* ---- what dsh-plugin-manager's listBundles() reads to list the plugin ---- */
const profileManifest = appBoot.readProfileManifest("dsh", profileDir);
const dependencies = Object.keys(profileManifest.dependencies ?? {});
const bundles = profileManifest.dsh?.profile?.bundles ?? [];
check(dependencies.includes("dsh-screenshot-win"), "the profile manifest depends on dsh-screenshot-win (installed → removable)");
check(bundles.includes("dsh-screenshot-win"), "the profile selects the bundle (enabled)");

let info;
try {
  info = bundleManifest("dsh-screenshot-win", profileDir, DSH_MANIFEST);
} catch (error) {
  /* Not installed yet: report it as a failed check instead of crashing. */
  console.log(`  note ${(error instanceof Error ? error.message : String(error)).split("\n")[0]}`);
}
check(info !== undefined, "the bundle resolves from the profile and declares dsh.bundle.patch");
check(info?.dsh?.bundle?.patch === "./cordis.patch.yml", "the declared patch path", String(info?.dsh?.bundle?.patch));
check(typeof info?.dsh?.client?.platform === "string", "the package declares its client half", String(info?.dsh?.client?.platform));
check(info?.version !== undefined, "the package carries a version", String(info?.version));

/* ---- the layers the loader composes at boot, and the row they produce ---- */
const patches = appBoot.readProfilePatches(
  "dsh",
  {
    home,
    dir: profileDir,
    patchPath: path.join(profileDir, "cordis.patch.yml"),
    installAnchor: DSH_MANIFEST,
    overlays: [],
    telemetryDisabledEnv: undefined,
  },
  undefined,
);
const inserts = patches.filter(
  (patch) => Array.isArray(patch?.insert) && patch.insert.some((entry) => entry.id === "dsh-screenshot-win"),
);
check(inserts.length === 1, "exactly one layer inserts the plugin row", `found ${inserts.length}`);

/* The home layer may carry unrelated rows (MCP servers and so on); what must not happen
   is a second insert of this plugin, which would mount it twice. */
const homePatch = appBoot.loadOptionalPatches("dsh", path.join(home, "cordis.patch.yml")) ?? [];
const homeInserts = homePatch.filter(
  (patch) => Array.isArray(patch?.insert) && patch.insert.some((entry) => entry.id === "dsh-screenshot-win"),
);
check(homeInserts.length === 0, "the home patch layer does not insert this row again", JSON.stringify(homeInserts));

const rows = appBoot.composeEntries(patches);
const matches = rows.filter((row) => row.id === "dsh-screenshot-win");
check(matches.length === 1, "the composed row list carries the plugin exactly once", `${rows.length} rows total`);
check(matches[0]?.name === "dsh-screenshot-win", "the row names the package", JSON.stringify(matches[0]));

const tail = rows.slice(-3).map((row) => `${row.id} <- ${row.name ?? "(no name)"}`);
console.log(`composed rows: ${rows.length}\n  ${tail.join("\n  ")}`);
console.log(failures === 0 ? "PATCH CHECK PASS" : `PATCH CHECK FAIL (${failures})`);
process.exitCode = failures === 0 ? 0 : 2;
