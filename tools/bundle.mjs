// Bundles <plugins>/<name>/src/index.ts into <out>/<name>.js like sunbird's web/tools/bundle-plugins.ts:
// esbuild IIFE, es2023, leading `// @` lines kept as the banner.
// usage: node bundle.mjs <plugins dir> <out dir>
import { build } from "esbuild";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [pluginsDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
for (const name of readdirSync(pluginsDir).sort()) {
  const entry = join(pluginsDir, name, "src", "index.ts");
  if (!existsSync(entry)) continue;
  const lines = readFileSync(entry, "utf8").split(/\r?\n/);
  const header = lines.slice(0, Math.max(0, lines.findIndex((l) => !l.startsWith("// @")))).join("\n");
  await build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    target: "es2023",
    logLevel: "warning",
    banner: { js: header },
    outfile: join(outDir, `${name}.js`),
  });
  console.log(`bundled ${name}`);
}
