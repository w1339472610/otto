import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { insertAtCaret, sortAttachmentFiles, toFileAttachment } from "./composerInput";

const png = (name = "截图.png", size = 10) =>
  new File([new Uint8Array(size)], name, { type: "image/png" });
const pdf = (name = "说明.pdf", size = 20) =>
  new File([new Uint8Array(size)], name, { type: "application/pdf" });
const limits = { taken: 0, fileStagingLimit: PROVIDER_SEND_TURN_MAX_FILE_BYTES };

describe("insertAtCaret", () => {
  it("replaces the selection and lands the caret after what was inserted", () => {
    const next = insertAtCaret("good morning all", 5, 12, "there");
    expect(next).toEqual({ text: "good there all", caret: 10 });
  });
});

describe("sortAttachmentFiles", () => {
  it("sorts pictures from other files", () => {
    const sorted = sortAttachmentFiles([pdf(), png()], limits);
    expect(sorted.images.map((file) => file.name)).toEqual(["截图.png"]);
    expect(sorted.files.map((file) => file.name)).toEqual(["说明.pdf"]);
    expect(sorted.problem).toBeNull();
  });

  it("leaves out an unreadable picture and says why", () => {
    const sorted = sortAttachmentFiles([png("坏图.png", 0)], limits);
    expect(sorted.images).toEqual([]);
    expect(sorted.problem).toContain("坏图.png");
  });

  it("leaves out a file past its size limit", () => {
    const sorted = sortAttachmentFiles(
      [pdf("大文件.pdf", PROVIDER_SEND_TURN_MAX_FILE_BYTES + 1)],
      limits,
    );
    expect(sorted.files).toEqual([]);
    expect(sorted.problem).toContain("大文件.pdf");
  });
});

describe("toFileAttachment", () => {
  it("keeps the file and its metadata", () => {
    const file = pdf("合同.pdf", 32);
    const staged = toFileAttachment(file);
    expect(staged.type).toBe("file");
    expect(staged.name).toBe("合同.pdf");
    expect(staged.mimeType).toBe("application/pdf");
    expect(staged.sizeBytes).toBe(32);
    expect(staged.file).toBe(file);
    expect(staged.id.length).toBeGreaterThan(0);
  });
});
