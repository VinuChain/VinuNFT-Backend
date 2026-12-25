// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

// Placed with eth_call state overrides only, on Hardhat and on chain 207. Never deployed.

/// Stands in for one account: calls whatever it is told to, and accepts ERC-1155 tokens.
contract Actor {
    struct Call {
        address actor;
        address target;
        bytes data;
    }

    struct Result {
        bool ok;
        bytes data;
    }

    function exec(address target, bytes calldata data) external returns (Result memory result) {
        (result.ok, result.data) = target.call(data);
    }

    /// Runs the calls in order inside one eth_call, so later calls see earlier effects.
    function run(Call[] calldata calls) external returns (uint256 timestamp, Result[] memory results) {
        timestamp = block.timestamp;
        results = new Result[](calls.length);
        for (uint256 i = 0; i < calls.length; i++) {
            results[i] = Actor(calls[i].actor).exec(calls[i].target, calls[i].data);
        }
    }

    function supportsInterface(bytes4) external pure returns (bool) {
        return true;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }
}

/// Minimal payment token.
contract Token {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(uint256 amount) external {
        balanceOf[msg.sender] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}
