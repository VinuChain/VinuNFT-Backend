import { Interface, toBeHex, toUtf8String, zeroPadValue } from "ethers";
import { network } from "hardhat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compile, compileDeployed, Compiled, CONTRACTS, ContractName, RECORD } from "./deployed";

/**
 * One list of behaviours, run two ways: offline on the Hardhat network against
 * the compiled verified sources, and weekly on chain 207 against the live code.
 * Each scenario is a single eth_call with state overrides, so nothing is ever
 * sent, signed or stored. Settings and counters that change with use are
 * overridden, and the rest relies on ids and addresses nobody uses, so outcomes
 * stay the same as the live contracts are used. The live values of overridden
 * slots are therefore not checked here.
 */

type Send = (method: string, params: unknown[]) => Promise<any>;

const address = (n: number) => zeroPadValue(toBeHex(0xace000 + n), 20);
const ACTORS = { runner: address(1), owner: address(2), seller: address(3), buyer: address(4), commission: address(5), creator: address(6) };
type ActorName = keyof typeof ACTORS;
const TOKEN = address(9);

const TARGETS = { ...Object.fromEntries(CONTRACTS.map((name) => [name, RECORD[name].address])), Token: TOKEN } as Record<
    ContractName | "Token",
    string
>;

// Far above any live id, so a scenario's tokens never exist on chain already.
const FIRST_ID = 1_000_001n;
const PRICE = 1_000n;
const WEEK = 7n * 24n * 60n * 60n;

type Step = [actor: ActorName, target: keyof typeof TARGETS, signature: string, ...args: unknown[]];
type Values = Record<string, bigint | string | boolean>;
type Scenario = {
    name: string;
    storage?: Partial<Record<ContractName, Values>>;
    steps: Step[];
    /** One expected outcome per step. */
    expected: string[];
};

const MARKET: Values = {
    _paused: false,
    _owner: ACTORS.owner,
    platformFeePercentage: 500n, // also the constructor's value, which transactions.test.ts checks
    commissionAccount: ACTORS.commission,
    lock: 0n,
    newPlatformFeePercentage: 0n,
};
const TEXT: Values = { _numTokenIds: FIRST_ID - 1n, _totalSupplyAll: 100n };
const IMAGE: Values = { lastTokenId: FIRST_ID - 1n, _totalSupplyAll: 11n };

/**
 * Constructor-set values that MARKET does not override. Offline runs place
 * runtime code only, so they need them; chain 207 runs on its own.
 */
const CONSTRUCTED: Partial<Record<ContractName, Values>> = {
    Marketplace: { MAX_AMOUNT: 2n ** 255n - 1n, _status: 1n },
};

const mintText = (title: string, amount = 10n): Step => [
    "seller", "TextNFT", "mint(string,string,string,uint256,uint96,address,bytes)",
    "ipfs://text", title, "about", amount, 1000n, ACTORS.creator, "0x",
];
const approve = (approved: boolean): Step => ["seller", "TextNFT", "setApprovalForAll(address,bool)", TARGETS.Marketplace, approved];
const listToken = (price = PRICE, amount = 10n): Step => [
    "seller", "Marketplace", "listToken(address,uint256,address,uint256,uint256)", TARGETS.TextNFT, FIRST_ID, TOKEN, price, amount,
];
const list: Step[] = [approve(true), listToken()];
const fund: Step[] = [
    ["buyer", "Token", "mint(uint256)", 1_000_000n],
    ["buyer", "Token", "approve(address,uint256)", TARGETS.Marketplace, 1_000_000n],
];
const buy = (amount: bigint, price = PRICE, actor: ActorName = "buyer"): Step => [
    actor, "Marketplace", "buyToken(address,uint256,uint256,uint256,uint256)", TARGETS.TextNFT, FIRST_ID, 0n, amount, price,
];
const edit = (price: bigint, amount: bigint, expected: bigint, actor: ActorName = "seller"): Step => [
    actor, "Marketplace", "editListing(address,uint256,uint256,uint256,int256,int256)", TARGETS.TextNFT, FIRST_ID, 0n, price, amount, expected,
];
const delist = (actor: ActorName): Step => [actor, "Marketplace", "delistToken(address,uint256,uint256)", TARGETS.TextNFT, FIRST_ID, 0n];
const listing: Step = ["buyer", "Marketplace", "getListing(address,uint256,uint256)", TARGETS.TextNFT, FIRST_ID, 0n];
// The frontend's NFT page reads listings(nft, id, i) for every i below listingCount(nft, id).
const listingCount: Step = ["runner", "Marketplace", "listingCount(address,uint256)", TARGETS.TextNFT, FIRST_ID];
const listingAt = (i: bigint): Step => ["runner", "Marketplace", "listings(address,uint256,uint256)", TARGETS.TextNFT, FIRST_ID, i];
const paid = (actor: ActorName): Step => ["runner", "Token", "balanceOf(address)", ACTORS[actor]];
const held = (actor: ActorName): Step => ["runner", "TextNFT", "balanceOf(address,uint256)", ACTORS[actor], FIRST_ID];
const listed = (price: bigint, seller: string, amount: bigint) => `${TOKEN},${price},${seller},${amount}`.toLowerCase();
const NONE = "0x0000000000000000000000000000000000000000";
const UNLISTED = `${NONE},0,${NONE},0`;
const revert = (reason = "") => `revert: ${reason}`;
const NOT_APPROVED = "Marketplace: Marketplace contract is not approved";
const NOT_ENOUGH = "Marketplace: not enough tokens to list";
const ZERO_PRICE = "Marketplace: price must be greater than 0";
const BAD_EDIT_AMOUNT = "Marketplace: amount must be greater than 0 or equal to -1 for no change";

