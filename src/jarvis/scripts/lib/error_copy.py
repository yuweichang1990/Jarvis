"""錯誤白話翻譯層（決策 docs/decisions/2026-07-12-error-plain-language-layer.md）。

白話導讀：第三方函式庫（jsonschema、mermaid-cli）丟出來的英文錯誤，不能直接
出現在使用者眼前。這個模組把「錯誤的分類」翻成一句白話（保留出錯欄位的路徑），
英文原文則留給第二行「原文：…」當日誌。認不得的錯誤 fail-closed 回一句誠實的
通用句，絕不亂編。

兩行制信封（技能形態各腳本 stderr 的輸出約定）：
    第一行：白話句（可轉述給使用者）
    第二行：原文：<原始錯誤壓成一行>（留在終端當日誌，不進對話）

映射鎖定「錯誤的分類鍵」——jsonschema 的 e.validator（required、enum、type…）
與 mmdc 錯誤的類別關鍵字——不比對英文全句字面；第三方函式庫升版換措辭，
翻譯不會跟著壞。全部是決定性純函式：同樣輸入永遠得到同樣輸出。
"""
from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any, Callable, Iterable

if TYPE_CHECKING:  # 只在型別檢查時引用，執行期不依賴 jsonschema
    from jsonschema.exceptions import ValidationError

# 未知錯誤類別的誠實保底句（拍板文案，勿改字）
GENERIC_FALLBACK = (
    "這步的資料檢查沒過，原因寫在下一行的原文裡——照原文修一下再送一次。"
)

# 兩行制信封第二行的固定前綴
RAW_PREFIX = "原文："

# 白話句裡最多列幾個出錯欄位路徑（再多就只計總數，細節看原文）
_MAX_LISTED_PATHS = 5


# ─────────────────────────────────────────────────────────────────────────────
# 兩行制信封
# ─────────────────────────────────────────────────────────────────────────────


def flatten_raw(raw: str) -> str:
    """把多行原文壓成一行（信封第二行必須是單行日誌）。"""
    return " ".join(seg.strip() for seg in raw.splitlines() if seg.strip())


def envelope(plain: str, raw: str) -> str:
    """組出兩行制信封：第一行白話句、第二行「原文：<單行原文>」。"""
    return f"{plain}\n{RAW_PREFIX}{flatten_raw(raw)}"


def split_envelope(message: str) -> "tuple[str, str | None]":
    """把（可能是）兩行制信封的訊息拆回（白話句, 原文或 None）。

    給只拿得到 str(exc) 的呼叫端用：訊息裡有「原文：」開頭的行時，
    該行之前的內容是白話句、該行內容是原文；沒有時整段視為白話句
    （原文回 None），對「本來就是白話」的錯誤不損傷。
    """
    lines = message.splitlines()
    for i, line in enumerate(lines):
        if i > 0 and line.startswith(RAW_PREFIX):
            return "\n".join(lines[:i]), line[len(RAW_PREFIX):]
    return message, None


# ─────────────────────────────────────────────────────────────────────────────
# jsonschema ValidationError → 白話句（鎖定 e.validator 分類鍵）
# ─────────────────────────────────────────────────────────────────────────────


def json_path(parts: Iterable[Any]) -> str:
    """把 jsonschema 的 absolute_path 轉成 $.a[0].b 形式（與 lib.schema 同一套）。"""
    out = "$"
    for p in parts:
        out += f"[{p}]" if isinstance(p, int) else f".{p}"
    return out


_TYPE_ZH: dict[str, str] = {
    "object": "一組欄位（大括號 {…}）",
    "array": "一份清單（中括號 […]）",
    "string": "文字（要加引號）",
    "number": "數字",
    "integer": "整數",
    "boolean": "true 或 false",
    "null": "null",
}


def _required_names(error: Any) -> list[str]:
    """找出 required 錯誤缺的欄位名。

    先從訊息開頭的引號字（'x' is a required property）取單一欄位名，
    並比對 validator_value 驗證；取不到就退回「必填清單 − 實際欄位」的
    集合差（不依賴訊息措辭，函式庫升版也不會壞）。
    """
    req = error.validator_value if isinstance(error.validator_value, list) else []
    msg = getattr(error, "message", "")
    if isinstance(msg, str) and msg.startswith("'") and msg.count("'") >= 2:
        name = msg.split("'")[1]
        if name in req:
            return [name]
    inst = error.instance if isinstance(error.instance, dict) else {}
    return [k for k in req if k not in inst]


