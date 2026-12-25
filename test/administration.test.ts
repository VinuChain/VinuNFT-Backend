import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { Marketplace } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";

/**
 * Every privileged operation on the Marketplace, and every way the privilege
 * itself can move.
 */
describe("Marketplace administration", function () {
    let marketplace: Marketplace;
    let deployer: HardhatEthersSigner;
    let alice: HardhatEthersSigner;
    let bob: HardhatEthersSigner;

    beforeEach(async function () {
        [deployer, alice, bob] = await hre.ethers.getSigners();
        const Factory = await hre.ethers.getContractFactory("Marketplace");
        marketplace = await Factory.deploy(deployer.address);
    });

    it("starts owned by the deployer", async function () {
        expect(await marketplace.owner()).to.equal(deployer.address);
    });

    it("transfers ownership observably, and the privilege moves with it", async function () {
        await expect(marketplace.transferOwnership(alice.address))
            .to.emit(marketplace, "OwnershipTransferred")
            .withArgs(deployer.address, alice.address);

        expect(await marketplace.owner()).to.equal(alice.address);

        // The new owner can act...
        await expect(marketplace.connect(alice).pause())
            .to.emit(marketplace, "Paused")
            .withArgs(alice.address);

        // ...and the previous one cannot.
        await expect(marketplace.connect(deployer).unpause())
            .to.be.revertedWithCustomError(marketplace, "OwnableUnauthorizedAccount")
            .withArgs(deployer.address);
    });

    it("refuses ownership transfer from a non-owner and to the zero address", async function () {
        await expect(marketplace.connect(bob).transferOwnership(bob.address))
            .to.be.revertedWithCustomError(marketplace, "OwnableUnauthorizedAccount")
            .withArgs(bob.address);

        await expect(
            marketplace.transferOwnership(hre.ethers.ZeroAddress)
        ).to.be.revertedWithCustomError(marketplace, "OwnableInvalidOwner");

        expect(await marketplace.owner()).to.equal(deployer.address);
    });

    it("renouncing ownership permanently disables every privileged operation", async function () {
        await expect(marketplace.renounceOwnership())
            .to.emit(marketplace, "OwnershipTransferred")
            .withArgs(deployer.address, hre.ethers.ZeroAddress);

        expect(await marketplace.owner()).to.equal(hre.ethers.ZeroAddress);

        // Trading keeps working; only administration is gone. Renouncing is
        // therefore irreversible loss of pause and fee control, including the
        // ability to pause during an incident.
        for (const call of [
            () => marketplace.pause(),
            () => marketplace.setCommissionAccount(alice.address),
            () => marketplace.decreasePlatformFeePercentage(100),
            () => marketplace.requestPlatformFeePercentageIncrease(600),
            () => marketplace.transferOwnership(alice.address),
        ]) {
            await expect(call()).to.be.revertedWithCustomError(
                marketplace,
                "OwnableUnauthorizedAccount"
            );
        }
    });

    it("pause and unpause are observable and owner-only", async function () {
        await expect(marketplace.connect(bob).pause()).to.be.revertedWithCustomError(
            marketplace,
            "OwnableUnauthorizedAccount"
        );

        await expect(marketplace.pause()).to.emit(marketplace, "Paused").withArgs(deployer.address);
        expect(await marketplace.paused()).to.equal(true);

        await expect(marketplace.connect(bob).unpause()).to.be.revertedWithCustomError(
            marketplace,
            "OwnableUnauthorizedAccount"
        );

        await expect(marketplace.unpause())
            .to.emit(marketplace, "Unpaused")
            .withArgs(deployer.address);
        expect(await marketplace.paused()).to.equal(false);
    });

    it("pausing twice or unpausing while running is rejected", async function () {
        await marketplace.pause();
        await expect(marketplace.pause()).to.be.revertedWithCustomError(
            marketplace,
            "EnforcedPause"
        );
        await marketplace.unpause();
        await expect(marketplace.unpause()).to.be.revertedWithCustomError(
            marketplace,
            "ExpectedPause"
        );
    });

    it('decreases the platform commission', async function () {
        await expect(
            marketplace.decreasePlatformFeePercentage(100)
        ).to.emit(marketplace, "PlatformFeePercentageDecreased").withArgs(500, 100);

        expect(await marketplace.platformFeePercentage()).to.equal(100);
    });

    it('increases the platform commission after waiting', async function () {
        const requestTx = await marketplace.requestPlatformFeePercentageIncrease(800);
        const lock = await marketplace.lock();
        await expect(requestTx)
            .to.emit(marketplace, "PlatformFeePercentageIncreaseRequested")
            .withArgs(500, 800, lock);
        expect(await marketplace.newPlatformFeePercentage()).to.equal(800);

        await time.setNextBlockTimestamp((await time.latest()) + 3600 * 24 * 7);

        await expect(
            marketplace.applyPlatformFeePercentageIncrease()
        ).to.emit(marketplace, "PlatformFeePercentageIncreaseApplied").withArgs(500, 800);
        expect(await marketplace.platformFeePercentage()).to.equal(800);
        expect(await marketplace.newPlatformFeePercentage()).to.equal(0);
        expect(await marketplace.lock()).to.equal(0);
    });

    it('rejects platform commission increases above MAX_PLATFORM_FEE_PERCENTAGE', async function () {
        const ceiling = await marketplace.MAX_PLATFORM_FEE_PERCENTAGE();
        expect(ceiling).to.equal(1000n);

        await expect(
            marketplace.requestPlatformFeePercentageIncrease(ceiling + 1n)
        ).to.be.revertedWith('NFTCommissions: platform fee percentage cannot exceed MAX_PLATFORM_FEE_PERCENTAGE');
    });

    it('fails to increase the platform commission without first requesting it', async function () {
        await expect(
            marketplace.applyPlatformFeePercentageIncrease()
        ).to.be.revertedWith('NFTCommissions: platform fee percentage increase must be first requested');
    });

    it('fails to increase the platform commission too soon after requesting it', async function () {
        await marketplace.requestPlatformFeePercentageIncrease(800);

        await time.setNextBlockTimestamp((await time.latest()) + 3600 * 24);

        await expect(
            marketplace.applyPlatformFeePercentageIncrease()
        ).to.be.revertedWith('NFTCommissions: platform fee percentage increase is locked');
    });

    it("a decrease abandons any armed fee increase, so it cannot fire without fresh notice", async function () {
        await marketplace.requestPlatformFeePercentageIncrease(900);
        expect(await marketplace.newPlatformFeePercentage()).to.equal(900n);
        expect(await marketplace.lock()).to.not.equal(0n);

        await marketplace.decreasePlatformFeePercentage(100);
        expect(await marketplace.platformFeePercentage()).to.equal(100n);
        expect(await marketplace.newPlatformFeePercentage()).to.equal(0n);
        expect(await marketplace.lock()).to.equal(0n);

        // A matured request that survived the decrease could jump the fee
        // straight back to 9% with no further notice to users.
        await time.setNextBlockTimestamp((await time.latest()) + 3600 * 24 * 7);
        await expect(
            marketplace.applyPlatformFeePercentageIncrease()
        ).to.be.revertedWith("NFTCommissions: platform fee percentage increase must be first requested");
        expect(await marketplace.platformFeePercentage()).to.equal(100n);
    });

    it("the fee-governance direction guards hold in both directions", async function () {
        // Each function names a direction, and only the direction check stops
        // one from doing the other's job: without it "decrease" could raise the
        // fee with no timelock and no notice at all.
        const current = await marketplace.platformFeePercentage();
        expect(current).to.equal(500n);

        await expect(
            marketplace.decreasePlatformFeePercentage(current)
        ).to.be.revertedWith(
            "NFTCommissions: _lowerFeePercentage must be lower than the current platform fee percentage"
        );
        await expect(
            marketplace.decreasePlatformFeePercentage(current + 1n)
        ).to.be.revertedWith(
            "NFTCommissions: _lowerFeePercentage must be lower than the current platform fee percentage"
        );

        await expect(
            marketplace.requestPlatformFeePercentageIncrease(current)
        ).to.be.revertedWith(
            "NFTCommissions: _higherFeePercentage must be higher than the current platform fee percentage"
        );
        await expect(
            marketplace.requestPlatformFeePercentageIncrease(current - 1n)
        ).to.be.revertedWith(
            "NFTCommissions: _higherFeePercentage must be higher than the current platform fee percentage"
        );

        // A rejected request must not arm the timelock.
        expect(await marketplace.platformFeePercentage()).to.equal(current);
        expect(await marketplace.lock()).to.equal(0n);
        expect(await marketplace.newPlatformFeePercentage()).to.equal(0n);

        // Applying is owner-only too: the timelock is notice, not authority.
        await expect(
            marketplace.connect(bob).applyPlatformFeePercentageIncrease()
        ).to.be.revertedWithCustomError(marketplace, "OwnableUnauthorizedAccount");
    });

    it("commission account changes are owner-only, reject the zero address, and are observable", async function () {
        await expect(
            marketplace.connect(bob).setCommissionAccount(bob.address)
        ).to.be.revertedWithCustomError(marketplace, "OwnableUnauthorizedAccount");

        await expect(
            marketplace.setCommissionAccount(hre.ethers.ZeroAddress)
        ).to.be.revertedWith("NFTCommissions: commission account cannot be zero address");

        await expect(marketplace.setCommissionAccount(alice.address))
            .to.emit(marketplace, "CommissionAccountChanged")
            .withArgs(deployer.address, alice.address);

        expect(await marketplace.commissionAccount()).to.equal(alice.address);
    });
});
