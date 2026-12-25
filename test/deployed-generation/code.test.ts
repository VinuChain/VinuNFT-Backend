import { expect } from "chai";
import { assertRecordedCode, compile, compileDeployed, CONTRACTS, deployedSources } from "./deployed";

describe("deployed generation: code", function () {
    this.timeout(120_000);

    // chain207.test.ts checks the same recorded hash against eth_getCode.
    for (const name of CONTRACTS) {
        it(`${name}: the verified source compiles to the recorded code in full`, async function () {
            assertRecordedCode(name, (await compileDeployed())[name].runtime);
        });
    }

    it("rejects code whose full hash differs from the record", async function () {
        // Real case: ImageNFT.sol in CRLF is what the explorer matched only partially.
        const sources = deployedSources();
        const image = sources["contracts/ImageNFT.sol"].replace(/\n/g, "\r\n");
        const { runtime } = (await compile({ ...sources, "contracts/ImageNFT.sol": image })).ImageNFT;

        expect(() => assertRecordedCode("ImageNFT", runtime)).to.throw("is not the recorded");
    });
});
