#!/usr/bin/env node
"use strict";

require("dotenv").config();
// Node >= 18
// Usage:
//   npm i undici p-limit zod
//   STORYBLOK_SPACE_ID=123456 STORYBLOK_OAUTH_TOKEN=xxxxx \
//   node scripts/download-storyblok-assets.js --out ./storyblok_assets --concurrency 6

const { createWriteStream, existsSync, mkdirSync } = require("node:fs");
const fs = require("node:fs").promises;
const { basename, dirname, join, sep } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { setTimeout: sleep } = require("node:timers/promises");
const { request } = require("undici");
const { z } = require("zod");

const SPACE_ID = process.env.STORYBLOK_SPACE_ID;
const TOKEN = process.env.STORYBLOK_OAUTH_TOKEN;

if (!SPACE_ID || !TOKEN) {
    console.error("Missing STORYBLOK_SPACE_ID or STORYBLOK_OAUTH_TOKEN env vars.");
    process.exit(1);
}

// --- CLI args ---
const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
    const k = process.argv[i];
    if (!k.startsWith("--")) continue;
    const maybeVal = process.argv[i + 1];
    if (maybeVal && !maybeVal.startsWith("--")) {
        args.set(k.replace(/^--/, ""), maybeVal);
        i++;
    } else {
        args.set(k.replace(/^--/, ""), "true");
    }
}
const OUT_DIR = args.get("out") || "./storyblok_assets";
const CONCURRENCY = Number(args.get("concurrency") || 6);
const PER_PAGE = Number(args.get("perPage") || 100);

const MAPI = "https://mapi.storyblok.com/v1";
const HeadersAuth = { Authorization: TOKEN };

// --- Schemas (runtime validation) ---
const AssetSchema = z.object({
    id: z.number(),
    filename: z.string(),
    content_type: z.string().optional(),
    asset_folder_id: z.number().nullable().optional(),
});

const FolderSchema = z.object({
    id: z.number(),
    name: z.string(),
    parent_id: z.number().nullable(),
});

// --- Helpers ---
async function fetchJSON(url, qs) {
    const u = new URL(url);
    if (qs) Object.entries(qs).forEach(([k, v]) => u.searchParams.set(k, String(v)));

    while (true) {
        const res = await request(u, { method: "GET", headers: HeadersAuth });
        if (res.statusCode === 429) {
            const retryAfter = Number(res.headers["retry-after"] ?? 2);
            await sleep(retryAfter * 1000);
            continue;
        }
        if (res.statusCode >= 500) {
            await sleep(1000);
            continue;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
            const body = await res.body.text();
            throw new Error(`HTTP ${res.statusCode} for ${u}: ${body}`);
        }
        return res.body.json();
    }
}

async function fetchArrayPaginated(path, rootKey) {
    const items = [];
    let page = 1;

    while (true) {
        const data = await fetchJSON(`${MAPI}${path}`, { page, per_page: PER_PAGE });
        const pageItems = data[rootKey] ?? data;
        if (!Array.isArray(pageItems) || pageItems.length === 0) break;
        items.push(...pageItems);
        if (pageItems.length < PER_PAGE) break;
        page++;
    }
    return items;
}

async function getAssetFolders() {
    const folders = await fetchArrayPaginated(`/spaces/${SPACE_ID}/asset_folders/`, "asset_folders");
    const parsed = folders.map((f) => FolderSchema.parse(f));
    const byId = new Map();
    parsed.forEach((f) => byId.set(f.id, f));
    return byId;
}

function buildFolderPath(folderId, byId) {
    if (!folderId) return "";
    const parts = [];
    let current = byId.get(folderId) || null;
    const safety = new Set();
    while (current && !safety.has(current.id)) {
        safety.add(current.id);
        parts.push(safeName(current.name));
        current = current.parent_id ? byId.get(current.parent_id) || null : null;
    }
    return parts.reverse().join(sep);
}

function safeName(name) {
    return String(name).replace(/[<>:"/\\|?*\x00-\x1F]/g, "_").trim();
}

async function ensureDir(dir) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

async function downloadToFile(url, filePath) {
    await ensureDir(dirname(filePath));

    try {
        const stat = await fs.stat(filePath);
        if (stat.size > 0) return; // skip existing
    } catch {}

    const normalized = url.startsWith("//") ? `https:${url}` : url;

    for (let attempt = 1; attempt <= 4; attempt++) {
        const res = await request(normalized, { method: "GET" });
        if (res.statusCode === 200) {
            const tmp = `${filePath}.part`;
            await pipeline(res.body, createWriteStream(tmp));
            await fs.rename(tmp, filePath);
            return;
        }
        if (res.statusCode === 429 || (res.statusCode ?? 0) >= 500) {
            await sleep(500 * attempt);
            continue;
        }
        const body = await res.body.text();
        throw new Error(`Download failed ${res.statusCode} ${normalized}: ${body}`);
    }
    throw new Error(`Download failed after retries: ${normalized}`);
}

// Simple local concurrency limiter to avoid external deps like p-limit
function createLimiter(concurrency) {
    let active = 0;
    const queue = [];

    const next = () => {
        if (active >= concurrency) return;
        const item = queue.shift();
        if (!item) return;
        active++;
        const { fn, resolve, reject } = item;
        Promise.resolve()
            .then(fn)
            .then((val) => {
                active--;
                resolve(val);
                next();
            })
            .catch((err) => {
                active--;
                reject(err);
                next();
            });
    };

    return (fn) => new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
    });
}

// --- Main ---
async function main() {
    await ensureDir(OUT_DIR);

    // 1) Map folders
    const foldersById = await getAssetFolders();

    // 2) List assets
    const assetsRaw = await fetchArrayPaginated(`/spaces/${SPACE_ID}/assets/`, "assets");
    const assets = assetsRaw.map((a) => AssetSchema.parse(a));

    console.log(`Found ${assets.length} assets. Starting downloads…`);

    const limit = createLimiter(CONCURRENCY);
    let ok = 0,
        fail = 0;

    await Promise.all(
        assets.map((asset) =>
            limit(async () => {
                const folderPath = buildFolderPath(asset.asset_folder_id ?? null, foldersById);
                const fileUrl = asset.filename;
                const normalized = fileUrl.startsWith("//") ? `https:${fileUrl}` : fileUrl;

                let nameFromUrl = "file";
                try {
                    nameFromUrl = basename(new URL(normalized).pathname);
                } catch {
                    // fallback if URL constructor fails
                    nameFromUrl = basename(normalized.split("?")[0]);
                }

                const fileName = safeName(nameFromUrl);
                const target = join(OUT_DIR, folderPath, fileName);

                try {
                    await downloadToFile(fileUrl, target);
                    ok++;
                    if (ok % 50 === 0) console.log(`Downloaded ${ok}/${assets.length}…`);
                } catch (e) {
                    fail++;
                    console.error(`[FAIL] ${fileUrl} → ${target}`, e && e.message ? e.message : e);
                }
            })
        )
    );

    console.log(`Done. Success: ${ok}, Failed: ${fail}, Output: ${OUT_DIR}`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});