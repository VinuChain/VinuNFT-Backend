import { expect } from "chai";

/** A text NFT's content, as the frontend encodes it. */
export const encodeTextURI = (text: string) => `data:text/plain;base64,${btoa(text)}`;

export function parseTextURI(textURI: string) {
    expect(textURI).to.match(/^data:text\/plain;base64,/);
    return atob(textURI.split(",")[1]);
}

/** The metadata object in a contract or token URI. */
export function parseMetadataURI(uri: string) {
    expect(uri).to.match(/^data:application\/json;base64,/);
    return JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString("utf8"));
}
