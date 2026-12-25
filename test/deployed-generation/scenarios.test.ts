import { expect } from "chai";
import { runOffline, SCENARIOS } from "./scenarios";

describe("deployed generation: behaviour of the verified sources", function () {
    this.timeout(120_000);

    for (const scenario of SCENARIOS) {
        it(scenario.name, async function () {
            expect(await runOffline(scenario)).to.deep.equal(scenario.expected);
        });
    }
});
