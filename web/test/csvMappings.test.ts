// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { mappingKey, saveMapping, savedMapping, type KeyValueStore } from "../src/radios/psr500/lib/csvMappings";

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe("remembered column mappings", () => {
  it("are kept per kind of import and header row", () => {
    const store = memory();
    saveMapping(store, "channels", ["Freq", "Label"], { header: true, mapping: ["frequency_mhz", "tag"] });
    expect(savedMapping(store, "channels", [" freq ", "LABEL"])).toEqual({ header: true, mapping: ["frequency_mhz", "tag"] });
    expect(savedMapping(store, "talkgroups", ["Freq", "Label"])).toBeNull();
    expect(mappingKey("channels", ["Freq", "Label"])).toBe("openpsr-csv-mapping:channels:freq|label");
  });

  it("ignore what no longer fits, and storage that fails", () => {
    const store = memory();
    store.data.set(mappingKey("channels", ["A", "B"]), JSON.stringify({ header: true, mapping: ["tag"] }));
    expect(savedMapping(store, "channels", ["A", "B"])).toBeNull();
    store.data.set(mappingKey("channels", ["A"]), "{not json");
    expect(savedMapping(store, "channels", ["A"])).toBeNull();
    const broken: KeyValueStore = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(savedMapping(broken, "channels", ["A"])).toBeNull();
    expect(() => saveMapping(broken, "channels", ["A"], { header: true, mapping: ["tag"] })).not.toThrow();
    expect(savedMapping(null, "channels", ["A"])).toBeNull();
  });
});
