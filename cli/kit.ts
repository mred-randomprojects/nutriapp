/**
 * What every program's connector for Claude shares: checking arguments,
 * speaking the protocol (MCP over stdio), one-call use from a terminal,
 * backups, and a Firestore document read and written safely. The rules of a
 * program never go here: they live in its own code, and its cli/ calls them.
 *
 * The original is conector/kit.ts, copied as is into each program by
 * conector/copiar.sh (they build on their own, in public repos): change it
 * there, never in a copy.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";

type Plain = Record<string, unknown>;

export function isPlain(value: unknown): value is Plain {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ----------------------------------------------------------- arguments

/** Something to fix in the request: nothing was written. */
export class RequestError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * The arguments of a call, or of one item of a list in it. A key the tool
 * does not know is an error: a typo must not pass for "nothing to change".
 */
export class Args {
  readonly raw: Plain;
  readonly where: string;

  constructor(raw: unknown, allowed: readonly string[], where = "") {
    if (!isPlain(raw)) throw new RequestError(`${where || "arguments"}: must be an object.`);
    this.raw = raw;
    this.where = where;
    const unknown = Object.keys(raw).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) throw new RequestError(`${this.name(unknown.join(", "))}: unknown. It takes ${allowed.join(", ")}.`);
  }

  private name(key: string): string {
    return this.where === "" ? key : `${this.where}.${key}`;
  }
  wrong(key: string, what: string): never {
    throw new RequestError(`${this.name(key)}: must be ${what}.`);
  }
  has(key: string): boolean {
    return this.raw[key] !== undefined;
  }
  private get<T>(key: string, what: string, is: (value: unknown) => value is T): T | undefined {
    const value = this.raw[key];
    if (value == null) return undefined;
    return is(value) ? value : this.wrong(key, what);
  }

  text(key: string): string | undefined {
    return this.get(key, "text", (v): v is string => typeof v === "string");
  }
  needText(key: string): string {
    const value = this.text(key)?.trim();
    return value == null || value === "" ? this.wrong(key, "a text, and it is missing") : value;
  }
  flag(key: string): boolean | undefined {
    return this.get(key, "true or false", (v): v is boolean => typeof v === "boolean");
  }
  number(key: string): number | undefined {
    return this.get(key, "a number", (v): v is number => typeof v === "number" && Number.isFinite(v));
  }
  needNumber(key: string): number {
    return this.number(key) ?? this.wrong(key, "a number, and it is missing");
  }
  date(key: string): string | undefined {
    return this.get(key, "a date that exists, YYYY-MM-DD", isDate);
  }
  oneOf<T extends string>(key: string, options: readonly T[]): T | undefined {
    return this.get(key, options.join(" or "), (v): v is T => options.some((option) => option === v));
  }
  texts(key: string): string[] | undefined {
    return this.get(key, "a list of texts", (v): v is string[] => Array.isArray(v) && v.every((item) => typeof item === "string"));
  }
  /** A list of objects, each checked against its own keys. */
  items(key: string, allowed: readonly string[]): Args[] | undefined {
    const list = this.get(key, "a list", (v): v is unknown[] => Array.isArray(v));
    return list?.map((item, index) => new Args(item, allowed, `${this.name(key)}[${index}]`));
  }
}

// ------------------------------------------------------------- backups

/** Saves a copy to ~/.<app>/backups/, compressed and only for this user; keeps the newest `keep`. Returns the file. */
export function backUp(app: string, content: string, keep = Infinity): string {
  const dir = join(homedir(), `.${app}`, "backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`);
  writeFileSync(file, gzipSync(content), { mode: 0o600 });
  const mine = readdirSync(dir).filter((name) => /^\d{4}-[\dT-]+Z\.json\.gz$/.test(name)).sort();
  if (mine.length > keep) for (const name of mine.slice(0, mine.length - keep)) rmSync(join(dir, name));
  return file;
}

/** What was read changed before the write landed: nothing was written, and it starts over from a fresh read. */
export class StaleError extends Error {}

/** Runs a read-plan-write, again from the start when the program saved in between (three times at most). */
export async function retryStale<T>(attempt: () => Promise<T>): Promise<T> {
  for (let left = 2; ; left--) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof StaleError) || left === 0) throw error;
    }
  }
}

// ----------------------------------------------------------- Firestore

/** A Firestore REST value ({"stringValue": …}), kept as it came unless it is the one that changes. */
export type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };
export interface FsDocument {
  fields: Record<string, FsValue>;
  updateTime: string;
}

