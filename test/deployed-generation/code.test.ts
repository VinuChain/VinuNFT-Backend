import { expect } from "chai";
import { assertRecordedCode, compileDeployed, CONTRACTS } from "./deployed";

describe("deployed generation: code", function () {
    this.timeout(120_000);

    // chain207.test.ts checks the same recorded hash against eth_getCode.
    for (const name of CONTRACTS) {
        it(`${name}: the verified source compiles to the recorded code in full`, async function () {
            assertRecordedCode(name, (await compileDeployed())[name].runtime);
        });
    }

    it("rejects code whose full hash differs from the record", function () {
        expect(() => assertRecordedCode("ImageNFT", "0x00")).to.throw("is not the recorded");
    });
});