def _sentence_required(path: str, error: Any) -> str:
    names = _required_names(error)
    if names:
        listed = "、".join(f"「{n}」" for n in names)
        return f"{path} 少了必填欄位 {listed}，補上再送一次。"
    return f"{path} 少了必填欄位，補上再送一次。"


def _sentence_enum(path: str, error: Any) -> str:
    allowed = error.validator_value if isinstance(error.validator_value, list) else []
    listed = "、".join(str(v) for v in allowed)
    return f"{path} 的值不在允許的清單裡，只能填：{listed}。"


def _sentence_type(path: str, error: Any) -> str:
    vv = error.validator_value
    expected = vv if isinstance(vv, list) else [vv]
    zh = "或".join(_TYPE_ZH.get(str(t), str(t)) for t in expected)
    return f"{path} 的資料型別不對，這裡要填{zh}。"


def _sentence_maximum(path: str, error: Any) -> str:
    return f"{path} 的數值太大了，最多只能是 {error.validator_value}。"


def _sentence_minimum(path: str, error: Any) -> str:
    return f"{path} 的數值太小了，至少要是 {error.validator_value}。"


def _sentence_exclusive_maximum(path: str, error: Any) -> str:
    return f"{path} 的數值太大了，必須小於 {error.validator_value}。"


def _sentence_exclusive_minimum(path: str, error: Any) -> str:
    return f"{path} 的數值太小了，必須大於 {error.validator_value}。"


def _sentence_additional_properties(path: str, error: Any) -> str:
    props = error.schema.get("properties", {}) if isinstance(error.schema, dict) else {}
    inst = error.instance if isinstance(error.instance, dict) else {}
    extras = sorted(k for k in inst if k not in props)
    if extras:
        listed = "、".join(f"「{k}」" for k in extras)
        return f"{path} 裡有不認得的欄位 {listed}，拿掉再送一次。"
    return f"{path} 裡有不認得的欄位，拿掉多出來的欄位再送一次。"


def _sentence_min_length(path: str, error: Any) -> str:
    if error.validator_value == 1:
        return f"{path} 不能是空字串，填點內容再送一次。"
    return f"{path} 的文字太短，至少要 {error.validator_value} 個字。"


def _sentence_max_length(path: str, error: Any) -> str:
    return f"{path} 的文字太長，最多 {error.validator_value} 個字。"


def _sentence_min_items(path: str, error: Any) -> str:
    return f"{path} 這份清單的項目太少，至少要 {error.validator_value} 個。"


def _sentence_max_items(path: str, error: Any) -> str:
    return f"{path} 這份清單的項目太多，最多 {error.validator_value} 個。"


def _sentence_pattern(path: str, error: Any) -> str:
    return f"{path} 的內容格式不對，照規定的樣式填好再送一次。"


def _sentence_const(path: str, error: Any) -> str:
    return f"{path} 只能填 {error.validator_value}。"


_VALIDATOR_SENTENCES: dict[str, Callable[[str, Any], str]] = {
    "required": _sentence_required,
    "enum": _sentence_enum,
    "type": _sentence_type,
    "maximum": _sentence_maximum,
    "minimum": _sentence_minimum,
    "exclusiveMaximum": _sentence_exclusive_maximum,
    "exclusiveMinimum": _sentence_exclusive_minimum,
    "additionalProperties": _sentence_additional_properties,
    "minLength": _sentence_min_length,
    "maxLength": _sentence_max_length,
    "minItems": _sentence_min_items,
    "maxItems": _sentence_max_items,
    "pattern": _sentence_pattern,
    "const": _sentence_const,
}


def translate_validation_error(error: "ValidationError") -> str:
    """把單條 jsonschema ValidationError 翻成一句白話（一定含欄位路徑）。

    鎖定 error.validator 分類鍵挑句型；認不得的分類 fail-closed 回
    「沒通過資料檢查」的誠實句（仍保留路徑，細節交給原文行）。
    """
    path = json_path(error.absolute_path)
    builder = _VALIDATOR_SENTENCES.get(str(error.validator))
    if builder is None:
        return f"{path} 的內容沒通過資料檢查（規則：{error.validator}），細節見原文。"
    return builder(path, error)