export function decode(value: FsValue): unknown {
  if ("mapValue" in value) return Object.fromEntries(Object.entries(mapFields(value)).map(([key, field]) => [key, decode(field)]));
  if ("arrayValue" in value) return listItems(value).map(decode);
  if ("integerValue" in value) return Number(value.integerValue);
  if ("nullValue" in value) return null;
  return Object.values(value)[0];
}

/** Plain data to a Firestore value the way the apps' SDK stores it; undefined fields are left out. */
export function encode(value: unknown): FsValue {
  if (value === null) return { nullValue: null };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (isPlain(value)) {
    const fields = Object.entries(value).filter(([, field]) => field !== undefined);
    return { mapValue: { fields: Object.fromEntries(fields.map(([key, field]) => [key, encode(field)])) } };
  }
  throw new Error(`Cannot store a ${typeof value} in Firestore.`);
}

/** The items of a stored list; a field that is not there is an empty list. */
export function listItems(value: FsValue | undefined): FsValue[] {
  if (value == null) return [];
  if (!("arrayValue" in value)) throw new Error("The cloud document does not have the expected shape.");
  return value.arrayValue.values ?? [];
}

/** The entries of a stored map; a field that is not there is an empty map. */
export function mapFields(value: FsValue | undefined): Record<string, FsValue> {
  if (value == null) return {};
  if (!("mapValue" in value)) throw new Error("The cloud document does not have the expected shape.");
  return value.mapValue.fields ?? {};
}

const isDocument = (value: unknown): value is { updateTime: string; fields?: Record<string, FsValue> } =>
  isPlain(value) && typeof value.updateTime === "string" && (value.fields === undefined || isPlain(value.fields));

/** The same data written the same way, whatever the order of its keys. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isPlain(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item,
  );
}

/** gcloud takes about a third of a second, so a token is kept for a few minutes (they last an hour). */
const TOKEN_MS = 5 * 60_000;
let token: { value: string; at: number } | null = null;
function bearer(): string {
  if (token == null || Date.now() - token.at > TOKEN_MS) {
    token = { value: execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim(), at: Date.now() };
  }
  return token.value;
}

/** One write: whole fields, and single entries of map fields (`maps.exercises.<id>`), so the other entries stay out of it. */
export interface Changes {
  fields?: Record<string, FsValue>;
  maps?: Record<string, Record<string, FsValue>>;
}

export interface CloudDocument {
  read(): Promise<FsDocument>;
  /**
   * The one way to write: plan from a fresh read; back the whole document up;
   * send only what changes, in one request that lands whole or not at all and
   * only if the app did not save in between (then it plans again); compare
   * what was stored with what was sent. `document` is how it was left.
   */
  write<T>(plan: (document: FsDocument) => { changes: Changes; result: T }): Promise<{ result: T; document: FsDocument; backup: string }>;
}

/** An app's document (`users/<uid>/data/appData`). Auth is this Mac's gcloud login; nothing secret is kept. */
export function cloudDocument(options: { app: string; project: string; path: string | undefined; variable: string }): CloudDocument {
  const { app, project, path, variable } = options;
  let last: FsDocument | null = null;

  async function call(query: string[], body?: string): Promise<FsDocument> {
    if (path == null || !/^users\/[\w-]+\/data\/appData$/.test(path)) {
      throw new Error(`${variable} is missing (users/<uid>/data/appData): put it in .env.connector.`);
    }
    const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/${path}`;
    const send = () =>
      fetch(`${url}?${["$prettyPrint=false", ...query].join("&")}`, {
        method: body == null ? "GET" : "PATCH",
        body: body == null ? undefined : new Uint8Array(gzipSync(body)),
        headers: {
          Authorization: `Bearer ${bearer()}`,
          "Content-Type": "application/json",
          ...(body != null ? { "Content-Encoding": "gzip" } : {}),
        },
        signal: AbortSignal.timeout(20_000),
      });
    let response = await send();
    if (response.status === 401) {
      token = null;
      response = await send();
    }
    const text = await response.text();
    if (response.status === 400 && text.includes("FAILED_PRECONDITION")) {
      throw new StaleError("The app keeps saving in between; nothing was written. Try again.");
    }
    if (!response.ok) throw new Error(`Firestore ${response.status}: ${text.slice(0, 300)}`);
    const parsed: unknown = JSON.parse(text);
    if (!isDocument(parsed)) throw new Error("Unexpected answer from Firestore.");
    return { updateTime: parsed.updateTime, fields: parsed.fields ?? {} };
  }

  /** The whole document takes a while to download: one already here is good while its update time is still the current one. */
  async function read(): Promise<FsDocument> {
    if (last != null && (await call(["mask.fieldPaths=none"])).updateTime === last.updateTime) return last;
    last = await call([]);
    return last;
  }

  return {
    read,
    write: (plan) =>
      retryStale(async () => {
        const before = await read();
        const { changes, result } = plan(before);
        const { fields = {}, maps = {} } = changes;
        const paths = [
          ...Object.keys(fields),
          ...Object.entries(maps).flatMap(([map, entries]) => Object.keys(entries).map((id) => `${map}.\`${id}\``)),
        ];
        if (paths.length === 0) throw new RequestError("There is nothing to change.");
        const backup = backUp(app, JSON.stringify(before));
        const partial = Object.entries(maps).filter(([, entries]) => Object.keys(entries).length > 0);
        const sent = { ...fields, ...Object.fromEntries(partial.map(([map, entries]) => [map, { mapValue: { fields: entries } }])) };
        const query = [
          ...paths.flatMap((name) => [`updateMask.fieldPaths=${encodeURIComponent(name)}`, `mask.fieldPaths=${encodeURIComponent(name)}`]),
          `currentDocument.updateTime=${encodeURIComponent(before.updateTime)}`,
        ];
        last = null; // until Firestore answers, nobody knows what it holds
        const stored = await call(query, JSON.stringify({ fields: sent }));
        for (const [name, value] of Object.entries(sent)) {
          if (stored.fields[name] == null || canonical(decode(stored.fields[name])) !== canonical(decode(value))) {
            throw new Error(`It was written, but ${name} was not stored as sent. Backup: ${backup}`);
          }
        }
        const after = { ...before.fields, ...fields };
        for (const [map, entries] of partial) after[map] = { mapValue: { fields: { ...mapFields(before.fields[map]), ...entries } } };
        last = { updateTime: stored.updateTime, fields: after };
        return { result, document: last, backup };
      }),
  };
}

