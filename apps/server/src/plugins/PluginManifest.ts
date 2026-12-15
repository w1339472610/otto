// @effect-diagnostics nodeBuiltinImport:off -- Pure synchronous SHA-256 hashing for capability digests.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import { PluginManifest, PluginRequestError } from "@t3tools/contracts";

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,47}$/;
const GITHUB_SHORTHAND_PATTERN = /^([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)$/;
const decodePluginManifest = Schema.decodeUnknownSync(PluginManifest);

export function isSafeRelativePluginPath(filePath: string): boolean {
  if (!filePath || filePath.startsWith("/") || filePath.startsWith("\\")) return false;
  if (filePath.includes("\0") || filePath.includes("\\")) return false;
  const segments = filePath.split("/");
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

export function validatePluginManifest(raw: unknown): PluginManifest {
  let manifest: PluginManifest;
  try {
    manifest = decodePluginManifest(raw);
  } catch (error) {
    throw new PluginRequestError({
      reason: "invalid-manifest",
      detail: `Invalid trima-plugin.json: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  if (!PLUGIN_ID_PATTERN.test(manifest.id)) {
    throw new PluginRequestError({
      reason: "invalid-manifest",
      pluginId: manifest.id,
      detail: `Plugin id "${manifest.id}" must match "<publisher>.<slug>" in lowercase kebab-case.`,
    });
  }

  if (manifest.execution === "server-worker") {
    if (!manifest.main || !isSafeRelativePluginPath(manifest.main)) {
      throw new PluginRequestError({
        reason: "invalid-manifest",
        pluginId: manifest.id,
        detail: `server-worker plugins must declare a safe relative "main" entry path.`,
      });
    }
  } else if (manifest.main !== undefined) {
    throw new PluginRequestError({
      reason: "invalid-manifest",
      pluginId: manifest.id,
      detail: `"main" is only allowed when execution is "server-worker".`,
    });
  }

  for (const page of manifest.contributes?.pages ?? []) {
    if (page.ui === "html" && (!page.entry || !isSafeRelativePluginPath(page.entry))) {
      throw new PluginRequestError({
        reason: "invalid-manifest",
        pluginId: manifest.id,
        detail: `HTML page "${page.id}" must specify a safe relative "entry" path.`,
      });
    }
  }

  for (const panel of manifest.contributes?.rightPanels ?? []) {
    if (panel.ui === "html" && (!panel.entry || !isSafeRelativePluginPath(panel.entry))) {
      throw new PluginRequestError({
        reason: "invalid-manifest",
        pluginId: manifest.id,
        detail: `HTML right panel "${panel.id}" must specify a safe relative "entry" path.`,
      });
    }
  }

  return manifest;
}

export function computeCapabilitiesDigest(manifest: PluginManifest): string {
  const sortedCapabilities = [...(manifest.capabilities ?? [])].toSorted();
  const payload = JSON.stringify({
    execution: manifest.execution,
    main: manifest.main ?? null,
    capabilities: sortedCapabilities,
  });
  return NodeCrypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

export interface ParsedGitPluginSource {
  readonly url: string;
  readonly ref?: string | undefined;
  readonly subdir?: string | undefined;
}

export function parseGitPluginSource(input: {
  readonly url: string;
  readonly ref?: string | undefined;
  readonly subdir?: string | undefined;
}): ParsedGitPluginSource {
  let rawUrl = input.url.trim();
  let ref = input.ref?.trim() || undefined;
  let subdir = input.subdir?.trim() || undefined;

  if (!rawUrl || rawUrl.startsWith("-")) {
    throw new PluginRequestError({
      reason: "invalid-source",
      detail: "Git repository URL cannot be empty or start with '-'.",
    });
  }

  // Extract inline #subdir and @ref for shorthand forms like owner/repo@main#plugins/foo
  if (!rawUrl.includes("://") && !rawUrl.startsWith("git@")) {
    const hashIndex = rawUrl.indexOf("#");
    if (hashIndex !== -1) {
      subdir = subdir ?? (rawUrl.slice(hashIndex + 1).trim() || undefined);
      rawUrl = rawUrl.slice(0, hashIndex);
    }
    const atIndex = rawUrl.indexOf("@");
    if (atIndex !== -1) {
      ref = ref ?? (rawUrl.slice(atIndex + 1).trim() || undefined);
      rawUrl = rawUrl.slice(0, atIndex);
    }
    if (!GITHUB_SHORTHAND_PATTERN.test(rawUrl)) {
      throw new PluginRequestError({
        reason: "invalid-source",
        detail: `Unsupported Git source "${input.url}". Use https://, git@..., or GitHub shorthand "owner/repo".`,
      });
    }
    rawUrl = `https://github.com/${rawUrl}.git`;
  } else {
    const lower = rawUrl.toLowerCase();
    if (!lower.startsWith("https://") && !lower.startsWith("ssh://") && !lower.startsWith("git@")) {
      throw new PluginRequestError({
        reason: "invalid-source",
        detail: `Unsupported Git URL scheme in "${input.url}". Only https://, ssh://, and git@ are allowed.`,
      });
    }
  }

  if (ref !== undefined && (ref.startsWith("-") || /\s/.test(ref))) {
    throw new PluginRequestError({
      reason: "invalid-source",
      detail: `Invalid Git ref "${ref}".`,
    });
  }

  if (subdir !== undefined && !isSafeRelativePluginPath(subdir)) {
    throw new PluginRequestError({
      reason: "invalid-source",
      detail: `Invalid plugin subdirectory "${subdir}". Must be a safe relative path.`,
    });
  }

  return {
    url: rawUrl,
    ...(ref ? { ref } : {}),
    ...(subdir ? { subdir } : {}),
  };
}
