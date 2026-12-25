import hre from "hardhat";
import {
    TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD,
    TASK_COMPILE_SOLIDITY_RUN_SOLC,
    TASK_COMPILE_SOLIDITY_RUN_SOLCJS,
} from "hardhat/builtin-tasks/task-names";
import { getBytes, hexlify, keccak256 } from "ethers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readDeployedSource } from "../../scripts/fetch-deployed-sources";
import record from "../../deployments/vinuchain-207.json";

/** Compiles the deployed generation from its verified sources and compares runtime code. */

export const CONTRACTS = ["TextNFT", "ImageNFT", "Marketplace"] as const;
export type ContractName = (typeof CONTRACTS)[number];

export const RECORD = {
    TextNFT: record.contracts.text,
    ImageNFT: record.contracts.image,
    Marketplace: record.contracts.marketplace,
};

type StorageLayout = {
    storage: { label: string; slot: string; offset: number; type: string }[];
    types: Record<string, { numberOfBytes: string }>;
};
export type Compiled = { abi: any[]; bytecode: string; runtime: string; layout: StorageLayout };

const crlf = (text: string) => text.replace(/\r?\n/g, "\r\n");

/**
 * The metadata hash covers line endings. The deployed unit has ImageNFT.sol in
 * LF and every other repository file in CRLF (docs/explorer-verification.md);
 * Vinuchain-Lists stores them all in LF.
 */
export function deployedSources(): Record<string, string> {
    const sources: Record<string, string> = {};
    for (const name of ["TextNFT", "Marketplace", "MetadataUtils", "NFTCommissions", "StringUtils"]) {
        sources[`contracts/${name}.sol`] = crlf(readDeployedSource(`${name}.sol`));
    }
    sources["contracts/ImageNFT.sol"] = readDeployedSource("ImageNFT.sol");
    return sources;
}

/** Adds every imported OpenZeppelin file, from the installed 5.0.2 package. */
function withImports(sources: Record<string, string>): Record<string, { content: string }> {
    const all: Record<string, { content: string }> = {};
    const add = (path: string, content: string) => {
        if (all[path]) return;
        all[path] = { content };
        for (const [, target] of content.matchAll(/^import\s[^;]*?["']([^"']+)["'];/gm)) {
            const next = target.startsWith(".")
                ? new URL(target, `file:///${path}`).pathname.slice(1)
                : target;
            if (next.startsWith("@")) {
                add(next, readFileSync(join(__dirname, "..", "..", "node_modules", next), "utf8"));
            } else if (sources[next] === undefined) {
                throw new Error(`${path} imports ${next}, which is not a fetched source`);
            }
        }
    };
    for (const [path, content] of Object.entries(sources)) add(path, content);
    return all;
}

/** Runs solc 0.8.24 with the explorer's settings. Independent of hardhat.config.ts and artifacts/. */
export async function compile(sources: Record<string, string>): Promise<Record<string, Compiled>> {
    const input = {
        language: "Solidity",
        sources: withImports(sources),
        settings: {
            optimizer: { enabled: true, runs: 200 },
            evmVersion: "paris",
            outputSelection: {
                "*": { "*": ["abi", "storageLayout", "evm.bytecode.object", "evm.deployedBytecode.object"] },
            },
        },
    };
    const solc = await hre.run(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, { quiet: true, solcVersion: "0.8.24" });
    const output = solc.isSolcJs
        ? await hre.run(TASK_COMPILE_SOLIDITY_RUN_SOLCJS, { input, solcJsPath: solc.compilerPath })
        : await hre.run(TASK_COMPILE_SOLIDITY_RUN_SOLC, {
              input,
              solcPath: solc.compilerPath,
              solcVersion: solc.version,
          });
    const errors = (output.errors ?? []).filter((e: any) => e.severity === "error");
    if (errors.length > 0) throw new Error(errors.map((e: any) => e.formattedMessage).join("\n"));

    const compiled: Record<string, Compiled> = {};
    for (const file of Object.keys(sources)) {
        for (const [name, contract] of Object.entries<any>(output.contracts[file] ?? {})) {
            compiled[name] = {
                abi: contract.abi,
                bytecode: `0x${contract.evm.bytecode.object}`,
                runtime: `0x${contract.evm.deployedBytecode.object}`,
                layout: contract.storageLayout,
            };
        }
    }
    return compiled;
}

let deployedGeneration: Promise<Record<ContractName, Compiled>> | undefined;
export const compileDeployed = () =>
    (deployedGeneration ??= compile(deployedSources()) as Promise<Record<ContractName, Compiled>>);

export const fixture = (name: ContractName) =>
    readFileSync(join(__dirname, "fixtures", `${name}-runtime.hex`), "utf8").trim();

/** Splits off the CBOR metadata trailer, whose length is in the last two bytes. */
export function splitMetadata(runtime: string): { executable: string; trailer: string } {
    const bytes = getBytes(runtime);
    const length = (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1];
    const cut = bytes.length - 2 - length;
    if (cut <= 0) throw new Error(`metadata length ${length} does not fit ${bytes.length} bytes of code`);
    return { executable: hexlify(bytes.slice(0, cut)), trailer: hexlify(bytes.slice(cut)) };
}

/** Compares runtime code without ever mixing full and metadata-stripped bytes. */
export function compareRuntime(a: string, b: string): "full" | "metadata only" | "different" {
    if (a.toLowerCase() === b.toLowerCase()) return "full";
    return splitMetadata(a).executable === splitMetadata(b).executable ? "metadata only" : "different";
}

/** The record's runtimeCodeHash is a full hash, metadata included. */
export function assertRecordedCode(name: ContractName, runtime: string): void {
    const actual = keccak256(runtime);
    const expected = RECORD[name].runtimeCodeHash;
    if (actual !== expected) {
        throw new Error(`${name}: full runtime hash ${actual} is not the recorded ${expected}`);
    }
}
