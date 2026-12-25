import { expect } from "chai";
import hre from "hardhat";
import { ImageNFT, TextNFT } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { encodeTextURI } from "./helpers";

for (const nftType of ["text", "image"] as const) {
    describe(`${nftType} NFT royalty bounds`, function () {
        let nft: TextNFT | ImageNFT;
        let alice: HardhatEthersSigner;

        beforeEach(async function () {
            [, alice] = await hre.ethers.getSigners();
            nft = nftType === "image"
                ? await hre.ethers.deployContract("ImageNFT")
                : await hre.ethers.deployContract("TextNFT", ["TextNFT", "ZNG", "d", "i", "e"]);
        });

        function mintWithRoyalty(basisPoints: number) {
            const royalty = [1, basisPoints, alice.address, "0x"] as const;
            return nftType === "image"
                ? (nft as ImageNFT).connect(alice).mint(encodeTextURI("art"), ...royalty)
                : (nft as TextNFT).connect(alice).mint(encodeTextURI("art"), "n", "d", ...royalty);
        }

        it("rejects a royalty above 100%", async function () {
            await expect(mintWithRoyalty(10001))
                .to.be.revertedWithCustomError(nft, "ERC2981InvalidTokenRoyalty");
        });

        for (const [basisPoints, salePrice, royalty] of [[10000, 1000n, 1000n], [1000, 500n, 50n]] as const) {
            it(`a royalty of ${basisPoints} basis points on ${salePrice} is ${royalty}`, async function () {
                await mintWithRoyalty(basisPoints);
                const [receiver, amount] = await nft.royaltyInfo(await nft.lastTokenId(), salePrice);

                expect(receiver).to.equal(alice.address);
                expect(amount).to.equal(royalty);
            });
        }
    });
}
