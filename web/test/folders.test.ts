// SPDX-License-Identifier: GPL-3.0-or-later
import { FOLDER_SIZE, IMAGE_SIZE, folderFromImage, imageFromFolder } from "@openpsr/core/psr500";
import { describe, expect, it } from "vitest";
import {
  type DirectoryHandleLike, type FolderSink, defaultFolderName, directorySink, folderFileName, folderLabel, folderNameError,
  keepFolderBackup, saveFolderTo, stillAsListed,
} from "../src/radios/psr500/lib/folders";

/** A blank made-up image with the given fourth welcome line (0x0A + 3 x 16). */
function image(line4: string): Uint8Array {
  const img = new Uint8Array(IMAGE_SIZE);
  img.set([0x01, 0x05]);
  img.fill(0xff, 0x980, 0x1800);
  img.set(new TextEncoder().encode(line4.padEnd(16, " ")), 0x0a + 3 * 16);
  return img;
}

const sinks = (over: Partial<Parameters<typeof keepFolderBackup>[2]> = {}) => {
  const saved: Array<[string, Uint8Array]> = [];
  const files: string[] = [];
  const log: string[] = [];
  return {
    saved, files, log,
    sinks: {
      save: async (label: string, bytes: Uint8Array) => void saved.push([label, bytes]),
      download: (_: Uint8Array, name: string) => void files.push(name),
      log: (text: string) => void log.push(text),
      ...over,
    },
  };
};

const WHEN = new Date("2026-01-02T03:04:05Z");

describe("V-Scanner tab helpers", () => {
  it("checks names", () => {
    expect(folderNameError("Home")).toBeNull();
    expect(folderNameError("  ")).toMatch(/name/);
    expect(folderNameError("x".repeat(17))).toMatch(/16/);
    expect(folderNameError("café")).toMatch(/ASCII/);
  });

  it("offers the fourth welcome line as a name, or the folder number", () => {
    expect(defaultFolderName(image("  TRAVEL SET"), 3)).toBe("TRAVEL SET");
    expect(defaultFolderName(image(""), 3)).toBe("FOLDER 03");
  });

  it("labels copies and files", () => {
    expect(folderLabel(7, "My set", WHEN)).toBe("folder 07 My set 2026-01-02-03-04-05");
    expect(folderFileName(7, "My set/2")).toBe("vscanner_07_My_set_2.bin");
  });

  it("notices a folder that changed since the list was read", () => {
    const listed = { name: "A", writer: 0x11, problems: [] };
    expect(stillAsListed(listed, "A")).toBe(true);
    expect(stillAsListed(listed, "B")).toBe(false);
    expect(stillAsListed(listed, null)).toBe(false);
    expect(stillAsListed(null, null)).toBe(true);
    expect(stillAsListed(null, "B")).toBe(false);
  });

  it("keeps a folder's backup as an image, in the browser and as a file", async () => {
    const content = folderFromImage(image("SET"), "OLD");
    const s = sinks();
    await keepFolderBackup(content, 5, s.sinks, WHEN);
    expect(s.saved[0]![0]).toBe("folder 05 backup 2026-01-02-03-04-05");
    expect(s.saved[0]![1]).toEqual(imageFromFolder(content).image);
    expect(s.files).toEqual(["folder_05_backup_2026-01-02-03-04-05.bin"]);
  });

  it("changes nothing when the backup cannot be kept", async () => {
    const content = folderFromImage(image("SET"), "OLD");
    const full = sinks({ save: async () => Promise.reject(new Error("full")) });
    await expect(keepFolderBackup(content, 5, full.sinks, WHEN)).rejects.toThrow(/nothing was changed/);
    const damaged = new Uint8Array(FOLDER_SIZE);
    await expect(keepFolderBackup(damaged, 5, sinks().sinks, WHEN)).rejects.toThrow(/nothing was changed/);
  });

  it("saves each folder as its own file, skips empty ones and reports one it cannot read", async () => {
    const files: Array<[string, Uint8Array, string]> = [];
    const sink: FolderSink = { save: async (name, bytes, label) => void files.push([name, bytes, label]) };
    const content = folderFromImage(image("SET"), "Home base/2");
    expect(await saveFolderTo(sink, 4, content, WHEN)).toEqual({ status: "saved", name: "Home base/2", fileName: "vscanner_04_Home_base_2.bin" });
    expect(files[0]![1]).toEqual(imageFromFolder(content).image);
    expect(files[0]![2]).toBe("folder 04 Home base/2 2026-01-02-03-04-05");
    expect(await saveFolderTo(sink, 5, null)).toEqual({ status: "empty" });
    const bad = await saveFolderTo(sink, 6, new Uint8Array(FOLDER_SIZE));
    expect(bad.status).toBe("unreadable");
    expect(files).toHaveLength(1);
  });

  it("lets a failing sink end the run instead of hiding it", async () => {
    const sink: FolderSink = { save: async () => Promise.reject(new Error("disk full")) };
    await expect(saveFolderTo(sink, 1, folderFromImage(image("SET"), "A"))).rejects.toThrow("disk full");
  });

  it("writes into a new directory named for the time, never over an old one", async () => {
    const created: string[] = [];
    const written: Array<[string, Uint8Array]> = [];
    let closed = 0;
    const parent: DirectoryHandleLike = {
      name: "Backups",
      getDirectoryHandle: async (name, options) => {
        expect(options).toEqual({ create: true });
        created.push(name);
        return {
          name,
          getDirectoryHandle: async () => Promise.reject(new Error("unused")),
          getFileHandle: async (file) => ({
            createWritable: async () => ({ write: async (data: Uint8Array) => void written.push([file, data]), close: async () => void closed++ }),
          }),
        };
      },
      getFileHandle: async () => Promise.reject(new Error("unused")),
    };
    const { sink, name } = await directorySink(parent, WHEN);
    expect(name).toBe("openpsr-folders-2026-01-02-03-04-05");
    expect(created).toEqual([name]);
    await sink.save("vscanner_00_A.bin", Uint8Array.of(1, 2, 3), "label");
    expect(written).toEqual([["vscanner_00_A.bin", Uint8Array.of(1, 2, 3)]]);
    expect(closed).toBe(1);
  });

  it("still keeps the browser copy when the file download is blocked", async () => {
    const s = sinks({ download: () => { throw new Error("blocked"); } });
    await keepFolderBackup(folderFromImage(image("SET"), "OLD"), 1, s.sinks, WHEN);
    expect(s.saved).toHaveLength(1);
    expect(s.log.at(-1)).toMatch(/still kept/);
  });
});
