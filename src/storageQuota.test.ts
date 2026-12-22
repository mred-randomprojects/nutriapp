import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ORIGIN_QUOTA_BYTES,
  appOfKey,
  approximateBytes,
  formatBytes,
  isNutriAppKey,
  isQuotaError,
  storageSpaceMessage,
  storageUsage,
  storedBytes,
} from "./storageQuota.js";

function memoryStorage(entries: Record<string, string>): Storage {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

/** Node has no localStorage by default; install one for the code under test. */
function useLocalStorage(storage: Storage): void {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
}

describe("storageUsage", () => {
  it("splits the site's bytes into this app's and everybody else's", () => {
    useLocalStorage(
      memoryStorage({
        "nutriapp-data": "x".repeat(100),
        "nutriapp:food-form-draft:new": "{}",
        "fulbito-data": "y".repeat(1000),
        "execute:tasks": "z".repeat(10),
      }),
    );

    assert.deepEqual(storageUsage(isNutriAppKey), {
      mine: "nutriapp-data".length + 100 + "nutriapp:food-form-draft:new".length + 2,
      others: "fulbito-data".length + 1000 + "execute:tasks".length + 10,
    });
  });

  it("reports nothing when storage is blocked", () => {
    const blocked = memoryStorage({});
    Object.defineProperty(blocked, "length", {
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    useLocalStorage(blocked);

    assert.deepEqual(storageUsage(isNutriAppKey), { mine: 0, others: 0 });
  });
});

describe("storedBytes", () => {
  it("counts characters in Chromium", () => {
    assert.equal(storedBytes("café", true), 4);
    assert.equal(storedBytes("a → b", true), 5);
  });

  it("counts 2 bytes a character elsewhere, once a string leaves Latin-1", () => {
    assert.equal(storedBytes("café", false), 4);
    assert.equal(storedBytes("a → b", false), 10);
  });
});

describe("isNutriAppKey", () => {
  it("matches every key NutriApp writes and nothing else", () => {
    assert.equal(isNutriAppKey("nutriapp-data"), true);
    assert.equal(isNutriAppKey("nutriapp-data-backup"), true);
    assert.equal(isNutriAppKey("nutriapp-data-corrupt-recovery"), true);
    assert.equal(isNutriAppKey("nutriapp:food-form-draft:new"), true);
    assert.equal(isNutriAppKey("fulbito-data"), false);
    assert.equal(isNutriAppKey("execute:nutriapp"), false);
  });
});

describe("isQuotaError", () => {
  it("recognises the browsers' quota errors only", () => {
    assert.equal(isQuotaError(new DOMException("full", "QuotaExceededError")), true);
    assert.equal(isQuotaError(new DOMException("full", "NS_ERROR_DOM_QUOTA_REACHED")), true);
    assert.equal(isQuotaError(new DOMException("nope", "SecurityError")), false);
    assert.equal(isQuotaError(new Error("QuotaExceededError")), false);
  });
});

describe("storageSpaceMessage", () => {
  it("says how the shared 5 MB is split", () => {
    const message = storageSpaceMessage({ mine: 512 * 1024, others: 4 * 1024 * 1024 }, "full");
    assert.ok(message.startsWith("This browser is out of space for this site."));
    assert.ok(
      message.includes(
        "All apps on mred-randomprojects.github.io share 5 MB for theirs: this one uses 512.0 KB, the others 4.00 MB.",
      ),
    );
  });

  it("says the log is in the cloud and never suggests deleting, which would sync", () => {
    for (const split of [{ mine: 100, others: 200 }, { mine: 200, others: 100 }]) {
      const message = storageSpaceMessage(split, "full");
      assert.ok(message.includes("syncs to the cloud"));
      assert.ok(!message.includes("delete"));
    }
  });

  it("words the meter's warning as almost full", () => {
    assert.ok(
      storageSpaceMessage({ mine: 1, others: 1 }, "almost-full").startsWith(
        "This browser is almost out of space for this site.",
      ),
    );
  });
});

describe("formatBytes", () => {
  it("uses B, KB and MB", () => {
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(ORIGIN_QUOTA_BYTES), "5.00 MB");
  });
});

describe("appOfKey", () => {
  it("names the app that writes each key on the shared origin", () => {
    assert.equal(appOfKey("nutriapp-data-backup"), "NutriApp");
    assert.equal(appOfKey("nutriapp:food-form-draft:new"), "NutriApp");
    assert.equal(appOfKey("fulbito-data"), "fulbito");
    assert.equal(appOfKey("candito-history"), "candito-tool");
    assert.equal(appOfKey("mathjourney.progress.v1"), "viaje-matematico");
    assert.equal(appOfKey("skills-trainer-history"), "guess-class-lol");
    assert.equal(appOfKey("settings"), "Unknown");
  });
});

describe("approximateBytes", () => {
  it("counts a record's text at 2 bytes a char, objects as JSON", () => {
    assert.equal(approximateBytes("k", "abc"), 8);
    assert.equal(approximateBytes("uid", { savedAt: "x" }), (3 + '{"savedAt":"x"}'.length) * 2);
  });
});

describe("formatBytes in gigabytes", () => {
  it("switches to GB past 1024 MB", () => {
    assert.equal(formatBytes(3 * 1024 * 1024 * 1024), "3.00 GB");
  });
});