const uri = (title: string) =>
    `{ "name": "${title.replace(/"/g, '\\"')}", "description" : "about", "text_uri" : "ipfs://text"}`;
const INVALID_UTF8 = revert("StringUtils: not a valid UTF-8 string");
const titles: [title: string, expected: string][] = [
    ["plain", uri("plain")],
    ['a "quoted" title', uri('a "quoted" title')],
    ["", uri("")],
    // Multi-byte characters are kept when an ASCII character ends the title...
    ["é, 日本, 🎨.", uri("é, 日本, 🎨.")],
    // ...and uri() reverts when one of them ends it.
    ["café", INVALID_UTF8],
    ["日本", INVALID_UTF8],
    ["art 🎨", INVALID_UTF8],
];

export const SCENARIOS: Scenario[] = [
    {
        name: "Marketplace getters and the commission setter",
        storage: { Marketplace: MARKET },
        steps: [
            ["runner", "Marketplace", "MAX_PLATFORM_FEE_PERCENTAGE() view returns (uint16)"],
            ["runner", "Marketplace", "MAX_AMOUNT() view returns (int256)"],
            ["runner", "Marketplace", "PLATFORM_FEE_TIMELOCK()"],
            ["runner", "Marketplace", "platformFeePercentage()"],
            ["owner", "Marketplace", "setCommissionAccount(address)", ACTORS.creator],
            ["runner", "Marketplace", "commissionAccount()"],
            ["owner", "Marketplace", "setCommissionAccount(address)", NONE],
            ["runner", "Marketplace", "commissionAccount()"],
        ],
        expected: [revert(), revert(), `${WEEK}`, "500", "", ACTORS.creator, "", NONE],
    },
    {
        name: "fee decrease applies at once; an increase is requested and locked for 7 days",
        storage: { Marketplace: MARKET },
        steps: [
            ["owner", "Marketplace", "applyPlatformFeePercentageIncrease()"],
            ["owner", "Marketplace", "decreasePlatformFeePercentage(uint16)", 500n],
            ["owner", "Marketplace", "decreasePlatformFeePercentage(uint16)", 400n],
            ["runner", "Marketplace", "platformFeePercentage()"],
            ["owner", "Marketplace", "requestPlatformFeePercentageIncrease(uint16)", 400n],
            ["owner", "Marketplace", "requestPlatformFeePercentageIncrease(uint16)", 450n],
            ["runner", "Marketplace", "platformFeePercentage()"],
            ["runner", "Marketplace", "newPlatformFeePercentage()"],
            ["runner", "Marketplace", "lock()"],
            ["owner", "Marketplace", "applyPlatformFeePercentageIncrease()"],
        ],
        expected: [
            revert("NFTCommissions: platform fee percentage increase must be first requested"),
            revert("NFTCommissions: _lowerFeePercentage must be lower than the current platform fee percentage"),
            "", "400",
            revert("NFTCommissions: _higherFeePercentage must be higher than the current platform fee percentage"),
            "", "400", "450", `now + ${WEEK}`,
            revert("NFTCommissions: platform fee percentage increase is locked"),
        ],
    },
    {
        name: "a requested fee increase applies once its lock has passed",
        storage: { Marketplace: { ...MARKET, lock: 1n, newPlatformFeePercentage: 600n } },
        steps: [
            ["owner", "Marketplace", "applyPlatformFeePercentageIncrease()"],
            ["runner", "Marketplace", "platformFeePercentage()"],
            ["runner", "Marketplace", "newPlatformFeePercentage()"],
            ["owner", "Marketplace", "applyPlatformFeePercentageIncrease()"],
        ],
        expected: ["", "600", "0", revert("NFTCommissions: platform fee percentage increase must be first requested")],
    },
    {
        name: "fee functions are owner-only",
        storage: { Marketplace: MARKET },
        steps: [
            ["seller", "Marketplace", "decreasePlatformFeePercentage(uint16)", 400n],
            ["seller", "Marketplace", "requestPlatformFeePercentageIncrease(uint16)", 600n],
            ["seller", "Marketplace", "applyPlatformFeePercentageIncrease()"],
            ["seller", "Marketplace", "setCommissionAccount(address)", ACTORS.seller],
        ],
        expected: Array(4).fill(revert(`OwnableUnauthorizedAccount(${ACTORS.seller})`)),
    },
    {
        name: "list, edit, partial fill, delist",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [
            mintText("plain"), ...list, listing,
            edit(2_000n, 8n, 9n), edit(2_000n, 8n, 10n), listing, edit(3_000n, -1n, -1n), listing,
            ...fund, buy(3n, 2_999n), buy(9n, 3_000n), buy(3n, 3_000n), listing, held("seller"), held("buyer"),
            paid("commission"), paid("creator"), paid("seller"),
            delist("buyer"), delist("seller"), listing, buy(1n, 3_000n),
        ],
        expected: [
            `${FIRST_ID}`, "", "", listed(PRICE, ACTORS.seller, 10n),
            revert("Marketplace: expected amount does not match"), "", listed(2_000n, ACTORS.seller, 8n), "", listed(3_000n, ACTORS.seller, 8n),
            "", "true", revert("Marketplace: price too high"), revert("Marketplace: not enough tokens to buy"), "",
            listed(3_000n, ACTORS.seller, 5n), "7", "3",
            // 9,000 paid: 5% fee, then a 10% royalty on the remainder.
            "450", "855", "7695",
            revert("Marketplace: can only delist own listings"), "", UNLISTED,
            revert("Marketplace: cannot interact with a non-existent listing"),
        ],
    },
    {
        name: "a full fill removes the listing",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [mintText("plain"), ...list, ...fund, buy(4n), buy(6n), listing, held("seller"), held("buyer")],
        expected: [`${FIRST_ID}`, "", "", "", "true", "", "", UNLISTED, "0", "10"],
    },
    {
        name: "buying checks the amount, the buyer, the allowance and the seller's balance",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [
            mintText("plain"), ...list, buy(0n), buy(1n, PRICE, "seller"), buy(1n), ...fund,
            ["seller", "TextNFT", "burn(address,uint256,uint256)", ACTORS.seller, FIRST_ID, 8n],
            buy(3n), listing, buy(2n), listing, held("buyer"),
        ],
        expected: [
            `${FIRST_ID}`, "", "", revert("Marketplace: _amount must be greater than 0"), revert("Marketplace: cannot buy from yourself"),
            revert("Marketplace: not enough allowance"), "", "true", "",
            revert("Marketplace: seller does not have enough tokens"), listed(PRICE, ACTORS.seller, 10n), "", listed(PRICE, ACTORS.seller, 8n), "2",
        ],
    },
    {
        name: "listing ids count up, and a delisted id is never reused",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [
            mintText("plain"), approve(true), listingCount, listToken(PRICE, 10n), listToken(2_000n, 4n), listingCount,
            delist("seller"), listingCount, listToken(3_000n, 1n), listingCount, listingAt(0n), listingAt(1n), listingAt(2n), listingAt(3n),
        ],
        expected: [
            `${FIRST_ID}`, "", "0", "", "", "2",
            "", "2", "", "3", UNLISTED, listed(2_000n, ACTORS.seller, 4n), listed(3_000n, ACTORS.seller, 1n), UNLISTED,
        ],
    },
    {
        name: "listing and editing check the caller, approval, balance, amount and price",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [
            mintText("plain"), listToken(), approve(true),
            listToken(PRICE, 11n), listToken(PRICE, 0n), listToken(0n), listToken(),
            edit(PRICE, 5n, -1n, "buyer"), edit(PRICE, 11n, -1n), edit(PRICE, 0n, -1n), edit(PRICE, -2n, -1n), edit(0n, 5n, -1n), edit(PRICE, 5n, -2n),
            approve(false), edit(PRICE, 5n, -1n), listing,
        ],
        expected: [
            `${FIRST_ID}`, revert(NOT_APPROVED), "",
            revert(NOT_ENOUGH), revert("Marketplace: amount must be greater than 0"), revert(ZERO_PRICE), "",
            revert("Marketplace: can only edit own listings"), revert(NOT_ENOUGH), revert(BAD_EDIT_AMOUNT), revert(BAD_EDIT_AMOUNT), revert(ZERO_PRICE),
            revert("Marketplace: expected amount must be greater than or equal to 0, or -1 for no check"),
            "", revert(NOT_APPROVED), listed(PRICE, ACTORS.seller, 10n),
        ],
    },
    {
        name: "a pause stops listing, editing and buying; sellers can still delist",
        storage: { Marketplace: MARKET, TextNFT: TEXT },
        steps: [
            mintText("plain"), ...list, ...fund, ["owner", "Marketplace", "pause()"],
            listToken(), edit(PRICE, 5n, -1n), buy(1n), delist("seller"), listing,
            ["owner", "Marketplace", "unpause()"], listToken(), listingCount,
        ],
        expected: [
            `${FIRST_ID}`, "", "", "", "true", "",
            revert("EnforcedPause()"), revert("EnforcedPause()"), revert("EnforcedPause()"), "", UNLISTED,
            "", "", "2",
        ],
    },
    {
        name: "TextNFT: both totalSupply overloads",
        storage: { TextNFT: TEXT },
        steps: [
            ["runner", "TextNFT", "totalSupply()"], ["runner", "TextNFT", "totalSupply(uint256)", FIRST_ID],
            mintText("plain"),
            ["runner", "TextNFT", "totalSupply()"], ["runner", "TextNFT", "totalSupply(uint256)", FIRST_ID],
            ["seller", "TextNFT", "burn(address,uint256,uint256)", ACTORS.seller, FIRST_ID, 4n],
            ["runner", "TextNFT", "totalSupply()"], ["runner", "TextNFT", "totalSupply(uint256)", FIRST_ID],
        ],
        expected: ["100", "0", `${FIRST_ID}`, "110", "10", "", "106", "6"],
    },
    {
        name: "ImageNFT: both totalSupply overloads and uri()",
        storage: { ImageNFT: IMAGE },
        steps: [
            ["seller", "ImageNFT", "mint(string,uint256,uint96,address,bytes)", "ipfs://é", 10n, 1000n, ACTORS.creator, "0x"],
            ["runner", "ImageNFT", "totalSupply()"], ["runner", "ImageNFT", "totalSupply(uint256)", FIRST_ID],
            ["runner", "ImageNFT", "uri(uint256)", FIRST_ID], ["runner", "ImageNFT", "uri(uint256)", FIRST_ID + 1n],
        ],
        expected: [`${FIRST_ID}`, "21", "10", "ipfs://é", revert("ImageNFT: uri query for nonexistent token")],
    },
    {
        name: "TextNFT: uri() for titles with quotes and multi-byte characters",
        storage: { TextNFT: TEXT },
        steps: titles.flatMap(([title], i): Step[] => [mintText(title), ["runner", "TextNFT", "uri(uint256)", FIRST_ID + BigInt(i)]]),
        expected: titles.flatMap(([, expected], i) => [`${FIRST_ID + BigInt(i)}`, expected]),
    },
];