# ─────────────────────────────────────────────────────────────────────────────
# 已格式化的 SchemaValidationError 訊息 → 白話句（只認自家 $ 路徑，不碰英文）
# ─────────────────────────────────────────────────────────────────────────────

_PATH_CHARS = frozenset(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-[]"
)


def extract_field_paths(text: str) -> tuple[str, ...]:
    """從錯誤文字裡抽出自家格式的 JSON 欄位路徑（$、$.a、$[0].b），去重保序。

    路徑是 lib.schema 自己產生的機器格式，掃它不算比對英文句面。
    """
    found: list[str] = []
    i = 0
    while i < len(text):
        if text[i] != "$":
            i += 1
            continue
        j = i + 1
        while j < len(text) and text[j] in _PATH_CHARS:
            j += 1
        token = text[i:j].rstrip(".")
        if (token == "$" or token.startswith("$.") or token.startswith("$[")) and (
            token not in found
        ):
            found.append(token)
        i = j
    return tuple(found)


def _subject_prefix(subject: str) -> str:
    """主詞結尾是英數時補半形空格（「signal 的」比「signal的」好讀）。"""
    if subject and subject[-1].isascii() and subject[-1].isalnum():
        return subject + " "
    return subject


def plain_schema_sentence(raw: str, subject: str = "這步") -> str:
    """把 SchemaValidationError 的字串訊息翻成一句白話，欄位路徑絕不遺失。

    raw 裡抽得到 $ 路徑就逐一點名（最多 _MAX_LISTED_PATHS 個）；
    一個都抽不到就 fail-closed 回通用保底句。
    """
    paths = extract_field_paths(raw)
    if not paths:
        return GENERIC_FALLBACK
    listed = "、".join(paths[:_MAX_LISTED_PATHS])
    more = (
        f"（共 {len(paths)} 個出錯欄位，其餘見原文）"
        if len(paths) > _MAX_LISTED_PATHS
        else ""
    )
    return (
        f"{_subject_prefix(subject)}的資料檢查沒過，出錯的欄位："
        f"{listed}{more}；怎麼修，隨附的原文有寫。"
    )


# ─────────────────────────────────────────────────────────────────────────────
# mmdc（mermaid-cli）錯誤 → 白話句（鎖定類別關鍵字）
# ─────────────────────────────────────────────────────────────────────────────


def _digits_after(text: str, keyword: str) -> str:
    """取 keyword 之後緊接的一串數字（沒有就回空字串）。"""
    idx = text.find(keyword)
    if idx < 0:
        return ""
    rest = text[idx + len(keyword):].lstrip()
    digits = ""
    for ch in rest:
        if not ch.isdigit():
            break
        digits += ch
    return digits


def translate_mmdc_error(raw: str) -> str:
    """把 mmdc 的一行錯誤摘要翻成白話（拍板文案）；認不得就回通用保底句。"""
    low = raw.lower()
    if "parse error on line" in low:
        n = _digits_after(low, "parse error on line")
        if n:
            return f"第 {n} 行的圖語法寫錯了，修這行再交一次"
        return GENERIC_FALLBACK
    if "unknowndiagramerror" in low or "no diagram type detected" in low:
        return "這種圖的開頭宣告不認得"
    if "timeout" in low or "timed out" in low or "puppeteer" in low:
        return "圖渲染器沒回應"
    return GENERIC_FALLBACK


# ─────────────────────────────────────────────────────────────────────────────
# JSON 解析錯誤 → 白話句（鎖定例外類別的 lineno/colno 屬性，不碰訊息字面）
# ─────────────────────────────────────────────────────────────────────────────


def translate_json_decode_error(exc: json.JSONDecodeError) -> str:
    """把 json.JSONDecodeError 翻成指得出位置的白話片語（不含句號，供組句）。"""
    return (
        f"第 {exc.lineno} 行第 {exc.colno} 個字附近的 JSON 寫壞了"
        "（常見是少逗號、多逗號或引號沒關好）"
    )
