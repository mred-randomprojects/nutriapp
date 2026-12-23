/**
 * Max's cloud document, for the terminal tools (`npm run nutri`, the MCP
 * server). Reading, backups and safe writes are cli/kit.ts, shared by every
 * program's connector.
 */
import { cloudDocument } from "./kit.js";

export const PROFILE = process.env.NUTRIAPP_PROFILE ?? "Me";

export const cloud = cloudDocument({
  app: "nutriapp",
  project: process.env.NUTRIAPP_PROJECT ?? "nutriapp-9ac19",
  path: process.env.NUTRIAPP_DOC ?? "users/w8uyqK5tE3gMScvin2yUI1VG8ec2/data/appData",
  variable: "NUTRIAPP_DOC",
});
