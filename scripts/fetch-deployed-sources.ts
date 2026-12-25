import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Fetches the deployed generation's verified sources from Vinuchain-Lists at a
 * pinned commit into an ignored folder, so test/deployed-generation can compile
 * them without a copy living in this repository. Every file is checked against
 * its SHA-256, and a file that already matches is not fetched again, so the
 * tests themselves run offline.
 */
export const SOURCES_DIR = join(__dirname, "..", ".deployed-sources");
const COMMIT = "bb2276ab03c07d78035183611dbe09c2d6dcfce0";
const BASE = `https://raw.githubusercontent.com/VinuChain/Vinuchain-Lists/${COMMIT}/contracts/vinunft`;

export const SOURCE_FILES: Record<string, string> = {
    "ImageNFT.sol": "dfe2136d305336411bb574a6ead3fd5c09ef9c9bc30d5e3ff0aa859fa151cb6d",
    "Marketplace.sol": "83336e268b1497534b122773d270ec51acf3d14a7ce2133bd3c65538c7603a06",
    "MetadataUtils.sol": "52ac0bb7e260d796c00c5b977825b3844adda584f877b6090e24e96bc72020f6",
    "NFTCommissions.sol": "4c5caa67997cfd3d5e8b16f39962a9b29e0cd05faaff303d9f21cf3610a8f21b",
    "StringUtils.sol": "16fd2cafea878689ba9f17bddaf4da158b9b82668b6b2d8b43c1d267b1f44dbb",
    "TextNFT.sol": "1f625cc9c8bc6b9cb632dfdb1d8ce363b9fe3f0670a0ded1300f60a4ab2d80be",
};

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Reads one fetched source, refusing a missing or altered file. */
export function readDeployedSource(name: string): string {
    const path = join(SOURCES_DIR, name);
    if (!existsSync(path)) {
        throw new Error(`${path} is missing: run "yarn fetch:deployed-sources"`);
    }
    const data = readFileSync(path);
    if (sha256(data) !== SOURCE_FILES[name]) {
        throw new Error(`${path} is not the pinned source: delete it and run "yarn fetch:deployed-sources"`);
    }
    return data.toString("utf8");
}

async function download(name: string): Promise<Buffer> {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(`${BASE}/${name}`, { signal: AbortSignal.timeout(20_000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return Buffer.from(await response.arrayBuffer());
        } catch (error) {
            if (attempt === 3) throw new Error(`${BASE}/${name}: ${(error as Error).message}`);
            await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
        }
    }
}

async function main() {
    mkdirSync(SOURCES_DIR, { recursive: true });
    for (const [name, expected] of Object.entries(SOURCE_FILES)) {
        const path = join(SOURCES_DIR, name);
        if (existsSync(path) && sha256(readFileSync(path)) === expected) continue;
        const data = await download(name);
        if (sha256(data) !== expected) {
            throw new Error(`${name} at ${COMMIT} has SHA-256 ${sha256(data)}, expected ${expected}`);
        }
        writeFileSync(path, data);
        console.log(`fetched ${name}`);
    }
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
