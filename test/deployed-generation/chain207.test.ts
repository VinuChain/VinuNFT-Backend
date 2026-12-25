import { expect } from "chai";
import { network } from "hardhat";
import { assertRecordedCode, compileDeployed, ContractName, CONTRACTS, RECORD } from "./deployed";
import { runScenario, SCENARIOS } from "./scenarios";

/**
 * Read-only checks against chain 207, run weekly by
 * .github/workflows/deployed-generation.yml with CHAIN_207=1. The offline suite
 * skips them. The public RPC keeps state for about 12 blocks, so every read uses
 * the head taken at the start and the run stops if the head moves past that.
 */
const RPC = process.env.VINUCHAIN_RPC_URL || "https://rpc.vinuchain.org";
const STATE_WINDOW = 12;
const GAP_MS = 350;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function send(method: string, params: unknown[]): Promise<any> {
    for (let attempt = 1; ; attempt++) {
        await pause(GAP_MS * attempt);
        let body: any;
        try {
            const response = await fetch(RPC, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
                signal: AbortSignal.timeout(20_000),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            body = await response.json();
        } catch (error) {
            // Only transport failures are retried. An RPC error is an answer.
            if (attempt === 4) throw new Error(`${method}: ${(error as Error).message}`);
            continue;
        }
        if (body.error) throw new Error(`${method}: ${body.error.message}`);
        return body.result;
    }
}

(process.env.CHAIN_207 ? describe : describe.skip)("deployed generation: chain 207", function () {
    this.timeout(120_000);
    let block: string;

    before(async function () {
        expect(Number(await send("eth_chainId", []))).to.equal(207);
        block = await send("eth_blockNumber", []);
        console.log(`      block ${Number(block)}`);
    });

    afterEach(async function () {
        const age = Number(await send("eth_blockNumber", [])) - Number(block);
        if (age > STATE_WINDOW) throw new Error(`block ${Number(block)} is ${age} blocks old, outside the RPC's state window`);
    });

    for (const name of CONTRACTS) {
        it(`${name}: eth_getCode has the recorded full hash`, async function () {
            assertRecordedCode(name, await send("eth_getCode", [RECORD[name].address, block]));
        });
    }

    for (const scenario of SCENARIOS) {
        it(`${scenario.name}: same as offline`, async function () {
            const contracts = await compileDeployed();
            const code = Object.fromEntries(CONTRACTS.map((n) => [n, contracts[n].runtime])) as Record<ContractName, string>;
            const local = (method: string, params: unknown[]) => network.provider.send(method, params as any[]);
            const offline = await runScenario(local, scenario, "latest", code);
            expect(await runScenario(send, scenario, block)).to.deep.equal(offline);
        });
    }
});
