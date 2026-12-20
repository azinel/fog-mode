/**
 * AWS Lambda Node.js entry point (`src/lambda/monitoring.handler`).
 * Avoids dots in the handler module filename so Lambda resolves the export cleanly.
 */
export { handler } from "./monitoring.handler.js";
