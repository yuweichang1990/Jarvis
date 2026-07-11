// capacitor 插頭（iOS＋Android）——X-02 真接線（取代 X-01 的 fail-closed 空殼）。
//
// 白話：這一檔是「真外掛的唯一邊緣」——@capacitor/* 與金鑰外掛的 import 全部集中在
// 這裡（守門規則 (e)；金鑰外掛 import 位置經 2026-07-11 裁決放寬到本目錄），其餘
// 檔案（fs.ts、keyStorage.ts、share.ts）都只吃結構相符的物件，假件就能全覆蓋測試。
// 邊界驗證（fail-closed）：組裝時先驗證鏡像常數與外掛形狀，錯了就當場丟錯，
// 不讓「型別對不上但字串剛好像」的情況默默上線。
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { KeychainAccess, SecureStorage } from "@aparajita/capacitor-secure-storage";
import { createKeychainStorage } from "../../key-vault";
import type { PlatformCaps, PlatformServices, SpeechPluginLike } from "../types";
import { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8 } from "../types";
import { createCapacitorFs, type CapacitorFilesystemLike } from "./fs";
import { createAparajitaKeychainAdapter } from "./keyStorage";
import { createCapacitorShare } from "./share";

const CAPACITOR_CAPS: PlatformCaps = {
  realFileSystem: true,
  secureKeyStore: true,
  nativeVoice: true,
  share: true,
  revealInFolder: false,
};

/** 鏡像常數與真列舉的線上值必須一致（X-01 釘死的前提）；不一致＝供應商改了語意，當場失敗。 */
function assertWireValues(): void {
  if ((Directory.Documents as string) !== JARVIS_DIRECTORY_DOCUMENTS) {
    throw new Error("capacitor 插頭組裝失敗：Directory.Documents 線上值與鏡像常數不一致");
  }
  if ((Encoding.UTF8 as string) !== JARVIS_ENCODING_UTF8) {
    throw new Error("capacitor 插頭組裝失敗：Encoding.UTF8 線上值與鏡像常數不一致");
  }
}

/** accessibility 字串 → 外掛 KeychainAccess 列舉；查無對應層級丟錯（不默默降級到較弱層級）。 */
const KEYCHAIN_ACCESS_BY_NAME = new Map<string, KeychainAccess>([
  ["whenUnlocked", KeychainAccess.whenUnlocked],
  ["whenUnlockedThisDeviceOnly", KeychainAccess.whenUnlockedThisDeviceOnly],
  ["afterFirstUnlock", KeychainAccess.afterFirstUnlock],
  ["afterFirstUnlockThisDeviceOnly", KeychainAccess.afterFirstUnlockThisDeviceOnly],
]);

function translateKeychainAccess(accessibility: string): KeychainAccess {
  const access = KEYCHAIN_ACCESS_BY_NAME.get(accessibility);
  if (access === undefined) {
    throw new Error(`capacitor 插頭：未知的鑰匙圈存取層級「${accessibility}」（fail-closed）`);
  }
  return access;
}

/** 語音外掛的形狀鴨子檢查：缺任何一法就丟錯，不用盲轉型裝相容。 */
function assertSpeechPluginShape(plugin: unknown): SpeechPluginLike {
  const shape = plugin as Record<string, unknown>;
  for (const method of ["available", "start", "stop", "checkPermissions", "requestPermissions", "addListener", "removeAllListeners"]) {
    if (typeof shape?.[method] !== "function") {
      throw new Error(`capacitor 插頭組裝失敗：語音外掛缺少 ${method}()`);
    }
  }
  return plugin as SpeechPluginLike;
}

export function createCapacitorPlatformServices(platform: "ios" | "android"): PlatformServices {
  assertWireValues();
  return {
    platform,
    // 轉型說明：鏡像型別與真外掛的差異只在字串列舉的名目性（值已由 assertWireValues 驗證相等）。
    fs: createCapacitorFs(Filesystem as unknown as CapacitorFilesystemLike),
    keyStorage: createKeychainStorage(
      createAparajitaKeychainAdapter(SecureStorage, translateKeychainAccess),
    ),
    speechPlugin: assertSpeechPluginShape(SpeechRecognition),
    speechWindow: null,
    share: createCapacitorShare(Share),
    revealInFolder: null,
    caps: CAPACITOR_CAPS,
  };
}
