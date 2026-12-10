// @effect-diagnostics globalFetch:off -- standalone Feishu OAuth device-code registration HTTP client
import type { BotFeishuService } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

const FEISHU_ACCOUNTS_BASE_URL = "https://accounts.feishu.cn";
const LARK_ACCOUNTS_BASE_URL = "https://accounts.larksuite.com";
const FEISHU_OPEN_BASE_URL = "https://open.feishu.cn";
const LARK_OPEN_BASE_URL = "https://open.larksuite.com";

export type FeishuHttpPostForm = (
  url: string,
  form: URLSearchParams,
) => Promise<{ readonly status: number; readonly body: unknown }>;

export interface FeishuRegistrationBeginResult {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUrl: string;
  readonly expiresIn: number;
  readonly interval: number;
}

export interface FeishuRegistrationSuccess {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly ownerOpenId: string | null;
  readonly tenantBrand: BotFeishuService | null;
}

export type FeishuRegistrationPollResult =
  | { readonly status: "pending"; readonly tenantBrand?: BotFeishuService }
  | {
      readonly status: "slow_down";
      readonly interval: number;
      readonly tenantBrand?: BotFeishuService;
    }
  | { readonly status: "success"; readonly result: FeishuRegistrationSuccess }
  | {
      readonly status: "expired";
      readonly message: string;
      readonly tenantBrand?: BotFeishuService;
    }
  | { readonly status: "denied"; readonly message: string; readonly tenantBrand?: BotFeishuService }
  | { readonly status: "error"; readonly message: string; readonly tenantBrand?: BotFeishuService };

export interface FeishuRegistrationClient {
  readonly begin: (
    service: BotFeishuService,
  ) => Effect.Effect<FeishuRegistrationBeginResult, string>;
  readonly poll: (
    service: BotFeishuService,
    deviceCode: string,
    interval: number,
  ) => Effect.Effect<FeishuRegistrationPollResult, string>;
}

function accountsBase(service: BotFeishuService): string {
  return service === "lark" ? LARK_ACCOUNTS_BASE_URL : FEISHU_ACCOUNTS_BASE_URL;
}

function openBase(service: BotFeishuService): string {
  return service === "lark" ? LARK_OPEN_BASE_URL : FEISHU_OPEN_BASE_URL;
}

function registrationEndpoint(service: BotFeishuService): string {
  return `${accountsBase(service)}/oauth/v1/app/registration`;
}

export function buildVerificationUrl(service: BotFeishuService, userCode: string): string {
  const url = new URL("/page/cli", openBase(service));
  url.searchParams.set("user_code", userCode);
  url.searchParams.set("from", "xdt-maker");
  return url.toString();
}

const defaultFeishuPostForm: FeishuHttpPostForm = async (url, form) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  let body: unknown = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  return { status: response.status, body };
};

export async function beginFeishuAppRegistration(
  service: BotFeishuService,
  postForm: FeishuHttpPostForm = defaultFeishuPostForm,
): Promise<FeishuRegistrationBeginResult> {
  const form = new URLSearchParams();
  form.set("action", "begin");
  form.set("archetype", "PersonalAgent");
  form.set("auth_method", "client_secret");
  form.set("request_user_info", "open_id tenant_brand");

  // Device-code registration always bootstraps on Feishu; polling discovers Lark tenants.
  const res = await postForm(registrationEndpoint("feishu"), form);
  const data = asRecord(res.body);
  const apiError = getString(data, "error");
  if (res.status >= 400 || apiError) {
    throw new Error(
      getString(data, "error_description") || apiError || `发起扫码授权失败（HTTP ${res.status}）`,
    );
  }

  const deviceCode = getString(data, "device_code");
  const userCode = getString(data, "user_code");
  if (!deviceCode || !userCode) {
    throw new Error("飞书未返回有效的 device_code 或 user_code");
  }

  return {
    deviceCode,
    userCode,
    verificationUrl: buildVerificationUrl(service, userCode),
    expiresIn: getNumber(data, "expires_in", 300),
    interval: getNumber(data, "interval", 5),
  };
}

export async function pollFeishuAppRegistration(
  service: BotFeishuService,
  deviceCode: string,
  interval: number,
  postForm: FeishuHttpPostForm = defaultFeishuPostForm,
): Promise<FeishuRegistrationPollResult> {
  const form = new URLSearchParams();
  form.set("action", "poll");
  form.set("device_code", deviceCode);

  const res = await postForm(registrationEndpoint(service), form);
  const data = asRecord(res.body);
  const err = getString(data, "error");
  const userInfo = asRecord(data.user_info);
  const tenantBrand = normalizeBrand(getString(userInfo, "tenant_brand"));
  const discovery = tenantBrand ? { tenantBrand } : {};

  if (!err && getString(data, "client_id")) {
    return {
      status: "success",
      result: {
        clientId: getString(data, "client_id"),
        clientSecret: getString(data, "client_secret"),
        ownerOpenId: getString(userInfo, "open_id") || null,
        tenantBrand,
      },
    };
  }

  if (!err && res.status < 400) {
    return { status: "pending", ...discovery };
  }

  switch (err) {
    case "authorization_pending":
      return { status: "pending", ...discovery };
    case "slow_down":
      return { status: "slow_down", interval: Math.min(interval + 5, 60), ...discovery };
    case "access_denied":
      return {
        status: "denied",
        message: getString(data, "error_description") || "用户已取消授权",
        ...discovery,
      };
    case "expired_token":
    case "invalid_grant":
      return {
        status: "expired",
        message: getString(data, "error_description") || "二维码已过期，请重新生成",
        ...discovery,
      };
    default:
      return {
        status: "error",
        message: getString(data, "error_description") || err || `HTTP ${res.status}`,
        ...discovery,
      };
  }
}

function normalizeBrand(value: string): BotFeishuService | null {
  if (value === "feishu" || value === "lark") return value;
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function getString(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  return typeof value === "string" ? value : "";
}

function getNumber(obj: Record<string, unknown>, key: string, fallback: number): number {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** The device-code endpoints over HTTP; a failed request reads as its error message. */
export function httpFeishuRegistration(
  postForm: FeishuHttpPostForm = defaultFeishuPostForm,
): FeishuRegistrationClient {
  const messageOf = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause);
  return {
    begin: (service) =>
      Effect.tryPromise({
        try: () => beginFeishuAppRegistration(service, postForm),
        catch: messageOf,
      }),
    poll: (service, deviceCode, interval) =>
      Effect.tryPromise({
        try: () => pollFeishuAppRegistration(service, deviceCode, interval, postForm),
        catch: messageOf,
      }),
  };
}