/** Encodes named state variables into slot overrides, refusing to clear a neighbour in a shared slot by accident. */
function slotOverrides({ layout }: Compiled, values: Values): Record<string, string> {
    const words: Record<string, bigint> = {};
    for (const label of Object.keys(values)) {
        const variable = layout.storage.find((v) => v.label === label);
        if (!variable) throw new Error(`no state variable ${label}`);
        const missing = layout.storage.filter((v) => v.slot === variable.slot && !(v.label in values));
        if (missing.length > 0) throw new Error(`${label} shares its slot with ${missing.map((v) => v.label).join(", ")}`);
        const word = BigInt(values[label]) << BigInt(variable.offset * 8);
        words[variable.slot] = (words[variable.slot] ?? 0n) | word;
    }
    return Object.fromEntries(
        Object.entries(words).map(([slot, word]) => [toBeHex(BigInt(slot), 32), toBeHex(word, 32)])
    );
}

let probe: Promise<Record<string, Compiled>> | undefined;
const source = (path: string) => readFileSync(join(__dirname, path), "utf8");
const compileProbe = () => (probe ??= compile({ "Probe.sol": source("Probe.sol"), "MockERC20.sol": source("../../contracts/test/MockERC20.sol") }));

const ERRORS = new Interface(["error Error(string)", "error OwnableUnauthorizedAccount(address)", "error EnforcedPause()"]);

