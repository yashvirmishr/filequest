#!/usr/bin/env node
/**
 * Downloads CC0 asset packs from kenney.nl into assets_raw/kenney/<slug>/.
 * Kenney assets are released under CC0 1.0 (public domain).
 * Usage: node tools/fetch_assets.mjs
 */
import { mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "assets_raw", "kenney");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const PACKS = [
  "tiny-town", // overworld terrain, buildings, trees, paths
  "tiny-dungeon", // interior tiles, furniture, books, shelves
  "roguelike-rpg-pack", // characters, chests, doors, props
  "micro-roguelike", // alternate characters + items
];

async function main() {
  mkdirSync(OUT, { recursive: true });
  for (const slug of PACKS) {
    const dir = join(OUT, slug);
    if (existsSync(join(dir, "meta.txt")) || existsSync(join(dir, "license.txt"))) {
      console.log("skip (exists):", slug);
      continue;
    }
    mkdirSync(dir, { recursive: true });
    const id = Buffer.from(`assets/${slug}`, "utf8").toString("hex");
    const res = await fetch(`https://kenney.nl/download-link/${id}`, {
      headers: { "User-Agent": UA, Referer: `https://kenney.nl/assets/${slug}` },
    });
    if (!res.ok) {
      console.warn(`warn: no download link for ${slug} (${res.status})`);
      continue;
    }
    const { url } = await res.json();
    const zipRes = await fetch(url, {
      headers: { "User-Agent": UA, Referer: `https://kenney.nl/assets/${slug}` },
    });
    if (!zipRes.ok) {
      console.warn(`warn: download failed for ${slug} (${zipRes.status})`);
      continue;
    }
    const buf = Buffer.from(await zipRes.arrayBuffer());
    const zipPath = join(dir, `${slug}.zip`);
    writeFileSync(zipPath, buf);
    console.log(`${slug}: ${(buf.length / 1024).toFixed(0)} KB`);
    try {
      execFileSync("unzip", ["-oq", zipPath, "-d", dir]);
      rmSync(zipPath, { force: true });
    } catch (e) {
      console.warn(`warn: unzip failed for ${slug}:`, String(e.message).split("\n")[0]);
    }
  }
  console.log("done. raw packs in", OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
