import { expect } from "chai";
import { network } from "hardhat";
import { compileDeployed, ContractName, CONTRACTS } from "./deployed";
import { runScenario, SCENARIOS } from "./scenarios";

describe("deployed generation: behaviour of the verified sources", function () {
    this.timeout(120_000);

    for (const scenario of SCENARIOS) {
        it(scenario.name, async function () {
            const contracts = await compileDeployed();
            const code = Object.fromEntries(CONTRACTS.map((n) => [n, contracts[n].runtime])) as Record<ContractName, string>;
            const send = (method: string, params: unknown[]) => network.provider.send(method, params as any[]);
            expect(await runScenario(send, scenario, "latest", code)).to.deep.equal(scenario.expected);
        });
    }
});
