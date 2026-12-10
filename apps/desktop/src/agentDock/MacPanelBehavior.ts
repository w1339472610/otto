import type * as Electron from "electron";

const COLLECTION_BEHAVIOR_MANAGED = 1n << 2n;
const COLLECTION_BEHAVIOR_TRANSIENT = 1n << 3n;
const COLLECTION_BEHAVIOR_STATIONARY = 1n << 4n;

const OBJC_LIBRARY = "t3-macos-agent-dock-objc";

interface ObjcRuntime {
  readonly sel: (name: string) => bigint;
  readonly getClass: (name: string) => bigint;
  readonly sendPointer: (receiver: bigint, selector: bigint) => bigint;
  readonly sendRespondsTo: (receiver: bigint, selector: bigint, query: bigint) => boolean;
  readonly sendBool: (receiver: bigint, selector: bigint, value: boolean) => void;
  readonly sendCString: (receiver: bigint, selector: bigint, value: string) => bigint;
  readonly sendSetPointer: (receiver: bigint, selector: bigint, value: bigint) => void;
  readonly sendUnsigned: (receiver: bigint, selector: bigint) => bigint;
  readonly sendSetUnsigned: (receiver: bigint, selector: bigint, value: bigint) => void;
}

let objcRuntimePromise: Promise<ObjcRuntime> | undefined;

function loadObjcRuntime(): Promise<ObjcRuntime> {
  return (objcRuntimePromise ??= import("ffi-rs").then(({ DataType, load, open }) => {
    open({ library: OBJC_LIBRARY, path: "/usr/lib/libobjc.A.dylib" });
    const selectorCache = new Map<string, bigint>();
    const sel = (name: string): bigint => {
      const cached = selectorCache.get(name);
      if (cached !== undefined) return cached;
      const registered = load({
        library: OBJC_LIBRARY,
        funcName: "sel_registerName",
        retType: DataType.BigInt,
        paramsType: [DataType.String],
        paramsValue: [name],
      }).valueOf();
      selectorCache.set(name, registered);
      return registered;
    };

    return {
      sel,
      getClass: (name) =>
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_getClass",
          retType: DataType.BigInt,
          paramsType: [DataType.String],
          paramsValue: [name],
        }).valueOf(),
      sendPointer: (receiver, selector) =>
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.BigInt],
          paramsValue: [receiver, selector],
        }).valueOf(),
      sendRespondsTo: (receiver, selector, query) =>
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.Boolean,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.BigInt],
          paramsValue: [receiver, selector, query],
        }),
      sendBool: (receiver, selector, value) => {
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.Void,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.Boolean],
          paramsValue: [receiver, selector, value],
        });
      },
      sendCString: (receiver, selector, value) =>
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.String],
          paramsValue: [receiver, selector, value],
        }).valueOf(),
      sendSetPointer: (receiver, selector, value) => {
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.Void,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.BigInt],
          paramsValue: [receiver, selector, value],
        });
      },
      sendUnsigned: (receiver, selector) =>
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.BigInt,
          paramsType: [DataType.BigInt, DataType.BigInt],
          paramsValue: [receiver, selector],
        }).valueOf(),
      sendSetUnsigned: (receiver, selector, value) => {
        load({
          library: OBJC_LIBRARY,
          funcName: "objc_msgSend",
          retType: DataType.Void,
          paramsType: [DataType.BigInt, DataType.BigInt, DataType.BigInt],
          paramsValue: [receiver, selector, value],
        });
      },
    };
  }));
}

function readNativePointer(handle: Buffer): bigint {
  return handle.byteLength >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
}

/**
 * Configures a macOS panel BrowserWindow so clicking or typing in the dock does
 * not steal app activation, switch Spaces back to the main window, or appear in
 * window switchers. Call after Electron's own workspace/mission-control setters.
 */
export async function applyMacAgentDockPanelBehavior(
  window: Electron.BrowserWindow,
): Promise<void> {
  if (window.isDestroyed()) return;
  try {
    const handle = window.getNativeWindowHandle();
    const nsView = readNativePointer(handle);
    if (nsView === 0n) return;

    const objc = await loadObjcRuntime();
    if (window.isDestroyed()) return;

    const nsWindow = objc.sendPointer(nsView, objc.sel("window"));
    if (nsWindow === 0n) return;

    const respondsTo = objc.sel("respondsToSelector:");

    const setPreventsActivation = objc.sel("_setPreventsActivation:");
    if (objc.sendRespondsTo(nsWindow, respondsTo, setPreventsActivation)) {
      objc.sendBool(nsWindow, setPreventsActivation, true);
    }

    const setCanHide = objc.sel("setCanHide:");
    if (objc.sendRespondsTo(nsWindow, respondsTo, setCanHide)) {
      objc.sendBool(nsWindow, setCanHide, false);
    }

    const setSubrole = objc.sel("setAccessibilitySubrole:");
    if (objc.sendRespondsTo(nsWindow, respondsTo, setSubrole)) {
      const nsStringClass = objc.getClass("NSString");
      if (nsStringClass !== 0n) {
        const subrole = objc.sendCString(
          nsStringClass,
          objc.sel("stringWithUTF8String:"),
          "AXFloatingWindow",
        );
        if (subrole !== 0n) {
          objc.sendSetPointer(nsWindow, setSubrole, subrole);
        }
      }
    }

    const getBehavior = objc.sel("collectionBehavior");
    const setBehavior = objc.sel("setCollectionBehavior:");
    if (
      objc.sendRespondsTo(nsWindow, respondsTo, getBehavior) &&
      objc.sendRespondsTo(nsWindow, respondsTo, setBehavior)
    ) {
      const current = objc.sendUnsigned(nsWindow, getBehavior);
      const stationary =
        (current & ~(COLLECTION_BEHAVIOR_MANAGED | COLLECTION_BEHAVIOR_TRANSIENT)) |
        COLLECTION_BEHAVIOR_STATIONARY;
      objc.sendSetUnsigned(nsWindow, setBehavior, stationary);
    }
  } catch {
    // Best-effort native hint; the overlay remains usable without it.
  }
}
