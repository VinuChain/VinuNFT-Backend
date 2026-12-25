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
partially. To get the exact bytes, use `git cat-file blob 53e2fbc:<path>`. A
checkout with `core.autocrlf` on rewrites the line endings and changes the hash.

## Settings

| Setting | Value |
|---|---|
| Compiler | `v0.8.24+commit.e11b9ed9` |
| Optimizer | enabled, 200 runs |
| EVM version | `paris` |
| Metadata hash | `ipfs` (the default) |
| Libraries, remappings, constructor arguments | none |

## Rebuild it

`yarn test test/deployed-generation/code.test.ts` compiles the verified sources
with these settings and checks the full runtime hash, metadata included, against
`runtimeCodeHash` in [`deployments/vinuchain-207.json`](../deployments/vinuchain-207.json).
`test/deployed-generation/chain207.test.ts` checks the same hash against
`eth_getCode` on chain 207.

On 2026-12-25 the creation code built this way was also equal to the input of the
creation transaction
`0xbbeabd40707be0edfd52da535599ff4abf94e655e9bd846eb12c979f8f5158e4`
(7,362 bytes).
