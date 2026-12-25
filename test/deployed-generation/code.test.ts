import { expect } from "chai";
import {
    assertRecordedCode,
    compareRuntime,
    compile,
    compileDeployed,
    CONTRACTS,
    deployedSources,
    fixture,
    splitMetadata,
} from "./deployed";

describe("deployed generation: code", function () {
    this.timeout(120_000);

    for (const name of CONTRACTS) {
        it(`${name}: the pinned eth_getCode bytes have the recorded full hash`, function () {
            assertRecordedCode(name, fixture(name));
        });

        it(`${name}: the verified source compiles to the deployed code in full`, async function () {
            const { runtime } = (await compileDeployed())[name];
            expect(compareRuntime(runtime, fixture(name))).to.equal("full");
            assertRecordedCode(name, runtime);
        });
    }

    it("rejects code whose full hash differs from the record", async function () {
        // Real case: ImageNFT.sol in CRLF is what the explorer matched only partially.
        const sources = deployedSources();
        const image = sources["contracts/ImageNFT.sol"].replace(/\n/g, "\r\n");
        const { runtime } = (await compile({ ...sources, "contracts/ImageNFT.sol": image })).ImageNFT;

        expect(compareRuntime(runtime, fixture("ImageNFT"))).to.equal("metadata only");
        expect(() => assertRecordedCode("ImageNFT", runtime)).to.throw("is not the recorded");

        // Only the 32-byte metadata hash moves; the rest of the trailer is equal.
        // The trailer is a2 64 "ipfs" 58 22 12 20 <32 bytes> 64 "solc" 43 <version> <length>.
        const [ours, live] = [runtime, fixture("ImageNFT")].map((code) => splitMetadata(code).trailer);
        const withoutHash = (trailer: string) => trailer.slice(0, 2 + 20) + trailer.slice(2 + 20 + 64);
        expect(ours).to.not.equal(live);
        expect(withoutHash(ours)).to.equal(withoutHash(live));
    });

    it("reports a changed instruction as different, not as a metadata difference", function () {
        const code = fixture("ImageNFT");
        const flipped = code.slice(0, 200) + (code[200] === "0" ? "1" : "0") + code.slice(201);
        expect(compareRuntime(flipped, code)).to.equal("different");
        expect(() => assertRecordedCode("ImageNFT", flipped)).to.throw("is not the recorded");
    });
});
