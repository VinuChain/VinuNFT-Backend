import hre from "hardhat";

import record from "../deployments/vinuchain-207.json";

/**
 * What a deployment of this generation would cost, against a real chain,
 * without spending anything.
 *
 * This is the deployment rehearsal that a funded key is NOT needed for. It
 * drives the same contract factories the deploy scripts drive, with the same
 * constructor arguments read from the same environment variables, and asks the
 * live node to estimate the gas. What it cannot rehearse is signing and
 * broadcasting; those need the funded key that remains a blocker.
 *
 *   npx hardhat run scripts/estimate_deployment.ts --network vinuchainTestnet
 *
 * `eth_estimateGas` is answered for a `from` with zero balance on both
 * VinuChain networks, so no funding is required to obtain the figures below.
 */

// A string's length changes its deployment gas, so an unset TextNFT variable
// falls back to the value the live TextNFT was built with.
const textArgs = () =>
    [
        "TEXT_NFT_NAME",
        "TEXT_NFT_SYMBOL",
        "TEXT_NFT_DESCRIPTION",
        "TEXT_NFT_IMAGE_URI",
        "TEXT_NFT_EXTERNAL_LINK",
    ].map((name, i) => process.env[name] || record.contracts.text.constructorArgs[i]);

// Any non-zero address: estimating needs no balance, and an address argument has
// a fixed width, so which one it is moves the gas by about 200 at most.
const PLACEHOLDER_ADDRESS = "0x000000000000000000000000000000000000dEaD";

// COMMISSION_ACCOUNT ships in .env.example as the zero address, a placeholder
// for a decision nobody has made yet. The Marketplace constructor rejects zero,
// so passing it on would revert estimateGas and take the whole read-only
// estimate down. Substituting a placeholder is right HERE and wrong in
// scripts/deploy_marketplace.ts, which must keep refusing a zero commission
// account rather than quietly deploying with a different one.
const commissionAccount = () => {
    const configured = process.env.COMMISSION_ACCOUNT;
    return configured && !/^0x0+$/i.test(configured)
        ? configured
        : PLACEHOLDER_ADDRESS;
};

export async function main() {
    const { ethers } = hre;
    const net = await ethers.provider.getNetwork();
    const fee = await ethers.provider.getFeeData();
    const gasPrice = fee.gasPrice ?? 0n;

    // A key is not required to run this, and none is written anywhere. If one
    // IS configured, report only the address it derives — never the key.
    const signers = await ethers.getSigners();
    const deployer = signers[0]?.address ?? null;

    console.log(`network        chainId ${net.chainId}`);
    console.log(`gasPrice       ${gasPrice} wei (${ethers.formatUnits(gasPrice, "gwei")} gwei)`);
    console.log(`maxFeePerGas   ${fee.maxFeePerGas ?? "n/a"} wei`);
    console.log(
        deployer
            ? `deployer       ${deployer} (from DEPLOYER_PRIVATE_KEY)`
            : "deployer       none — set DEPLOYER_PRIVATE_KEY to see the address it derives"
    );
    if (deployer) {
        console.log(`balance        ${ethers.formatEther(await ethers.provider.getBalance(deployer))} VC`);
    }

    const factories: [string, string[]][] = [
        ["ImageNFT", []],
        ["TextNFT", textArgs()],
        ["Marketplace", [commissionAccount()]],
    ];

    let total = 0n;
    for (const [name, args] of factories) {
        const factory = await ethers.getContractFactory(name);
        const tx = await factory.getDeployTransaction(...args);
        // Marketplace's Ownable(msg.sender) reverts for the zero address, so
        // `from` is always supplied — the deployer if one is configured, an
        // arbitrary zero-balance address otherwise.
        const gas = await ethers.provider.estimateGas({
            ...tx,
            from: deployer ?? PLACEHOLDER_ADDRESS,
        });
        total += gas;
        console.log(`${name.padEnd(14)} gas ${gas}  ~${ethers.formatEther(gas * gasPrice)} VC`);
    }

    const atGasPrice = total * gasPrice;
    const atMaxFee = total * (fee.maxFeePerGas ?? gasPrice);
    console.log(`TOTAL          gas ${total}`);
    console.log(`               ${ethers.formatEther(atGasPrice)} VC at the current gasPrice`);
    console.log(`               ${ethers.formatEther(atMaxFee)} VC at the current maxFeePerGas — fund at least this`);
    return { chainId: net.chainId, gas: total, atGasPrice, atMaxFee };
}

if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