// ------------------------------------------------------------ protocol

export interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  /** What the client may tell the person before it runs (readOnlyHint, destructiveHint…). */
  annotations?: object;
  /** The answer, as short text. An error means nothing was written, and says what to fix. */
  run: (args: unknown) => Promise<string>;
}

export interface Connector {
  name: string;
  version: string;
  instructions: string;
  tools: Tool[];
}

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

function callTool(connector: Connector, name: unknown, args: unknown): Promise<string> {
  const tool = connector.tools.find((item) => item.name === name);
  if (tool == null) throw new RequestError(`No tool ${String(name)}. There are: ${connector.tools.map((item) => item.name).join(", ")}.`);
  return tool.run(args ?? {});
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The result of one protocol request, or null for a method there is none of. */
export async function answer(connector: Connector, method: string, params: Plain): Promise<object | null> {
  switch (method) {
    case "initialize": {
      const asked = PROTOCOLS.find((version) => version === params.protocolVersion);
      return {
        protocolVersion: asked ?? PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: connector.name, version: connector.version },
        instructions: connector.instructions,
      };
    }
    case "ping":
      return {};
    case "tools/list":
      return {
        tools: connector.tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })),
      };
    case "tools/call":
      try {
        return { content: [{ type: "text", text: await callTool(connector, params.name, params.arguments) }] };
      } catch (error) {
        return { content: [{ type: "text", text: messageOf(error) }], isError: true };
      }
    default:
      return null;
  }
}

function serve(connector: Connector): void {
  // One at a time: two corrections sent together must not race for the same data.
  let queue: Promise<void> = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    let request: unknown;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    if (!isPlain(request) || typeof request.method !== "string" || request.id == null) return;
    const { id, method, params } = request;
    queue = queue
      .then(async () => {
        const result = await answer(connector, method, isPlain(params) ? params : {});
        const reply = result != null ? { result } : { error: { code: -32601, message: `Method not found: ${method}` } };
        process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...reply })}\n`);
      })
      .catch((error: unknown) => console.error(`[${connector.name}]`, error));
  });
  // Closing stdin ends the server, never in the middle of a write.
  lines.on("close", () => void queue.then(() => process.exit(0)));
}

/** The program's cli/mcp.ts ends here: the server, or `call <tool> '<json>'` for one call from a terminal. */
export function start(connector: Connector): void {
  // scripts/mcp.sh builds one bundle per process: loaded already, it is not needed.
  if (process.env.CONNECTOR_BUNDLE != null) rmSync(process.env.CONNECTOR_BUNDLE, { force: true });
  const [mode, tool, json] = process.argv.slice(2);
  if (mode !== "call") return serve(connector);
  Promise.resolve()
    .then(() => callTool(connector, tool, JSON.parse(json ?? "{}")))
    .then(console.log, (error: unknown) => {
      console.error(messageOf(error));
      process.exitCode = 1;
    });
}
