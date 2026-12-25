import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { compileDeployed } from "./deployed";

/** What the scenarios cannot show: construction, events, and the timelock against a moving clock. */
describe("deployed generation: construction, events and the timelock", function () {
    this.timeout(120_000);

    const PRICE = 1_000n;
    const WEEK = 7 * 24 * 60 * 60;

    async function deploy() {
        const compiled = await compileDeployed();
        const [owner, commission, seller, buyer, creator] = await ethers.getSigners();
        const factory = (name: "TextNFT" | "Marketplace") => new ethers.ContractFactory(compiled[name].abi, compiled[name].bytecode, owner);
        const nft: any = await factory("TextNFT").deploy("TextNFT", "VTXT", "about", "ipfs://image", "https://example.org");
        const market: any = await factory("Marketplace").deploy(commission.address);
        const token: any = await ethers.deployContract("MockERC20");
        const [nftAddress, marketAddress, tokenAddress] = await Promise.all([nft, market, token].map((c) => c.getAddress()));

        await nft.connect(seller).mint("ipfs://text", "plain", "about", 10n, 1000n, creator.address, "0x");
        await nft.connect(seller).setApprovalForAll(marketAddress, true);
        await token.connect(buyer).mint(1_000_000n);
        await token.connect(buyer).approve(marketAddress, 1_000_000n);
        const list = () => market.connect(seller).listToken(nftAddress, 1n, tokenAddress, PRICE, 10n);
        return { owner, commission, seller, buyer, creator, market, list, nftAddress, tokenAddress };
    }

    /** The names of every event the Marketplace itself emitted. */
    async function marketEvents(market: any, tx: Promise<any>): Promise<string[]> {
        const address = await market.getAddress();
        const { logs } = await (await tx).wait();
        return logs.filter((log: any) => log.address === address).map((log: any) => market.interface.parseLog(log).name);
    }

    it("construction sets a 500 (5%) fee, the commission account and the owner, with no increase pending", async function () {
        const { market, owner, commission } = await loadFixture(deploy);
        expect(await market.platformFeePercentage()).to.equal(500n);
        expect(await market.commissionAccount()).to.equal(commission.address);
        expect(await market.owner()).to.equal(owner.address);
        expect(await market.lock()).to.equal(0n);
        expect(await market.newPlatformFeePercentage()).to.equal(0n);
    });

    it("listing and editing both emit TokenListed; delisting emits TokenDelisted", async function () {
        const { market, list, seller, nftAddress, tokenAddress } = await loadFixture(deploy);
        await expect(list()).to.emit(market, "TokenListed").withArgs(nftAddress, 1n, seller.address, 0n, 10n, tokenAddress, PRICE);
        await expect(market.connect(seller).editListing(nftAddress, 1n, 0n, 2_000n, -1n, 10n))
            .to.emit(market, "TokenListed").withArgs(nftAddress, 1n, seller.address, 0n, 10n, tokenAddress, 2_000n);
        await expect(market.connect(seller).delistToken(nftAddress, 1n, 0n))
            .to.emit(market, "TokenDelisted").withArgs(nftAddress, 1n, seller.address, 0n);
    });

    it("a partial fill emits only TokenPurchased; the last fill also emits TokenDelisted, naming the buyer", async function () {
        const { market, list, seller, buyer, nftAddress, tokenAddress } = await loadFixture(deploy);
        await list();
        const partial = market.connect(buyer).buyToken(nftAddress, 1n, 0n, 4n, PRICE);
        await expect(partial).to.emit(market, "TokenPurchased")
            .withArgs(nftAddress, 1n, seller.address, buyer.address, 0n, 4n, tokenAddress, PRICE);
        expect(await marketEvents(market, partial)).to.deep.equal(["TokenPurchased"]);

        const last = market.connect(buyer).buyToken(nftAddress, 1n, 0n, 6n, PRICE);
        await expect(last).to.emit(market, "TokenPurchased")
            .withArgs(nftAddress, 1n, seller.address, buyer.address, 0n, 6n, tokenAddress, PRICE);
        await expect(last).to.emit(market, "TokenDelisted").withArgs(nftAddress, 1n, buyer.address, 0n);
        expect(await marketEvents(market, last)).to.have.members(["TokenPurchased", "TokenDelisted"]);
    });

    it("a fee increase applies from the second its 7-day lock ends, not before", async function () {
        const { market } = await loadFixture(deploy);
        await market.requestPlatformFeePercentageIncrease(600n);
        const lock = Number(await market.lock());
        expect(lock).to.equal((await time.latest()) + WEEK);

        await time.setNextBlockTimestamp(lock - 1);
        await expect(market.applyPlatformFeePercentageIncrease()).to.be.revertedWith(
            "NFTCommissions: platform fee percentage increase is locked"
        );
        await time.setNextBlockTimestamp(lock);
        await market.applyPlatformFeePercentageIncrease();
        expect(await market.platformFeePercentage()).to.equal(600n);
        expect(await market.lock()).to.equal(0n);
    });

    it("the fee functions and the commission setter emit no event", async function () {
        const { market, creator } = await loadFixture(deploy);
        const logs = async (tx: Promise<any>) => (await (await tx).wait()).logs.length;
        expect(await logs(market.setCommissionAccount(creator.address))).to.equal(0);
        expect(await logs(market.decreasePlatformFeePercentage(400n))).to.equal(0);
        expect(await logs(market.requestPlatformFeePercentageIncrease(500n))).to.equal(0);
        await time.increase(WEEK);
        expect(await logs(market.applyPlatformFeePercentageIncrease())).to.equal(0);
    });
});
