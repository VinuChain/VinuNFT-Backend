import { expect } from "chai";
import { AddressLike } from "ethers";
import hre from "hardhat";
import { Marketplace, MockERC20, ImageNFT, MockRoyaltyNFT } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { encodeTextURI } from "./helpers";

const ERC2981_INTERFACE_ID = "0x2a55205a";

// Settlement math mirrors _handleFunds in Marketplace.sol
function computeLegs(price: bigint, royaltyNumerator: bigint) {
    const platformFee = (price * 500n) / 10000n;
    const remainder = price - platformFee;
    const creatorFee = (remainder * royaltyNumerator) / 10000n;
    const sellerEarnings = remainder - creatorFee;
    return { platformFee, creatorFee, sellerEarnings };
}

describe("Marketplace invariants", function () {
    let nftContract: ImageNFT;
    let marketplace: Marketplace;
    let deployer: HardhatEthersSigner;
    let alice: HardhatEthersSigner;
    let bob: HardhatEthersSigner;
    let charlie: HardhatEthersSigner;
    let paymentToken: MockERC20;

    beforeEach(async function () {
        [deployer, alice, bob, charlie] = await hre.ethers.getSigners();
        nftContract = await hre.ethers.deployContract("ImageNFT");
        marketplace = await hre.ethers.deployContract("Marketplace", [deployer.address]);
        paymentToken = await hre.ethers.deployContract("MockERC20");
    });

    async function mintForAlice(amount = 1, royaltyNumerator = 0n, royaltyRecipient = alice.address) {
        await nftContract.connect(alice).mint(
            encodeTextURI("Hello"), amount, royaltyNumerator, royaltyRecipient, "0x"
        );
        return nftContract.lastTokenId();
    }

    /** Lists one of alice's copies and returns the listing id. */
    async function listForAlice(
        nft: ImageNFT | MockRoyaltyNFT, tokenId: bigint, price: bigint, token: AddressLike = paymentToken
    ) {
        await nft.connect(alice).setApprovalForAll(marketplace, true);
        const listingId = await marketplace.listingCount(nft, tokenId);
        await marketplace.connect(alice).listToken(nft, tokenId, token, price, 1);
        return listingId;
    }

    async function fundBob(price: bigint) {
        await paymentToken.connect(bob).mint(price);
        await paymentToken.connect(bob).approve(marketplace, price);
    }

    /**
     * Bob buys one copy. Returns what each party gained, after checking that
     * bob paid exactly the price and that none of it stayed in the marketplace.
     */
    async function settle(
        nft: ImageNFT | MockRoyaltyNFT, tokenId: bigint, listingId: bigint, price: bigint
    ) {
        const balances = () => Promise.all(
            [bob, alice, deployer, charlie].map((account) => paymentToken.balanceOf(account))
        );
        const before = await balances();
        await marketplace.connect(bob).buyToken(nft, tokenId, listingId, 1, price);
        const [buyer, seller, platform, creator] = (await balances()).map((b, i) => b - before[i]);

        expect(buyer).to.equal(-price, "buyer should pay exactly the price");
        expect(seller + platform + creator).to.equal(price, "legs do not sum to price");
        expect(await paymentToken.balanceOf(marketplace)).to.equal(0n);
        expect(await nft.balanceOf(bob, tokenId)).to.equal(1n);
        return { seller, platform, creator };
    }

    describe("conservation invariant (table-driven)", function () {
        const prices = [1n, 7n, 19n, 100n, 333n];
        const royalties = [0n, 250n, 1000n];

        for (const price of prices) {
            for (const royalty of royalties) {
                it(`price=${price} royalty=${royalty}bps: each leg is correct and legs sum to price`, async function () {
                    const { platformFee, creatorFee, sellerEarnings } = computeLegs(price, royalty);
                    const tokenId = await mintForAlice(1, royalty, charlie.address);
                    const listingId = await listForAlice(nftContract, tokenId, price);
                    await fundBob(price);

                    const { seller, platform, creator } = await settle(nftContract, tokenId, listingId, price);

                    expect(seller).to.equal(sellerEarnings, "seller earnings mismatch");
                    expect(platform).to.equal(platformFee, "platform fee mismatch");
                    expect(creator).to.equal(creatorFee, "creator fee mismatch");
                });
            }
        }

        it("the platform fee on a price of 19 floors to zero", function () {
            expect(computeLegs(19n, 0n)).to.deep.equal({ platformFee: 0n, creatorFee: 0n, sellerEarnings: 19n });
        });
    });

    describe("reentrancy", function () {
        it("re-entering buyToken from onERC1155Received reverts with ReentrancyGuardReentrantCall", async function () {
            const price = 100n;
            const tokenId = await mintForAlice(2);
            const outerListing = await listForAlice(nftContract, tokenId, price);
            const reentrantListing = await listForAlice(nftContract, tokenId, price);

            // MockERC20.mint credits the caller, so bob mints and passes it on.
            const receiver = await hre.ethers.deployContract("ReentrantERC1155Receiver", [marketplace]);
            await paymentToken.connect(bob).mint(price * 2n);
            await paymentToken.connect(bob).transfer(receiver, price * 2n);

            // setup() also approves the marketplace for the receiver's tokens.
            await receiver.setup(nftContract, tokenId, reentrantListing, 1, price, paymentToken);

            const receiverSigner = await hre.ethers.getImpersonatedSigner(await receiver.getAddress());
            await hre.network.provider.send("hardhat_setBalance", [receiverSigner.address, "0x56BC75E2D63100000"]);

            await expect(
                marketplace.connect(receiverSigner).buyToken(nftContract, tokenId, outerListing, 1, price)
            ).to.be.revertedWithCustomError(marketplace, "ReentrancyGuardReentrantCall");

            await hre.network.provider.send("hardhat_stopImpersonatingAccount", [receiverSigner.address]);

            expect(await paymentToken.balanceOf(receiver)).to.equal(
                price * 2n,
                "receiver balance should be unchanged after revert"
            );
            expect(await paymentToken.balanceOf(alice)).to.equal(
                0n,
                "seller balance should be unchanged after revert"
            );
        });
    });

    describe("approval revoked after listing", function () {
        it("revoking NFT approval after listing causes buyToken to revert and buyer balance is unchanged", async function () {
            const price = 100n;
            const tokenId = await mintForAlice();
            const listingId = await listForAlice(nftContract, tokenId, price);
            await nftContract.connect(alice).setApprovalForAll(marketplace, false);
            await fundBob(price);

            await expect(
                marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
            ).to.be.revertedWithCustomError(nftContract, "ERC1155MissingApprovalForAll");

            expect(await paymentToken.balanceOf(bob)).to.equal(price);
        });
    });

    describe("adversarial tokens", function () {
        const price = 100n;

        it("FeeOnTransferERC20: seller receives less than sellerEarnings (fee-on-transfer, characterization)", async function () {
            // Documents current behavior: the marketplace does not validate the
            // received amounts, and each transfer loses the token's 10% fee.
            const feeToken = await hre.ethers.deployContract("FeeOnTransferERC20");
            const tokenId = await mintForAlice();
            const listingId = await listForAlice(nftContract, tokenId, price, feeToken);
            await feeToken.connect(bob).mint(price);
            await feeToken.connect(bob).approve(marketplace, price);

            await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

            expect(await feeToken.balanceOf(alice)).to.be.lessThan(computeLegs(price, 0n).sellerEarnings);
        });

        it("ReturnsFalseERC20: buyToken reverts (SafeERC20 turns false return into revert)", async function () {
            // Only transferFrom returns false; mint, approve and allowance work.
            const falseToken = await hre.ethers.deployContract("ReturnsFalseERC20");
            const tokenId = await mintForAlice();
            const listingId = await listForAlice(nftContract, tokenId, price, falseToken);
            await falseToken.connect(bob).mint(price);
            await falseToken.connect(bob).approve(marketplace, price);

            await expect(
                marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
            ).to.be.revertedWithCustomError(marketplace, "SafeERC20FailedOperation");
        });

        it("RevertingERC20 blocking commissionAccount: buyToken reverts", async function () {
            const revertToken = await hre.ethers.deployContract("RevertingERC20", [deployer.address]);
            const tokenId = await mintForAlice();
            const listingId = await listForAlice(nftContract, tokenId, price, revertToken);
            await revertToken.connect(bob).mint(price);
            await revertToken.connect(bob).approve(marketplace, price);

            await expect(
                marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
            ).to.be.revertedWith("blocked");
        });
    });

    describe("adversarial royalty NFT", function () {
        const price = 100n;
        const platformFee = 5n;
        const remainder = 95n;

        let royaltyNft: MockRoyaltyNFT;
        let tokenId: bigint;
        let listingId: bigint;

        beforeEach(async function () {
            royaltyNft = await hre.ethers.deployContract("MockRoyaltyNFT");
            await royaltyNft.connect(alice).mint(1);
            tokenId = await royaltyNft.lastTokenId();
            listingId = await listForAlice(royaltyNft, tokenId, price);
            await fundBob(price);
        });

        it("zero-address creator with nonzero fee: sale succeeds, fee stays with the seller, nothing sent to address(0)", async function () {
            await royaltyNft.setRoyalty(hre.ethers.ZeroAddress, 40n);

            // A transfer to address(0) would revert the sale.
            const { seller, platform } = await settle(royaltyNft, tokenId, listingId, price);

            expect(seller).to.equal(remainder, "seller should receive the full remainder");
            expect(platform).to.equal(platformFee, "platform fee should be paid");
            expect(await paymentToken.balanceOf(hre.ethers.ZeroAddress)).to.equal(0n);
        });

        it("an NFT that declares no ERC2981 settles with the whole remainder to the seller", async function () {
            expect(
                await royaltyNft.supportsInterface(ERC2981_INTERFACE_ID)
            ).to.equal(true);
            await royaltyNft.setDeclaresRoyaltyInterface(false);
            expect(
                await royaltyNft.supportsInterface(ERC2981_INTERFACE_ID)
            ).to.equal(false);
            // A royalty is still stored: proving it is never read is the point.
            await royaltyNft.setRoyalty(charlie.address, 40n);

            const { seller, platform, creator } = await settle(royaltyNft, tokenId, listingId, price);

            expect(creator).to.equal(0n, "an undeclared royalty must not be paid");
            expect(seller).to.equal(remainder, "seller receives the whole remainder");
            expect(platform).to.equal(platformFee, "platform fee is still paid");
        });

        it("oversized fee: sale succeeds, royalty is clamped to the remainder, seller receives 0", async function () {
            // Without the clamp, remainder - creatorFee underflows and every sale reverts.
            await royaltyNft.setRoyalty(charlie.address, remainder + 100n);

            const { seller, platform, creator } = await settle(royaltyNft, tokenId, listingId, price);

            expect(creator).to.equal(remainder, "creator fee should be clamped to the remainder");
            expect(seller).to.equal(0n, "seller should receive 0 when the fee consumes the remainder");
            expect(platform).to.equal(platformFee, "platform fee should be paid");
        });

        it("regression: an in-bounds royalty still splits correctly between creator and seller", async function () {
            await royaltyNft.setRoyalty(charlie.address, 40n);

            const { seller, platform, creator } = await settle(royaltyNft, tokenId, listingId, price);

            expect(creator).to.equal(40n, "creator should receive the royalty");
            expect(seller).to.equal(remainder - 40n, "seller should receive remainder minus royalty");
            expect(platform).to.equal(platformFee, "platform fee should be paid");
        });
    });
});
