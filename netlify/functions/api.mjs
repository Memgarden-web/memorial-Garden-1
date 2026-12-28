// Sweet Solace API entry — v2 (Host Garden passcode support)
import { getStore } from "@netlify/blobs";
import { createHandler } from "../lib/handler.mjs";
export default createHandler(getStore);
