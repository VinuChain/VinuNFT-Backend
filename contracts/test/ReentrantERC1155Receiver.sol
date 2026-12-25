// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/utils/introspection/ERC165.sol";

interface IMarketplace {
    function buyToken(
        IERC1155 _nftAddress,
        uint256 _tokenId,
        uint256 _listingId,
        uint256 _amount,
        uint256 _expectedPrice
    ) external;
}

/**
 * @dev A mock ERC-1155 receiver that re-enters `buyToken` from inside
 * `onERC1155Received`.  Used to verify that the `nonReentrant` guard on
 * `buyToken` triggers and the transaction reverts.
 *
 * The contract holds payment tokens and pre-approves the marketplace so
 * that the re-entrant call can reach the `nonReentrant` check rather than
 * failing on an earlier allowance / balance guard.
 */
contract ReentrantERC1155Receiver is IERC1155Receiver, ERC165 {
    IMarketplace public marketplace;
    IERC1155 public nftAddress;
    uint256 public tokenId;
    uint256 public listingId;
    uint256 public amount;
    uint256 public expectedPrice;

    constructor(address marketplace_) {
        marketplace = IMarketplace(marketplace_);
    }

    /**
     * @dev Store parameters for the re-entrant call and approve the
     * marketplace to spend payment tokens held by this contract.
     */
    function setup(
        IERC1155 nftAddress_,
        uint256 tokenId_,
        uint256 listingId_,
        uint256 amount_,
        uint256 expectedPrice_,
        IERC20 paymentToken_
    ) external {
        nftAddress = nftAddress_;
        tokenId = tokenId_;
        listingId = listingId_;
        amount = amount_;
        expectedPrice = expectedPrice_;
        paymentToken_.approve(address(marketplace), type(uint256).max);
    }

    function onERC1155Received(
        address,
        address,
        uint256,
        uint256,
        bytes calldata
    ) external override returns (bytes4) {
        marketplace.buyToken(nftAddress, tokenId, listingId, amount, expectedPrice);
        return this.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external override returns (bytes4) {
        return this.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC165, IERC165)
        returns (bool)
    {
        return
            interfaceId == type(IERC1155Receiver).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
