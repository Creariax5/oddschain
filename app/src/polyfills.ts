import { Buffer } from "buffer";

// web3.js / Anchor expect Node's Buffer in the browser.
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
