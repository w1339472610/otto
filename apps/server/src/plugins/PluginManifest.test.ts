import { describe, expect, it } from "vite-plus/test";
import {
  computeCapabilitiesDigest,
  isSafeRelativePluginPath,
  parseGitPluginSource,
  validatePluginManifest,
} from "./PluginManifest.ts";

describe("PluginManifest", () => {
  it("validates a declarative plugin manifest with sidebar section and mode", () => {
    const manifest = validatePluginManifest({
      manifestVersion: 1,
      id: "acme.todo-panel",
      name: "Todo Panel",
      version: "1.0.0",
      mode: "both",
      execution: "declarative",
      capabilities: ["storage:own"],
      contributes: {
        sidebarSections: [
          {
            id: "todos",
            title: "Todos",
            placement: "bottom",
            mode: "sessions",
            ui: "declarative",
          },
        ],
      },
    });
    expect(manifest.id).toBe("acme.todo-panel");
    expect(manifest.contributes?.sidebarSections?.[0]?.mode).toBe("sessions");
  });

  it("rejects invalid plugin IDs and path traversal in main or html entry", () => {
    expect(() =>
      validatePluginManifest({
        manifestVersion: 1,
        id: "NotValidId",
        name: "Bad",
        version: "1.0.0",
        execution: "declarative",
      }),
    ).toThrow(/lowercase kebab-case/);

    expect(() =>
      validatePluginManifest({
        manifestVersion: 1,
        id: "acme.worker",
        name: "Bad Worker",
        version: "1.0.0",
        execution: "server-worker",
        main: "../escape.mjs",
      }),
    ).toThrow(/safe relative/);

    expect(() =>
      validatePluginManifest({
        manifestVersion: 1,
        id: "acme.html",
        name: "Bad HTML",
        version: "1.0.0",
        execution: "sandboxed-ui",
        contributes: {
          pages: [{ id: "main", title: "Main", ui: "html", entry: "/etc/passwd" }],
        },
      }),
    ).toThrow(/safe relative/);
  });

  it("produces stable capability digests independent of order and detects changes", () => {
    const a = validatePluginManifest({
      manifestVersion: 1,
      id: "acme.test",
      name: "Test",
      version: "1.0.0",
      execution: "server-worker",
      main: "index.mjs",
      capabilities: ["threads:read", "storage:own"],
    });
    const b = validatePluginManifest({
      manifestVersion: 1,
      id: "acme.test",
      name: "Test",
      version: "1.0.1",
      execution: "server-worker",
      main: "index.mjs",
      capabilities: ["storage:own", "threads:read"],
    });
    const c = validatePluginManifest({
      manifestVersion: 1,
      id: "acme.test",
      name: "Test",
      version: "1.0.2",
      execution: "server-worker",
      main: "index.mjs",
      capabilities: ["storage:own", "threads:read", "network:outbound"],
    });
    expect(computeCapabilitiesDigest(a)).toBe(computeCapabilitiesDigest(b));
    expect(computeCapabilitiesDigest(a)).not.toBe(computeCapabilitiesDigest(c));
  });
});

describe("parseGitPluginSource", () => {
  it("parses GitHub shorthand with ref and subdir", () => {
    expect(parseGitPluginSource({ url: "acme/trima-plugins@v1.2.0#packages/notes" })).toEqual({
      url: "https://github.com/acme/trima-plugins.git",
      ref: "v1.2.0",
      subdir: "packages/notes",
    });
  });

  it("accepts https and git@ URLs", () => {
    expect(
      parseGitPluginSource({ url: "https://github.com/acme/plugin.git", ref: "main" }),
    ).toEqual({
      url: "https://github.com/acme/plugin.git",
      ref: "main",
    });
    expect(parseGitPluginSource({ url: "git@github.com:acme/plugin.git" })).toEqual({
      url: "git@github.com:acme/plugin.git",
    });
  });

  it("rejects file:// URLs, option injection, and subdir traversal", () => {
    expect(() => parseGitPluginSource({ url: "file:///tmp/evil" })).toThrow(/Unsupported Git URL/);
    expect(() => parseGitPluginSource({ url: "--upload-pack=evil" })).toThrow(/start with '-'/);
    expect(() => parseGitPluginSource({ url: "acme/plugin", subdir: "../../etc" })).toThrow(
      /safe relative/,
    );
    expect(isSafeRelativePluginPath("dist/index.html")).toBe(true);
    expect(isSafeRelativePluginPath("../index.html")).toBe(false);
  });
});
