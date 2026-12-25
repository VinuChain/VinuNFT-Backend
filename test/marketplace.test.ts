import { expect } from "chai";
import hre from "hardhat";
import { Marketplace, MockERC20, ImageNFT, TextNFT } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { BigNumberish } from "ethers";
import { encodeTextURI } from "./helpers";

const MAX_LISTING_AMOUNT = BigInt(2) ** BigInt(255) - BigInt(1);

describe("Marketplace", function () {
    describe("deployment", function () {
        it("deploys Marketplace", async function () {
            const [deployer] = await hre.ethers.getSigners();

            const Marketplace = await hre.ethers.getContractFactory("Marketplace");
            const marketplace = await Marketplace.deploy(
                deployer.address
            );

            expect(await marketplace.commissionAccount()).to.equal(deployer.address);
        });

        it("rejects a zero commission account", async function () {
            const Marketplace = await hre.ethers.getContractFactory("Marketplace");

            await expect(
                Marketplace.deploy(hre.ethers.ZeroAddress)
            ).to.be.revertedWith("NFTCommissions: commission account cannot be zero address");
        });
    })
    for (const nftType of ["image", "text"]) {
        describe(`execution (${nftType})`, function () {
            let nftContract: TextNFT | ImageNFT;
            let marketplace: Marketplace;
            let deployer: HardhatEthersSigner;
            let alice: HardhatEthersSigner;
            let bob: HardhatEthersSigner;
            let charlie: HardhatEthersSigner;
            let paymentToken: MockERC20;
            const price = 100;

            beforeEach(async function () {
                [deployer, alice, bob, charlie] = await hre.ethers.getSigners();

                if (nftType === "image") {
                    const ImageNFT = await hre.ethers.getContractFactory("ImageNFT");
                    nftContract = await ImageNFT.deploy();

                } else {
                    const TextNFT = await hre.ethers.getContractFactory("TextNFT");
                    nftContract = await TextNFT.deploy(
                        "TextNFT",
                        "ZNG",
                        "text description",
                        "text image uri",
                        "text external link"
                    );
                }

                const Marketplace = await hre.ethers.getContractFactory("Marketplace");
                marketplace = await Marketplace.deploy(
                    deployer.address
                );

                const MockERC20 = await hre.ethers.getContractFactory("MockERC20");
                paymentToken = await MockERC20.deploy();
            });

            async function mintStandardNft(minter: HardhatEthersSigner,
                { amount = 1, feeRecipient = minter.address, fee = 0 }:
                    { amount?: BigNumberish, feeRecipient?: string, fee?: number } = {}
            ) {
                if (nftType === "image") {
                    await (nftContract as ImageNFT).connect(minter).mint(
                        encodeTextURI("Hello Bob"),
                        amount,
                        fee,
                        feeRecipient,
                        Buffer.from("")
                    );
                } else {
                    await (nftContract as TextNFT).connect(minter).mint(
                        encodeTextURI("Hello Bob"),
                        "Text Test",
                        "Text Description",
                        amount,
                        fee,
                        feeRecipient,
                        Buffer.from("")
                    );
                }
                return nftContract.lastTokenId();
            }

            async function listForAlice(tokenId: bigint, amount: BigNumberish) {
                await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                const listingId = await marketplace.listingCount(nftContract, tokenId);
                await marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, amount);
                return listingId;
            }

            async function fundBob(amount: number) {
                await paymentToken.connect(bob).mint(amount);
                await paymentToken.connect(bob).approve(marketplace, amount);
            }

            async function expectListing(
                tokenId: bigint, listingId: bigint, expected: { price: number, amount: number }
            ) {
                const listing = await marketplace.getListing(nftContract, tokenId, listingId);
                expect(listing.seller).to.equal(alice.address);
                expect(listing.price).to.equal(expected.price);
                expect(listing.paymentToken).to.equal(await paymentToken.getAddress());
                expect(listing.amount).to.equal(expected.amount);
            }

            async function expectNoListing(tokenId: bigint, listingId: bigint) {
                const listing = await marketplace.getListing(nftContract, tokenId, listingId);
                expect(listing.seller).to.equal(hre.ethers.ZeroAddress);
                expect(listing.price).to.equal(0);
                expect(listing.paymentToken).to.equal(hre.ethers.ZeroAddress);
                expect(listing.amount).to.equal(0);
            }

            describe('listToken', function () {
                it('lists a token', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);
                    await expectListing(tokenId, listingId, { price, amount: 1 });
                });

                it('fails to list a token that does not exist', async function () {
                    const tokenId = 1;
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, 1)
                    ).to.be.rejectedWith('Marketplace: not enough tokens to list');
                });

                it('fails to list a token not owned by the user', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await nftContract.connect(bob).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(bob).listToken(nftContract, tokenId, paymentToken, price, 1)
                    ).to.be.rejectedWith('Marketplace: not enough tokens to list');
                });

                it('fails to list a token without approving', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, 1)
                    ).to.be.rejectedWith('Marketplace: Marketplace contract is not approved');
                });

                it('fails to list more tokens than the user owns', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, 2)
                    ).to.be.rejectedWith('Marketplace: not enough tokens to list');
                });

                it('fails to list zero tokens', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, 0)
                    ).to.be.rejectedWith('Marketplace: amount must be greater than 0');
                });

                it('fails to list more than MAX_AMOUNT tokens', async function () {
                    const amount = MAX_LISTING_AMOUNT + BigInt(1);
                    const tokenId = await mintStandardNft(alice, { amount });
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, amount)
                    ).to.be.rejectedWith('Marketplace: amount must be less than or equal to MAX_AMOUNT');
                });

                it('fails to list for free', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, 0, 1)
                    ).to.be.rejectedWith('Marketplace: price must be greater than 0');
                });
            });

            describe('editListing', function () {
                it('edits a listing', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, 1);

                    await expectListing(tokenId, listingId, { price: price + 1, amount: 2 });
                });

                it('edits a listing keeping the same amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, -1, 1);

                    await expectListing(tokenId, listingId, { price: price + 1, amount: 1 });
                });

                it('edits a listing when some tokens have been transferred away', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 4);

                    await nftContract.connect(alice).safeTransferFrom(alice.address, bob.address, tokenId, 1, Buffer.from(""));

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 3, 4);

                    await expectListing(tokenId, listingId, { price: price + 1, amount: 3 });
                });

                it('edits a listing ignoring the expected amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, -1);

                    await expectListing(tokenId, listingId, { price: price + 1, amount: 2 });
                });

                it('edits a listing ignoring both the amount and the expected amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, -1, -1);

                    await expectListing(tokenId, listingId, { price: price + 1, amount: 1 });
                });

                it('fails to edit a listing that does not exist', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);

                    await expect(
                        marketplace.connect(bob).editListing(nftContract, tokenId, 1, price + 1, 2, 1)
                    ).to.be.rejectedWith('Marketplace: can only edit own listings');
                });

                it('fails to edit a listing that the user does not own', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(bob).editListing(nftContract, tokenId, listingId, price + 1, 2, 1)
                    ).to.be.rejectedWith('Marketplace: can only edit own listings');
                });

                it('fails to edit a listing with more tokens than the user owns', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 3, 1)
                    ).to.be.rejectedWith('Marketplace: not enough tokens to list');
                });

                it('fails to edit a listing after revoking approval', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await nftContract.connect(alice).setApprovalForAll(marketplace, false);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, 1)
                    ).to.be.rejectedWith('Marketplace: Marketplace contract is not approved');
                });

                it('fails to edit a listing with an incorrect expected amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, 0)
                    ).to.be.rejectedWith('Marketplace: expected amount does not match');
                });

                it('fails to edit a listing with a < -1 amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, -2, 1)
                    ).to.be.rejectedWith('Marketplace: amount must be greater than 0 or equal to -1 for no change');
                });

                it('fails to edit a listing with a zero amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 0, 1)
                    ).to.be.rejectedWith('Marketplace: amount must be greater than 0 or equal to -1 for no change');
                });

                it('fails to edit a listing with a zero price', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, 0, 2, 1)
                    ).to.be.rejectedWith('Marketplace: price must be greater than 0');
                });

                it('fails to edit a listing with a < -1 expected amount', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, -2)
                    ).to.be.rejectedWith('Marketplace: expected amount must be greater than or equal to 0, or -1 for no check');
                });

                it('fails to edit a listing where too many tokens have been transferred away', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 4);

                    await nftContract.connect(alice).safeTransferFrom(alice.address, bob.address, tokenId, 3, Buffer.from(""));

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 3, 4)
                    ).to.be.rejectedWith('Marketplace: not enough tokens to list');
                });
            });
            describe('delistToken', function () {
                it('delists a token', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).delistToken(nftContract, tokenId, listingId);

                    await expectNoListing(tokenId, listingId);
                });

                it('fails to delist a listing that does not exist', async function () {
                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);
                    await expect(
                        marketplace.connect(alice).delistToken(nftContract, tokenId, 1)
                    ).to.be.rejectedWith('Marketplace: can only delist own listings');
                });

                it('fails to delist a token not owned by the user', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await expect(
                        marketplace.connect(bob).delistToken(nftContract, tokenId, listingId)
                    ).to.be.rejectedWith('Marketplace: can only delist own listings');
                });

                it('fails to delist an already delisted listing', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).delistToken(nftContract, tokenId, listingId);

                    await expect(
                        marketplace.connect(alice).delistToken(nftContract, tokenId, listingId)
                    ).to.be.rejectedWith('Marketplace: can only delist own listings');
                });
            });

            describe('buyToken', function () {
                it('rejects native value on ERC-20 purchases', async function () {
                    // buyToken is non-payable, so the EVM rejects the value with no
                    // revert reason to match on.
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    // The types allow no value on a non-payable function, so
                    // it is added to the built transaction.
                    const buy = await marketplace.buyToken.populateTransaction(nftContract, tokenId, listingId, 1, price);
                    await expect(bob.sendTransaction({ ...buy, value: 1 })).to.be.rejected;

                    expect(
                        await hre.ethers.provider.getBalance(marketplace)
                    ).to.equal(0n);
                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(0);
                });

                it('fails to buy more copies than the listing offers', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price * 3);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 3, price)
                    ).to.be.revertedWith('Marketplace: not enough tokens to buy');

                    // The seller still holds everything, and the listing stands.
                    expect(await nftContract.balanceOf(alice.address, tokenId)).to.equal(5);
                    expect((await marketplace.getListing(nftContract, tokenId, listingId)).amount).to.equal(2);
                });

                it('buys a token', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await expectListing(tokenId, listingId, { price, amount: 1 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(price * 0.95);
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                });

                it('buys a token with creator fee', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2, fee: 1000, feeRecipient: charlie.address });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await expectListing(tokenId, listingId, { price, amount: 1 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(Math.ceil(price * 0.95 * 0.9));
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                    expect(await paymentToken.balanceOf(charlie.address)).to.equal(Math.floor(price * 0.95 * 0.1));
                });

                it('buys multiple tokens', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 3 });
                    const listingId = await listForAlice(tokenId, 3);

                    await fundBob(price * 2);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 2, price);

                    await expectListing(tokenId, listingId, { price, amount: 1 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(2);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(price * 2 * 0.95);
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 2 * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                });

                it('buys a token, leading to a delist', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await expectNoListing(tokenId, listingId);

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(price * 0.95);
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                });

                it('buys a token with a lower price than expected', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price + 1);

                    await expectListing(tokenId, listingId, { price, amount: 1 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(price * 0.95);
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                });

                it('buys a token from a listing that had the price decreased', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price - 1, 2, 2);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await expectListing(tokenId, listingId, { price: price - 1, amount: 1 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(Math.ceil((price - 1) * 0.95));
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(Math.floor((price - 1) * 0.05));
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(1);
                });

                it('buys a token even if some were transferred away', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 5);

                    await nftContract.connect(alice).safeTransferFrom(alice.address, charlie.address, tokenId, 3, Buffer.from(""));

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await expectListing(tokenId, listingId, { price, amount: 4 });

                    expect(await nftContract.balanceOf(bob.address, tokenId)).to.equal(1);
                    expect(await paymentToken.balanceOf(alice.address)).to.equal(price * 0.95);
                    expect(await paymentToken.balanceOf(deployer.address)).to.equal(price * 0.05);
                    expect(await paymentToken.balanceOf(bob.address)).to.equal(0);
                });

                it('fails to buy from a non-existing listing', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, 1, 1, price)
                    ).to.be.rejectedWith('Marketplace: cannot interact with a non-existent listing');
                });

                it('fails to buy zero tokens', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 0, price)
                    ).to.be.rejectedWith('Marketplace: _amount must be greater than 0');
                });

                it('fails to buy from a fully used listing', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await fundBob(price);

                    await marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.rejectedWith('Marketplace: cannot interact with a non-existent listing');
                });

                it('fails to buy from a delisted listing', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).delistToken(nftContract, tokenId, listingId);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.rejectedWith('Marketplace: cannot interact with a non-existent listing');
                });

                it('fails to buy from a listing that had the price increased', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 2, 1);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.rejectedWith('Marketplace: price too high');
                });

                it('fails to buy a token without having enough tokens', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await paymentToken.connect(bob).mint(price - 1);
                    await paymentToken.connect(bob).approve(marketplace, price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.revertedWithCustomError(paymentToken, 'ERC20InsufficientBalance');
                });

                it('fails to buy a token without approving enough tokens', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await paymentToken.connect(bob).mint(price);
                    await paymentToken.connect(bob).approve(marketplace, price - 1);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.rejectedWith('Marketplace: not enough allowance');
                });

                it('fails to buy a token with a higher than expected price', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price - 1)
                    ).to.be.rejectedWith('Marketplace: price too high');
                });

                it('fails to buy from an owned listing', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 2 });
                    const listingId = await listForAlice(tokenId, 2);

                    await fundBob(price);

                    await expect(
                        marketplace.connect(alice).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.rejectedWith('Marketplace: cannot buy from yourself');
                });

                it('fails to buy when too many tokens were transferred away', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 5);

                    await fundBob(price * 2);

                    await nftContract.connect(alice).safeTransferFrom(alice.address, charlie.address, tokenId, 4, Buffer.from(""));

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 2, price)
                    ).to.be.rejectedWith('Marketplace: seller does not have enough tokens');
                });

                it('fails to buy when all tokens were transferred away', async function () {
                    const tokenId = await mintStandardNft(alice, { amount: 5 });
                    const listingId = await listForAlice(tokenId, 5);

                    await fundBob(price * 2);

                    await nftContract.connect(alice).safeTransferFrom(alice.address, charlie.address, tokenId, 5, Buffer.from(""));

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 2, price)
                    ).to.be.rejectedWith('Marketplace: seller does not have enough tokens');
                });
            });

            describe('pause', function () {
                it('fails to list when the contract is paused', async function () {
                    await marketplace.pause();

                    const tokenId = await mintStandardNft(alice);
                    await nftContract.connect(alice).setApprovalForAll(marketplace, true);

                    await expect(
                        marketplace.connect(alice).listToken(nftContract, tokenId, paymentToken, price, 1)
                    ).to.be.revertedWithCustomError(marketplace, 'EnforcedPause');
                });

                it('fails to edit when the contract is paused', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.pause();

                    await expect(
                        marketplace.connect(alice).editListing(nftContract, tokenId, listingId, price + 1, 1, 1)
                    ).to.be.revertedWithCustomError(marketplace, 'EnforcedPause');
                });

                it('successfully delists when the contract is paused', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.pause();

                    await marketplace.connect(alice).delistToken(nftContract, tokenId, listingId);

                    await expectNoListing(tokenId, listingId);
                });

                it('fails to buy when the contract is paused', async function () {
                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await marketplace.pause();

                    await fundBob(price);

                    await expect(
                        marketplace.connect(bob).buyToken(nftContract, tokenId, listingId, 1, price)
                    ).to.be.revertedWithCustomError(marketplace, 'EnforcedPause');
                });

                it('successfully lists when the contract is unpaused', async function () {
                    await marketplace.pause();
                    await marketplace.unpause();

                    const tokenId = await mintStandardNft(alice);
                    const listingId = await listForAlice(tokenId, 1);

                    await expectListing(tokenId, listingId, { price, amount: 1 });
                });
            });
        })
    }
})
