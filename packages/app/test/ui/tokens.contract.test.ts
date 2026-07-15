// tokens.css 三層契約測試（決策 2026-07-12 revoke-theme-exemption 第 3 條）：
//   1. 淺色（:root）與深色（[data-theme="dark"]）兩塊的語意鍵集合完全對稱——
//      漏定義任何一邊，切主題就會出現「半深半淺」的破面。
//   2. 每個語意值展開 var() 引用後都是合法顏色（--shadow-* 則是合法陰影）。
//   3. theme.ts 的 TOKENS 引用的每個變數都真的存在於 tokens.css。
//   4. 印章蓋上前的系統跟隨塊（@media prefers-color-scheme: dark 裡的
//      :root:not([data-theme])）必須與 [data-theme="dark"] 塊逐鍵逐值相同——
//      兩塊一旦漂移，開頁瞬間與 React 掛載後會是兩套深色。
// 測試檔跑 node 環境、直接讀檔解析（不渲染）；node:fs 只在測試用，不進 app bundle。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TOKENS } from "../../src/ui/theme";

const css = readFileSync(resolve(__dirname, "../../src/ui/tokens.css"), "utf8");

// 去註解後的內容：宣告解析與「舊色碼不得再出現」的斷言都用它（註解裡可以講歷史）。
const strippedCss = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** 抓出一個選擇器塊的宣告表（--名: 值）。 */
function declarationsOf(selectorPattern: RegExp): Map<string, string> {
  const match = strippedCss.match(selectorPattern);
  if (match === null) throw new Error(`tokens.css 找不到選擇器塊：${selectorPattern}`);
  const map = new Map<string, string>();
  for (const decl of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    map.set(decl[1], decl[2].trim());
  }
  return map;
}

// :root 塊（後面不能緊接 [ ——那是深色塊）；深色塊選擇器固定。
const rootDecls = declarationsOf(/:root\s*\{([^}]*)\}/);
const darkDecls = declarationsOf(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/);

// 系統跟隨塊：還沒蓋 data-theme 印章時，深色靠 @media 跟隨系統喜好。
// 這裡抓出整段內文（含 color-scheme）與其中的自訂屬性宣告表。
const MEDIA_DARK_PATTERN =
  /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/;
const mediaDarkDecls = declarationsOf(MEDIA_DARK_PATTERN);
const mediaDarkBody = strippedCss.match(MEDIA_DARK_PATTERN)?.[1] ?? "";

/** 語意鍵＝ --color-* 與 --shadow-*（其餘是原始值與間距，不參與對稱契約）。 */
function semanticKeys(decls: Map<string, string>): string[] {
  return [...decls.keys()].filter((k) => k.startsWith("--color-") || k.startsWith("--shadow-"));
}

/** 展開一層 var() 引用（語意層只允許引用原始值，不允許 var 套 var 鏈）。 */
function resolveValue(value: string, primitives: Map<string, string>): string {
  const ref = value.match(/^var\((--[a-z0-9-]+)\)$/i);
  if (ref === null) return value;
  const resolved = primitives.get(ref[1]);
  if (resolved === undefined) throw new Error(`引用了不存在的原始值：${value}`);
  return resolved;
}

const COLOR_PATTERN = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\([\d\s.,%]+\))$/i;
// 陰影：位移／模糊長度（0 可不帶單位）加一個 rgba 顏色。
const SHADOW_PATTERN = /^-?\d+(px)?( -?\d+(px)?)+ rgba?\([\d\s.,%]+\)$/i;

describe("tokens.css 三層契約", () => {
  it("淺色與深色的語意鍵集合完全對稱（不多不少）", () => {
    const light = semanticKeys(rootDecls).sort();
    const dark = semanticKeys(darkDecls).sort();
    expect(dark).toEqual(light);
    expect(light.length).toBeGreaterThan(0);
  });

  it("深色塊只覆寫語意層——不重定義任何原始值或間距", () => {
    const nonSemantic = [...darkDecls.keys()].filter(
      (k) => !k.startsWith("--color-") && !k.startsWith("--shadow-"),
    );
    expect(nonSemantic).toEqual([]);
  });

  it("兩塊的每個語意值展開後都是合法顏色（--shadow-* 為合法陰影）", () => {
    for (const decls of [rootDecls, darkDecls]) {
      for (const key of semanticKeys(decls)) {
        const value = resolveValue(decls.get(key)!, rootDecls);
        const pattern = key.startsWith("--shadow-") ? SHADOW_PATTERN : COLOR_PATTERN;
        expect(value, `${key}: ${value}`).toMatch(pattern);
      }
    }
  });

  it("TOKENS 引用的每個變數都存在於 tokens.css 的 :root", () => {
    for (const [name, value] of Object.entries(TOKENS)) {
      const varName = value.match(/^var\((--[a-z0-9-]+)\)$/)![1];
      expect(rootDecls.has(varName), `TOKENS.${name} → ${varName}`).toBe(true);
    }
  });

  it("品牌藍收斂：唯一強調色原始值是 #2d6cdf，舊藍 #2563eb 不得再出現", () => {
    expect(rootDecls.get("--blue-600")).toBe("#2d6cdf");
    expect(strippedCss).not.toContain("#2563eb");
  });
});

describe("印章蓋上前的系統跟隨塊（@media 深色）", () => {
  it("與 [data-theme=dark] 塊逐鍵逐值完全相同（不多不少、值也一致）", () => {
    expect(Object.fromEntries(mediaDarkDecls)).toEqual(Object.fromEntries(darkDecls));
    expect(mediaDarkDecls.size).toBeGreaterThan(0);
  });

  it("同樣宣告 color-scheme: dark（原生捲軸、表單控件才會跟著變深）", () => {
    expect(mediaDarkBody).toMatch(/color-scheme\s*:\s*dark\s*;/);
  });

  it("媒體塊只在還沒蓋印章時生效：選擇器必須帶 :not([data-theme]) 守門", () => {
    // 一旦有人把守門條件拿掉，明確選淺色的使用者在深色系統上會被媒體塊蓋回深色。
    const mediaBlocks = strippedCss.match(/@media[^{]*prefers-color-scheme:\s*dark[\s\S]*?\{\s*([^{]*)\{/g);
    expect(mediaBlocks, "tokens.css 應有且只有一個深色媒體塊").toHaveLength(1);
    expect(mediaBlocks![0]).toContain(":root:not([data-theme])");
  });
});
