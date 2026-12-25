# Explorer verification of the deployed ImageNFT

ImageNFT at `0xDE63a95387b89679869591351f5bFD897Dc87DFB` (chain 207) has been a
**full match** on [VinuExplorer](https://mainnet.vinuexplorer.org/address/0xDE63a95387b89679869591351f5bFD897Dc87DFB?tab=contract)
since 2026-12-25. Before that it was a partial match: the executable code was
equal and only the metadata hash differed.

## Compilation unit

The contract was compiled from this repository's commit
[`53e2fbcbc2dd00fb43dbe8904edbdcbfedab5703`](https://github.com/VinuChain/VinuNFT-Backend/tree/53e2fbcbc2dd00fb43dbe8904edbdcbfedab5703)
(2024-08-21) with `@openzeppelin/contracts` 5.0.2, the version that commit's
`yarn.lock` pins.

The metadata hash covers the exact bytes of every source, line endings included.
That commit stores its files with mixed line endings:

| Source | Line endings | keccak256 |
|---|---|---|
| `contracts/ImageNFT.sol` | LF | `0x9e673b7298a96beb2bd2feb5a81904f541cd28282c0128ccd53443bf67c321b0` |
| `contracts/MetadataUtils.sol` | CRLF | `0xc89edaac5c0c4b17f532d38e84d0bcc5b38f5e3d551dcbc14410285c9a06aeb0` |
| `contracts/StringUtils.sol` | CRLF | `0x0ca124c680ebb5e50225c54980b996ebd7bed08078701957d9aac6dfdb444b6f` |
| 18 files from `@openzeppelin/contracts` 5.0.2 | LF | as published |

The earlier submission had `ImageNFT.sol` with CRLF, which is why it matched only
partially. Read the files from the git objects, as below. A checkout with
`core.autocrlf` on rewrites the line endings and changes the hash.

## Settings

| Setting | Value |
|---|---|
| Compiler | `v0.8.24+commit.e11b9ed9` |
| Optimizer | enabled, 200 runs |
| EVM version | `paris` |
| Metadata hash | `ipfs` (the default) |
| Libraries, remappings, constructor arguments | none |

## Rebuild it

Run this from the repository root after `yarn install --frozen-lockfile`. It
writes the standard JSON input to `imagenft-standard-input.json`:

```bash
node <<'EOF'
const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const blob = (path) => execFileSync("git", ["cat-file", "blob", `53e2fbcbc2dd00fb43dbe8904edbdcbfedab5703:${path}`]).toString();
const sources = {};
const add = (path) => {
  if (sources[path]) return;
  const content = path.startsWith("@") ? readFileSync(`node_modules/${path}`, "utf8") : blob(path);
  sources[path] = { content };
  for (const [, target] of content.matchAll(/^import\s[^;]*?["']([^"']+)["'];/gm))
    add(target.startsWith(".") ? new URL(target, `file:///${path}`).pathname.slice(1) : target);
};
add("contracts/ImageNFT.sol");
const sorted = Object.fromEntries(Object.keys(sources).sort().map((path) => [path, sources[path]]));
writeFileSync("imagenft-standard-input.json", JSON.stringify({
  language: "Solidity",
  sources: sorted,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "paris",
    outputSelection: { "*": { "*": ["abi", "metadata", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
}));
console.log(Object.keys(sorted).length, "sources");
EOF
```

It prints `21 sources`, and the file's SHA-256 is
`ed41ae57409e024bc56388f4490540a2e6e941a1f926a3ffa0968101d23e1a09`. Compile it
with solc 0.8.24 and hash the runtime code:

```bash
solc --standard-json < imagenft-standard-input.json > imagenft-output.json
node -e 'const { keccak256 } = require("ethers"); const c = require("./imagenft-output.json").contracts["contracts/ImageNFT.sol"].ImageNFT; console.log(keccak256("0x" + c.evm.deployedBytecode.object))'
```

Delete both files when you are done with them, including any resubmission below;
they are not ignored by git:

```bash
rm imagenft-standard-input.json imagenft-output.json
```

| Check | Result |
|---|---|
| keccak256 of the local runtime, metadata included (6,906 bytes) | `0x3810bf037782bb21e620f96c3e9eddde3391ca11d3709ca7329eb1137a4ad2c0` |
| keccak256 of `eth_getCode` at `latest` on chain 207, 2026-12-25 | the same; the bytes are equal |
| `runtimeCodeHash` in [`deployments/vinuchain-207.json`](../deployments/vinuchain-207.json) | the same |
| Local creation code against the input of creation transaction `0xbbeabd40707be0edfd52da535599ff4abf94e655e9bd846eb12c979f8f5158e4` | equal, 7,362 bytes |

## Attempts

Each attempt used the settings and OpenZeppelin files above, with
`MetadataUtils.sol` and `StringUtils.sol` in CRLF.

| `ImageNFT.sol` | Runtime keccak256 | Against the chain |
|---|---|---|
| The explorer's earlier copy (the text at `53e2fbc`, in CRLF) | `0x364c8bc6e8da84a42202db6cd19f6232e0417e65417320c29c025d4d7c2ba171` | only the metadata hash differs |
| Commit `1a3f56e`, LF | `0xedd69b3d53b88abe7cac743bcb2bc42b6537534cc5d03c7314e35d2089886143` | executable code differs |
| Commit `1a3f56e`, CRLF | `0x20dc95d98ca8f9c8141498f9414917d641cd87cebdd3b9781e5456d9666942f0` | executable code differs |
| Commit `53e2fbc`, LF, as committed | `0x3810bf037782bb21e620f96c3e9eddde3391ca11d3709ca7329eb1137a4ad2c0` | equal |

## Submission and result

The file was submitted once, on 2026-12-25 between 11:13:21 and 11:13:32 UTC,
through VinuExplorer's public verification API. It needs no key or account:

```bash
curl -X POST 'https://mainnet.vinuexplorer.org/api/v2/smart-contracts/0xDE63a95387b89679869591351f5bFD897Dc87DFB/verification/via/standard-input' \
  --form-string 'compiler_version=v0.8.24+commit.e11b9ed9' \
  --form-string 'contract_name=ImageNFT' \
  --form-string 'autodetect_constructor_args=false' \
  --form-string 'constructor_args=' \
  -F 'files[0]=@imagenft-standard-input.json;type=application/json'
```

It answered HTTP 200, `Smart-contract verification started`. The explorer's
`/api/v2/smart-contracts/<address>` then changed as follows:

| Field | Before (11:13:21 UTC) | After (11:13:32 UTC) |
|---|---|---|
| `is_verified` | `true` | `true` |
| `is_fully_verified` | `false` | `true` |
| `is_partially_verified` | `true` | `false` |

`verified_at` still shows the first verification, 2026-06-18. To check the
current state:

```bash
curl -s https://mainnet.vinuexplorer.org/api/v2/smart-contracts/0xDE63a95387b89679869591351f5bFD897Dc87DFB \
  | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log("full match:", JSON.parse(s).is_fully_verified))'
```
