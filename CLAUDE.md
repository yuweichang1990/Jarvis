# 處理原則

- Keep the first pass thin, modular, and architecture-first.
- Summarize plan first, then inspect repo, then implement.
- Consistency first: canonical 路徑、欄位名、術語一旦變更，應同步更新 source code / docs / demo / spec；除非明確要求相容，否則不要長期保留雙軌命名。
- Decisions, 討論過程中我回覆的重要決策, 按照 ./docs/decisions/README.md 的規範記錄

## 文件放置原則

- `/docs`:
  - 放與我溝通、幫助我理解設計、用來評估是否採用的說明文件
  - 這些文件預設是給我閱讀與討論用
- `/spec`:
  - 放正式規格、公開合約、測試案例與會影響後續開發協作的資訊
  - 這些文件是未來所有開發與協作者都應依循的基準

# General Rules

- Write docs / comments / answer (in chat) in Traditional Chinese (zh-TW) please.

# Repo Structures

- /docs:    說明文件
- /spec:    規格文件
- /src:     source code；預設技術棧為 shell＋agent skill＋HTML/JS＋Python，除非其他程式語言有明顯優勢（2026-07-03 拍板，見 docs/decisions/）
- README.md 