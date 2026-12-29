# Echo

> 通用刷題遊戲引擎 — 把刷題變成有回饋感的遊戲,題庫可自由替換。

線上版本 v1.2.11。

---

## 這是什麼

Echo 是一個純前端的刷題遊戲。核心是遊戲外殼(連擊、生命值、特效、留存系統),題庫是可替換的資料。你可以用預設題庫、上傳自己的 JSON、或用 AI 把筆記生成題庫。沒有後端、不需註冊、資料全存在你自己的裝置。

打開時顯示 `Echo`,載入題庫後標題變成 `Echo · {題庫名}`。

---

## 主要功能

- **七種模式**:標準、進階、限時、極限、錯題本、AI 幻影、申論挑戰
- **遊戲化**:連擊加分、愛心生命值、賭注模式、打擊感特效、分級慶祝
- **留存系統**:連續登入月曆、每日任務、幽靈對手(跟過去的自己賽跑)
- **統計**:圖鑑矩陣(每題掌握度)、歷史紀錄排行
- **AI 功能**(需自備 API Key):解讀題目、即時生題、生成題庫、申論評分
- **題庫管理**:上傳、格式驗證、持久化、多題庫切換、刪除
- **三主題**:暗夜、紙感、霓虹,可即時切換
- **新手導覽**：首次開啟可以直接用內建範例試玩。

## 加入主畫面

- iPhone 用 Safari 開啟 Echo，從分享選單選「加入主畫面」。若有「打開為網頁 App」選項，請開啟。 [Apple 說明](https://support.apple.com/zh-tw/guide/iphone/iphea86e5236/ios)
- Android 用 Chrome 開啟 Echo，從「更多」選單找「安裝」。 [Chrome 說明](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=zh-Hant)
- 第一次開啟請保持連線，讓 Echo 備妥離線資料。之後可離線練習範例和已儲存的題庫，AI 功能需要網路。
- 主選單出現「立即更新」時，可點按載入新版本。答題時會等你回到主選單。

---

## 技術棧

React 18 + TypeScript + Vite + Tailwind CSS + lucide-react。AI 使用 Gemini(可擴充其他供應商)。純前端,無後端。

---

## 開發

```bash
npm install
npm run dev      # 開發伺服器
npm run build    # 建置(tsc + vite)
```

建置檢查使用 `npx tsc -b && npm run build`。如需跑 390px 手機瀏覽器流程，使用 Node 24+ 和 Chrome 或 Chromium。

```bash
npm run build
node scripts/daily-smoke.mjs --build-dir dist --out /tmp/echo-smoke
```

Smoke 預設用本機 `dist`，模擬 390px 手機觸控、鍵盤、200% 文字、伺服器中斷與換版。每日 GitHub Actions 也會建置後執行。測已發布的同版 UI 可改用 `--url`，離線與換版只在本機測試。

---

## 題庫格式

```json
{
  "bankId": "唯一識別碼",
  "displayName": "顯示名稱",
  "name": "完整名稱",
  "questions": [
    { "id": "q1", "question": "題目", "options": ["A","B","C","D"], "answer": 0, "explanation": "說明" },
    { "id": "e1", "type": "essay", "question": "申論題", "options": [], "answer": 0, "rubric": "評分要點" }
  ]
}
```

在「題庫管理」選「已有題目」或「只有教材」，把指令和 PDF／照片交給 Gemini，再把回覆複製回 Echo 匯入。也可以用其他 AI，或上傳 JSON 檔。

---

## 隱私

所有資料(進度、錯題、紀錄、設定、API Key)僅儲存在使用者本機的 localStorage,不上傳任何伺服器。AI 功能由使用者瀏覽器直接呼叫,金鑰不經過第三方。

---

## 文件

- `SRS_軟體需求規格書.md` — 系統需求規格
- `PRD_產品需求文件.md` — 產品定位與範圍
- `RELEASE_NOTES_版本紀錄.md` — 版本演進
- `echo_handover.md` — 技術交接規格書
- `互動導覽教學_實作說明.md` — 導覽功能實作細節
