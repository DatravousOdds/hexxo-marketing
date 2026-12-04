// Shared contract between the dashboard and the server.
import { BUSINESS } from "./business.js";
export const APP_NAME = `${BUSINESS.name} Marketing`;

export * from "./business.js";
export * from "./enums.js";
export * from "./content.js";
export * from "./queueItem.js";
export * from "./transitions.js";
export * from "./fingerprint.js";
export * from "./status.js";
export * from "./postText.js";
