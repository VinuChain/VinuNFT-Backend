import { expect } from "chai";
import hre from "hardhat";
import { ImageNFT, TextNFT } from "../typechain-types";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { BigNumberish } from "ethers";
import { encodeTextURI, parseMetadataURI, parseTextURI } from "./helpers";

describe("NFT", function () {
    describe("deployment", function () {
        it("deploys TextNFT", async function () {
            const TextNFT = await hre.ethers.getContractFactory("TextNFT");
            const textNFT = await TextNFT.deploy(
                "TextNFT",
                "ZNG",
                "text description",
                "text image uri",
                "text external link"
            );
            expect(await textNFT.name()).to.equal("TextNFT");
            expect(await textNFT.symbol()).to.equal("ZNG");
            expect(await textNFT.description()).to.equal("text description");
            expect(await textNFT.imageURI()).to.equal("text image uri");
            expect(await textNFT.externalLink()).to.equal("text external link");

            const contractURI = await textNFT.contractURI();

            const parsedContractURI = parseMetadataURI(contractURI);
            expect(parsedContractURI.name).to.equal("TextNFT");
            expect(parsedContractURI.description).to.equal("text description");
            expect(parsedContractURI.image).to.equal("text image uri");
            expect(parsedContractURI.external_link).to.equal("text external link");
        });

        it("escapes contract metadata JSON for user-controlled strings", async function () {
            const TextNFT = await hre.ethers.getContractFactory("TextNFT");
            const textNFT = await TextNFT.deploy(
                'Text "NFT" \\ snowman',
                "ZNG",
                "line one\nline two\tunicode: cafe",
                "ipfs://image\\path",
                "https://example.com/\"collection\""
            );

            const parsedContractURI = parseMetadataURI(await textNFT.contractURI());
            expect(parsedContractURI.name).to.equal('Text "NFT" \\ snowman');
            expect(parsedContractURI.description).to.equal("line one\nline two\tunicode: cafe");
            expect(parsedContractURI.image).to.equal("ipfs://image\\path");
            expect(parsedContractURI.external_link).to.equal('https://example.com/"collection"');
        });
    });
    for (const nftType of ["image", "text"]) {
        describe(`execution (${nftType})`, function () {
            // The revert strings are prefixed with the contract's own name.
            const label = nftType === "image" ? "ImageNFT" : "TextNFT";
            let nftContract: TextNFT | ImageNFT;
            let alice: HardhatEthersSigner;
            let bob: HardhatEthersSigner;

            beforeEach(async function () {
                [, alice, bob] = await hre.ethers.getSigners();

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
            });

            async function mintStandardNft(minter: HardhatEthersSigner,
                { amount = 1, feeRecipient = minter.address, fee = 0 }:
                    { amount?: BigNumberish, feeRecipient?: string, fee?: number } = {}
            ) {
                if (nftType === "image") {
                    await (nftContract as ImageNFT).connect(minter).mint(
                        "Hello Bob",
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

            describe("public accessors", function () {
                it("refuses to answer for a token that does not exist", async function () {
                    // Reading a nonexistent token must revert with a named
                    // reason rather than return an empty string, which a
                    // caller cannot tell from a token minted with no metadata.
                    await expect(nftContract.uri(1)).to.be.rejectedWith(
                        `${label}: uri query for nonexistent token`
                    );
                    await expect(nftContract.authorOf(1)).to.be.rejectedWith(
                        `${label}: author query for nonexistent token`
                    );
                });

                it("refuses to mint zero copies", async function () {
                    await expect(
                        mintStandardNft(alice, { amount: 0 })
                    ).to.be.rejectedWith(`${label}: amount cannot be zero`);
                    expect(await nftContract.lastTokenId()).to.equal(0);
                });

                it("declares the interfaces a marketplace dispatches on", async function () {
                    // Marketplace._handleFunds branches on ERC2981 and every
                    // transfer path assumes ERC1155: a false answer here would
                    // silently drop every creator royalty.
                    expect(await nftContract.supportsInterface("0xd9b67a26")).to.equal(true, "ERC1155");
                    expect(await nftContract.supportsInterface("0x2a55205a")).to.equal(true, "ERC2981");
                    expect(await nftContract.supportsInterface("0x01ffc9a7")).to.equal(true, "ERC165");
                    expect(await nftContract.supportsInterface("0xdeadbeef")).to.equal(false, "unknown");
                });

                if (nftType === "text") {
                    it("returns the name and description stored at mint", async function () {
                        const tokenId = await mintStandardNft(alice);
                        const textNft = nftContract as TextNFT;
                        expect(await textNft.nameOf(tokenId)).to.equal("Text Test");
                        expect(await textNft.descriptionOf(tokenId)).to.equal("Text Description");
                    });

                    it("refuses a name or description query for a nonexistent token", async function () {
                        const textNft = nftContract as TextNFT;
                        await expect(textNft.nameOf(1)).to.be.rejectedWith(
                            "TextNFT: name query for nonexistent token"
                        );
                        await expect(textNft.descriptionOf(1)).to.be.rejectedWith(
                            "TextNFT: description query for nonexistent token"
                        );
                    });
                }
            });

            describe("mint", function () {
                it('mints a token', async function () {
                    await mintStandardNft(alice, { amount: 1, feeRecipient: bob.address, fee: 1000 });

                    expect(await nftContract["totalSupply()"]()).to.equal(1);
                    expect(await nftContract.lastTokenId()).to.equal(1);

                    if (nftType === "image") {
                        const uri = await (nftContract as ImageNFT).uri(1);
                        expect(uri).to.equal("Hello Bob");
                    } else {
                        const textURI = await (nftContract as TextNFT).textURI(1);
                        const parsedText = parseTextURI(textURI);
                        expect(parsedText).to.equal("Hello Bob");
                    }

                    const author = await nftContract.authorOf(1);
                    expect(author).to.equal(alice.address);

                    const royaltyInfo = await nftContract.royaltyInfo(1, 10000);
                    expect(royaltyInfo[0]).to.equal(bob.address);
                    expect(royaltyInfo[1]).to.equal(1000);
                });

                if (nftType === "text") {
                    it("escapes token metadata JSON for UTF-8 and control characters", async function () {
                        const textNFT = nftContract as TextNFT;
                        const text = "Hello \"Bob\" \\ cafe\nsecond line";

                        await textNFT.connect(alice).mint(
                            encodeTextURI(text),
                            'Story "One" \\ cafe',
                            "Description with newline\nand tab\tcharacters",
                            1,
                            0,
                            alice.address,
                            Buffer.from("")
                        );

                        const parsedURI = parseMetadataURI(await textNFT.uri(1));
                        expect(parsedURI.name).to.equal('Story "One" \\ cafe');
                        expect(parsedURI.description).to.equal("Description with newline\nand tab\tcharacters");
                        expect(parsedURI.text_uri).to.equal(encodeTextURI(text));
                    });
                }
            })

            describe("burn", function () {
                it('burns a token', async function () {
                    await mintStandardNft(alice, { amount: 10, feeRecipient: bob.address, fee: 1000 });

                    await nftContract.connect(alice).burn(alice.address, 1, 1);

                    expect(await nftContract["totalSupply()"]()).to.equal(9);
                    expect(await nftContract.lastTokenId()).to.equal(1);

                    if (nftType === "image") {
                        const uri = await (nftContract as ImageNFT).uri(1);
                        expect(uri).to.equal("Hello Bob");
                    } else {
                        const textURI = await (nftContract as TextNFT).textURI(1);
                        const parsedText = parseTextURI(textURI);
                        expect(parsedText).to.equal("Hello Bob");
                    }

                    const royaltyInfo = await nftContract.royaltyInfo(1, 10000);
                    expect(royaltyInfo[0]).to.equal(bob.address);
                    expect(royaltyInfo[1]).to.equal(1000);
                });

                it('burns for someone else with approval', async function () {
                    await mintStandardNft(alice, { amount: 10, feeRecipient: bob.address, fee: 1000 });

                    await nftContract.connect(alice).setApprovalForAll(bob.address, true);
                    await nftContract.connect(bob).burn(alice.address, 1, 1);

                    expect(await nftContract.balanceOf(alice.address, 1)).to.equal(9);
                    expect(await nftContract["totalSupply()"]()).to.equal(9);
                });

                it('burns all tokens', async function () {
                    await mintStandardNft(alice, { amount: 10, feeRecipient: bob.address, fee: 1000 });

                    await nftContract.connect(alice).burn(alice.address, 1, 10);

                    expect(await nftContract["totalSupply()"]()).to.equal(0);
                    expect(await nftContract.lastTokenId()).to.equal(1);

                    if (nftType === "image") {
                        await expect(
                            (nftContract as ImageNFT).uri(1)
                        ).to.be.rejectedWith("ImageNFT: uri query for nonexistent token");
                    } else {
                        await expect(
                            (nftContract as TextNFT).textURI(1)
                        ).to.be.rejectedWith("TextNFT: textURI query for nonexistent token");
                    }

                    const royaltyInfo = await nftContract.royaltyInfo(1, 10000);
                    expect(royaltyInfo[0]).to.equal(hre.ethers.ZeroAddress);
                    expect(royaltyInfo[1]).to.equal(0);
                });

                it('fails to burn more tokens than the user has', async function () {
                    await mintStandardNft(alice, { amount: 10, feeRecipient: bob.address, fee: 1000 });

                    await nftContract.connect(alice).safeTransferFrom(alice.address, bob.address, 1, 1, Buffer.from(""));

                    await expect(
                        nftContract.connect(alice).burn(alice.address, 1, 10)
                    ).to.be.reverted;
                });

                it('fails to burn for someone else without approval', async function () {
                    await mintStandardNft(alice, { amount: 10, feeRecipient: bob.address, fee: 1000 });

                    await expect(
                        nftContract.connect(bob).burn(alice.address, 1, 1)
                    ).to.be.rejectedWith(`${label}: caller is not owner nor approved`);
                });
            })
        })
    }
})
