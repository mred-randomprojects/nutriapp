/**
 * The cloud document over the Firestore REST API, for the terminal tools
 * (`npm run nutri`, the MCP server). Auth is the gcloud login
 * (`gcloud auth print-access-token`), which owns the Firebase project.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { FsDocument, FsValue } from "../src/estimateEntry.js";

export const PROJECT = process.env.NUTRIAPP_PROJECT ?? "nutriapp-9ac19";
export const DOC = process.env.NUTRIAPP_DOC ?? "users/w8uyqK5tE3gMScvin2yUI1VG8ec2/data/appData";
export const PROFILE = process.env.NUTRIAPP_PROFILE ?? "Me";
const URL_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/${DOC}`;

/** Firestore refused the write because the document changed since it was read. */
export class StaleDocumentError extends Error {}

/** gcloud takes about half a second to answer, so a token is kept for a few minutes (they last an hour). */
const TOKEN_MS = 5 * 60_000;
let cachedToken: { value: string; at: number } | null = null;

function token(): string {
  if (cachedToken == null || Date.now() - cachedToken.at > TOKEN_MS) {
    cachedToken = { value: execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim(), at: Date.now() };
  }
  return cachedToken.value;
}

async function call(url: string, init: { method?: string; body?: Uint8Array } = {}): Promise<FsDocument> {
  const send = () =>
    fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token()}`,
        "x-goog-user-project": PROJECT,
        "Content-Type": "application/json",
        ...(init.body != null ? { "Content-Encoding": "gzip" } : {}),
      },
    });
  let res = await send();
  if (res.status === 401) {
    // The kept token ran out: nothing was done with it, so ask for a new one.
    cachedToken = null;
    res = await send();
  }
  const text = await res.text();
  if (res.status === 400 && text.includes("FAILED_PRECONDITION")) {
    throw new StaleDocumentError("The app saved the document in between; nothing was written.");
  }
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text) as FsDocument;
}

/** The last document Firestore gave, reused while its update time is still the current one. */
let lastDoc: FsDocument | null = null;

/**
 * The current document. The whole of it takes seconds to download, so when
 * one is already here only its update time is asked for: the same update time
 * is the same document (and a write carries it as a precondition anyway).
 */
export async function readDoc(): Promise<FsDocument> {
  if (lastDoc != null) {
    const { updateTime } = await call(`${URL_BASE}?mask.fieldPaths=activeProfileId`);
    if (updateTime === lastDoc.updateTime) return lastDoc;
  }
  lastDoc = await call(URL_BASE);
  return lastDoc;
}

/** Saves the whole document to ~/.nutriapp/backups/ and returns the file. */
export function backupDoc(doc: FsDocument): string {
  const dir = join(homedir(), ".nutriapp", "backups");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(doc));
  return file;
}

/**
 * Replaces only the top-level fields given, all in one write that lands whole
 * or not at all, and only if the document is still the one read (its update
 * time as a precondition). Returns what Firestore stored. The body goes
 * gzipped: it is most of a megabyte of JSON, sent over a home uplink.
 */
export async function writeFields(before: FsDocument, fields: Record<string, FsValue>): Promise<FsDocument> {
  const names = Object.keys(fields);
  if (names.length === 0) throw new Error("No field to write.");
  for (const name of names) if (!/^[A-Za-z]+$/.test(name)) throw new Error(`Not a top-level field name: "${name}".`);
  const mask = names.map((name) => `updateMask.fieldPaths=${name}`).join("&");
  const query = `${mask}&currentDocument.updateTime=${encodeURIComponent(before.updateTime)}`;
  const body = new Uint8Array(gzipSync(JSON.stringify({ fields })));
  lastDoc = null; // until Firestore answers, nobody knows what it holds
  lastDoc = await call(`${URL_BASE}?${query}`, { method: "PATCH", body });
  return lastDoc;
}