function describeRevert(data: string): string {
    if (data === "0x") return revert();
    const error = ERRORS.parseError(data);
    if (!error) return revert(data);
    const args = error.args.map((arg) => String(arg).toLowerCase()).join(",");
    return revert(error.name === "Error" ? error.args[0] : `${error.name}(${args})`);
}

/** Runs one scenario in one eth_call: offline on `code`, or without it on the chain's own code. */
export async function runScenario(send: Send, scenario: Scenario, block: string, code?: Record<ContractName, string>): Promise<string[]> {
    const contracts = await compileDeployed();
    const { Actor, MockERC20: Token } = await compileProbe();
    const interfaces = { ...Object.fromEntries(CONTRACTS.map((n) => [n, new Interface(contracts[n].abi)])), Token: new Interface(Token.abi) } as Record<string, Interface>;

    const overrides: Record<string, { code?: string; stateDiff?: Record<string, string> }> = { [TOKEN]: { code: Token.runtime } };
    for (const actor of Object.values(ACTORS)) overrides[actor] = { code: Actor.runtime };
    for (const name of CONTRACTS) {
        const values = { ...(code && CONSTRUCTED[name]), ...scenario.storage?.[name] };
        const stateDiff = slotOverrides(contracts[name], values);
        overrides[TARGETS[name]] = { ...(code && { code: code[name] }), stateDiff };
    }

    const functions = scenario.steps.map(([, target, signature]) => {
        // A getter the deployed ABI does not have is given with its full declaration.
        const fragment = signature.includes(" ") ? new Interface([`function ${signature}`]) : interfaces[target];
        return { iface: fragment, fn: fragment.getFunction(signature.split(" ")[0])! };
    });
    const actor = new Interface(Actor.abi);
    const data = actor.encodeFunctionData("run", [
        scenario.steps.map(([who, target, , ...args], i) => [ACTORS[who], TARGETS[target], functions[i].iface.encodeFunctionData(functions[i].fn, args)]),
    ]);
    const raw = await send("eth_call", [{ from: ACTORS.runner, to: ACTORS.runner, data, gas: toBeHex(16_000_000) }, block, overrides]);
    const [timestamp, results] = actor.decodeFunctionResult("run", raw);

    return scenario.steps.map(([, , signature], i) => {
        const [ok, returned] = results[i];
        if (!ok) return describeRevert(returned);
        const values = functions[i].iface.decodeFunctionResult(functions[i].fn, returned);
        if (signature === "lock()") return values[0] === 0n ? "0" : `now + ${values[0] - timestamp}`;
        const text = values.join(","); // every return value, or "" for none
        const json = "data:application/json;base64,";
        if (text.startsWith(json)) return toUtf8String(Buffer.from(text.slice(json.length), "base64"));
        return text.startsWith("0x") ? text.toLowerCase() : text;
    });
}

/** Runs one scenario on the Hardhat network, against the compiled verified sources. */
export async function runOffline(scenario: Scenario): Promise<string[]> {
    const contracts = await compileDeployed();
    const code = Object.fromEntries(CONTRACTS.map((name) => [name, contracts[name].runtime])) as Record<ContractName, string>;
    return runScenario((method, params) => network.provider.send(method, params), scenario, "latest", code);
}
