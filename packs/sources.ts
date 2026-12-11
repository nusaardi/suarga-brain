// Where the library comes from. The library is private and is not in this repo: point the env variables
// below at your own copies (see .env.example). Only a tiny made-up hook example ships here (packs/samples/).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadEnv } from "../src/env.ts";

loadEnv();
// Default: a `library/` folder inside this repo (git-ignored), laid out as below.
const LIB = process.env.LIBRARY_DIR || join(ROOT, "library");

export const SOURCES = {
  /** Style catalogs, one `<style>.json` each. Read from this folder, or from a git ref when CATALOG_GIT_REPO is set. */
  catalogDir: process.env.CATALOG_DIR || join(LIB, "catalogs"),
  catalogGitRepo: process.env.CATALOG_GIT_REPO || "",
  catalogGitRef: process.env.CATALOG_GIT_REF || "main",
  catalogGitPath: process.env.CATALOG_GIT_PATH || "catalogs",
  /** Technique map: a Markdown table with class (A/B/R/C/X) and engine equivalents per technique. */
  techniqueMap: process.env.TECHNIQUE_MAP || join(LIB, "technique-map.md"),
  techniques: process.env.TECHNIQUES_JSON || join(LIB, "techniques.json"),
  formats: process.env.FORMATS_JSON || join(LIB, "formats.json"),
  corpus: process.env.REF_CORPUS || join(LIB, "references"),
  hooks: process.env.HOOKS_TSV || join(LIB, "hooks.tsv"),
  hooksSample: join(ROOT, "packs/samples/hooks-sample.tsv"),
  assets: process.env.ASSET_INDEX || join(LIB, "assets.jsonl"),
};

export const STYLES = ["ali-abdaal", "brooks", "kallaway", "podcast-minimal", "faceless", "faceless-brooks"] as const;
export type Style = (typeof STYLES)[number];

/** Read a text file with BOM stripped and CRLF normalised, so the same source always gives the same bytes. */
export function readText(path: string): string {
  return normalise(readFileSync(path, "utf8"));
}

export const normalise = (s: string) => s.replace(/^﻿/, "").replace(/\r\n?/g, "\n");

export function readCatalog(style: Style): string {
  if (SOURCES.catalogGitRepo) {
    // `git show` reads the ref without touching the checkout, which may be on another branch.
    const spec = `${SOURCES.catalogGitRef}:${SOURCES.catalogGitPath}/${style}.json`;
    return normalise(execFileSync("git", ["-C", SOURCES.catalogGitRepo, "show", spec], { encoding: "utf8", maxBuffer: 16 << 20 }));
  }
  const path = join(SOURCES.catalogDir, `${style}.json`);
  need(path, `catalog for ${style}`);
  return readText(path);
}

export function need(path: string, what: string): void {
  if (!existsSync(path)) throw new Error(`${what} not found at ${path}. Set the matching env variable (see packs/sources.ts).`);
}
