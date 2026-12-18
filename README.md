<h1 align="center">USB Agent 🔌</h1>

<p align="center">
  <b>把自己的地端助理帶在身上。</b><br>
  插上 USB，開啟終端，用繁中交代工作。Qwen 3.5 4B 在這台電腦上理解指令並選擇工具。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0-informational" alt="版本 0.1.0">
  <a href="#相容性"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey" alt="Windows、macOS、Linux"></a>
  <img src="https://img.shields.io/badge/model-Qwen%203.5%204B-6255d6" alt="Qwen 3.5 4B">
  <img src="https://img.shields.io/badge/inference-offline-21845c" alt="離線推論">
  <a href="#搭配使用"><img src="https://img.shields.io/badge/Codex-CLI-black" alt="Codex CLI"></a>
  <img src="https://img.shields.io/badge/lang-繁體中文-green" alt="繁體中文">
</p>

<p align="center"><img src="docs/usb-agent-hero.png" alt="把 USB 插進筆電，使用者開啟地端終端，開始處理檔案、試算表和網頁。" width="900"></p>

## 使用情境

| 情境 | 怎麼下 | 為什麼適合 |
|---|---|---|
| 📂 **在工作區找資料** | 「這個專案有沒有檔名含 README 的檔案？」 | 可以離線搜尋與讀取。 |
| 📊 **改一格 Excel** | `/excel write "銷售表.xlsx" "本月 業績" B2 42` | 直接更新現有 `.xlsx`。Windows 也能操作已開啟的活頁簿。 |
| 🌐 **開網站** | 「幫我開 YouTube」 | 使用主機已有的 Chrome、Edge 或 Chromium，開啟獨立瀏覽器工作階段。 |
| 📰 **追當日新聞** | 「Yahoo 今天前五則新聞，每則摘要並附來源」 | 連線讀取新聞，再由地端模型整理。 |
| 📝 **留一份報告** | 讀到資料後輸入 `/report` | 把已讀取的文字或查詢結果另存為 Markdown。 |
| 🩺 **Windows 電腦健檢** | 「幫我做一份電腦健檢報告」 | 查看 CPU、RAM、顯卡和 C、D 槽剩餘空間。報告可另存 Markdown。 |
| 💽 **檢查 Windows 磁碟空間** | `/storage space` | 查看 C、D 槽的使用量，或指定資料夾列出大檔。 |
| 🧹 **整理指定檔案** | `/storage move "C:\資料\舊資料.zip" "D:\歸檔"` | 搬移使用者指定的檔案，不覆寫目的地。 |
| 🛠️ **交辦開發任務** | `/codex-read 解釋登入流程` | 交給主機上已登入的 Codex CLI。 |

## 安裝

依平台啟動準備好的 USB 套件。手動開啟免登記，套件內含對應的 Node.js、推論引擎和模型權重。

### Windows x64

1. 將 USB 插上電腦，開啟套件目錄。
2. 雙擊 `Start-Windows.cmd`。預設工作目錄是目前使用者的家目錄。
3. 輸入 `/cd D:\我的專案` 切換工作目錄，再用繁中交代任務。也可以從終端執行 `Start-Windows.cmd "D:\我的專案"`。

### macOS（Apple Silicon）與 Linux x64

1. 將 USB 插上電腦，確認磁碟的掛載路徑。
2. 在終端執行對應指令，把下方的路徑換成實際位置。
3. 選定工作目錄後直接輸入需求。macOS 允許執行外接媒體上的程式時，也可開啟 `Start-macOS.command`。

```sh
# macOS（Apple Silicon）
sh "/Volumes/USB磁碟/USBAgent/Start-Unix.sh" "/工作目錄"

# Linux x64
sh "/USB掛載點/USBAgent/Start-Unix.sh" "/工作目錄"
```

### 其他

<details>
<summary><b>從原始碼製作 USB 套件</b></summary>

使用 PowerShell 7.4 以上版本。兩支封裝指令會下載固定版本的執行檔和權重，並核對雜湊。以下以 Windows 的封裝目錄為例，換成你的目的地。

```powershell
npm ci --omit=dev --ignore-scripts
./Package-USB.ps1 -Destination 'D:\USBAgent-Bundle'
./Package-Qwen.ps1 -Destination 'D:\USBAgent-Bundle'
```

目的地已有配套的執行檔和模型時，可用 `Package-USB.ps1 -SourceOnly -Destination <套件目錄>` 更新程式。

</details>

<details>
<summary><b>自用電腦的插入自動啟動</b></summary>

這個選項每台電腦各登記一次。Windows 雙擊 `watch/Enable-Windows.cmd` 啟用，用 `watch/Disable-Windows.cmd` 停用。macOS、Linux 在套件目錄執行 `sh watch/setup-unix.sh enable` 或 `sh watch/setup-unix.sh disable`。

Windows 登入後會監聽磁碟掛載通知，收到已登記 USB 的掛載事件時開啟一個終端。已登記的主機可更新程式並保留設定。 [自動啟動與更新說明](watch/README.md)

</details>

<details>
<summary><b>更換地端模型</b></summary>

預設權重是 `runtime/models/Qwen3.5-4B-Q4_K_M.gguf`，大小約 3.03 GB。手動從 USB 開啟會讀取 USB 上的權重，使用主機的 CPU 和記憶體推論。終端開啟後開始背景載入與暖機，可以先輸入。插入自動啟動則使用預先放到主機內部磁碟的程式與模型副本。

在 `config.json` 的 `models` 加入設定後，將 `active` 改為對應鍵值。舊的 `needle3` 保留為輕量選項。若已有可處理 OpenAI 格式工具呼叫的本機推論服務，可設定 `local-openai` 轉接器。端點使用本機回環位址。

```json
{
  "adapter": "local-openai",
  "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
  "model": "填入服務支援的模型名稱"
}
```

</details>

## 使用

開啟終端後，可以直接用繁中描述工作，也可輸入 `/help` 查看指令。有些工作需要指定工作目錄、檔名、工作表或網址。檔名或資料夾名稱含空格時，請用雙引號包住。

```text
/cd D:\我的專案
/list
/find README
/read notes/README.md
/move ["草稿.txt","notes/草稿.txt"]
/excel sheets "銷售表.xlsx"
/excel read "銷售表.xlsx" "本月 業績" A1:C3
/excel write "銷售表.xlsx" "本月 業績" B2 42
/browser open https://example.com
/browser read
/browser fill "#name" "王小明"
/browser click #save
/browser close
/network
/news
/search Node.js 官方文件
/report
/codex-read 解釋登入流程
/codex 修復登入測試
/drafts
/retry 草稿ID
/quit
```

Windows 上可把 `/excel` 換為 `/excel-live` 操作已開啟的 Excel。存檔前可在 Excel 核對變更。讀取公式時，直接操作 `.xlsx` 會看到 Excel 上次儲存的計算結果。

### Windows 電腦健檢

輸入「幫我做一份電腦健檢報告」可看 CPU、記憶體、顯卡和 C、D 槽的實測資料。說「幫我做電腦健檢，存成 Markdown」會把報告另存到目前工作目錄。短時間的 CPU 取樣用於了解當下負載，卡頓原因仍需要結合其他數據判斷。

也可用 `/health` 立刻執行唯讀檢查，或用 `/health save` 同時存成 Markdown。這兩條指令不用等模型暖機。

### 整理 Windows 磁碟

```text
/storage space
/storage space C:
/storage largest "D:\資料" 10
/storage clean C:
/storage move "C:\資料\舊資料.zip" "D:\歸檔"
```

- **先看空間。** `space` 可填 `C:` 或 `D:`，省略時顯示兩槽。`largest` 使用 C 槽或 D 槽的完整資料夾路徑，盤點大檔和子資料夾占用。
- **清指定暫存。** `clean` 的範圍是 Windows 系統槽上目前使用者的 `AppData\Local\Temp`，只處理最外層且至少七天未修改的 `.tmp` 或 `.temp` 檔。下載、資源回收筒、Windows 更新和快取各有其他管理方式。
- **搬一個指定檔案。** `move` 使用 C 槽或 D 槽的完整來源檔案路徑，以及已存在的完整目的資料夾路徑。搬移會校驗複製結果並保留目的地同名檔案。若只想知道可以怎麼清，使用 `space` 或 `largest`。

### 看結果

<p align="center"><img src="docs/usb-agent-result.png" alt="USB 助理在終端呈現資料夾、試算表和磁碟移轉的處理結果。" width="900"></p>

1. 看終端是否回報完成、跳過或失敗，以及處理的檔案或目的地。
2. 磁碟整理後用 `/storage space` 比較前後。新聞和檔案結果可再用 `/report` 另存為 Markdown。
3. Codex 交辦遇到 CLI 缺失、連線失敗或取消時，可用 `/drafts` 查看保存的任務。回到原工作目錄後用 `/retry` 重送。

同一個終端會記住最近五個已完成的對話回合。上一項工作只有一個連結時，可以接著說「把剛才那個連結打開」。有多個連結時，先指定要開哪一個。終端關閉後，這段記憶就會清除。

## 實戰驗證

| 測項 | 驗證內容 |
|---|---|
| 繁中工具選擇 | 離線測項包含網站、Excel、網路資訊和 Codex 交辦，核對工具與參數。 |
| 檔案與 Excel | 在測試工作目錄讀寫 `.xlsx`，測工作表、範圍、儲存格類型及既有公式。 |
| 瀏覽器 | 對測試網頁執行開啟、讀取、填寫、點擊與關閉。 |
| 模型 | 用同一組繁中指令與固定的新聞正文比較多個本機模型。Qwen 3.5 4B 在首輪九句判斷全數符合預期。 |
| Windows 磁碟 | 用合成暫存檔和測試資料夾檢查範圍限制、保留期限及搬移結果。 |

詳細數字及測試條件見 [模型實測與加速報告](MODEL-BENCHMARK.md)。

## 為什麼

換一台電腦時，工作環境和可用工具都可能不同。USB Agent 把地端模型、操作工具和終端帶在同一個套件，在相容的電腦上可以用繁中查文件、改試算表或整理資料。要處理網站資訊時再連線查詢，要寫程式時可以把工作交給 Codex。

## 運作方式

<p align="center"><a href="#使用"><img src="docs/usb-agent-demo.png" alt="示意流程，從插入 USB、開啟終端到取得工作結果。" width="640"></a><br><sub>▶ 點圖查看終端指令</sub></p>

```text
插上 USB 並開啟終端
   │
   ▼
載入地端模型 → 接收繁中需求 → 選擇工具及參數
   │
   ├─ 本機工具 → 讀檔、寫試算表、整理 Windows 磁碟
   ├─ 網頁工具 → 開網站、搜尋或擷取新聞
   └─ 明確派給 Codex → 以目前工作目錄交辦
   │
   ▼
顯示結果，可以另存支援的查詢結果為 Markdown
```

- **地端模型**判斷使用者想做什麼。工具層驗證工作路徑和參數，再執行實際操作。
- **離線工作**包括地端推論、工作目錄內的文件操作和 `.xlsx` 讀寫。
- **連線工作**包括打開網站、搜尋新聞，以及派給 Codex 的工作。新聞會嘗試讀取正文後逐則摘要，取不到正文或摘要時會在結果中標明。

## 搭配使用

| 搭配 | 怎麼一起用 |
|---|---|
| Microsoft Excel | 用 `/excel-live` 操作 Windows 版 Excel 已開啟的活頁簿。 |
| Chrome、Edge 或 Chromium | 用 `/browser` 開啟獨立工作階段，讀取、填表或點擊目前的網頁。 |
| Codex CLI | 用 `/codex-read` 讀取工作區資訊，或用 `/codex` 讓已登入的 CLI 修改工作區。可用 `USBAgentCodex` 指定執行檔。 |
| Windows 磁碟空間管理 | USB Agent 盤點空間和指定資料夾，Windows 設定仍可管理其他清理類別。 |

## 相容性

| 環境 | 支援範圍 |
|---|---|
| Windows x64 | 手動啟動、可選插入自動啟動、Windows 磁碟整理和已開啟的 Excel。 |
| Apple Silicon macOS | 手動啟動或選擇自動啟動，可使用地端模型和跨平台工具。 |
| Linux x64 | 手動啟動或選擇自動啟動，可使用地端模型和跨平台工具。 |
| Intel Mac、其他 CPU 架構 | 目前沒有隨附對應的完整套件。 |

## 內容物

| 路徑 | 用途 |
|---|---|
| `Start-Windows.cmd`、`Start-macOS.command`、`Start-Unix.sh` | 各平台手動啟動入口。 |
| `agent.mjs`、`config.json`、`tools.json` | 終端、設定與核心工具說明。 |
| `src/` | 本機推論、Codex、Excel、瀏覽器、報告和磁碟整理工具。 |
| `watch/` | 可選的 USB 插入啟動與版本更新。 |
| `Package-USB.ps1`、`Package-Qwen.ps1` | 建立可攜套件，還原模型和執行檔。 |
| `test/` | 端到端測試、工具測試和模型路由測試。 |
| `PLAN.md` | 開發規劃及預定驗收項目。 |

## 常見問題

**每台電腦都要先登記？** 只有插入自動啟動需要。準備好的 USB 套件可直接手動開啟。

**Windows 一定要安全退出 USB 嗎？** 設成「快速移除」時，等儲存報告、搬檔、複製或其他寫入完成就可以直接拔。設定為「更佳效能」時，請先安全退出。 [Microsoft USB 移除政策](https://learn.microsoft.com/windows/client-management/client-tools/change-default-removal-policy-external-storage-media/)

**檔案會交給雲端嗎？** 檔案和試算表工具在本機執行。明確交給 Codex 時，已登入的 CLI 會在指定工作目錄接到任務。網站和新聞查詢會連到相應的服務。

**清 C 槽時會整理哪些檔案？** 目前使用者系統槽暫存資料夾最外層、至少七天未修改的 `.tmp` 和 `.temp` 檔。D 槽大檔會先列出，指定來源和目的地後才搬移。

**為什麼開啟後要等？** 地端模型需先從磁碟載入並暖機。就緒後可沿用同一個推論程序。

## 限制

- 公司管理的電腦可能限制外接媒體、啟動登記和瀏覽器操作。
- Excel 內建工具適用於 `.xlsx` 和單格寫入。PowerPoint 可交由已登入的 Codex 處理，目前無內建編輯工具。
- `/browser open` 接受 HTTP 或 HTTPS 網址及已設定的網站名稱。本機 HTML 可直接用主機的瀏覽器從檔案管理員開啟。
- 磁碟工具目前適用於 Windows。選取資料夾可能受權限或盤點範圍限制。清暫存實際可釋出多少空間取決於保留期限、目前存取權和檔案是否正被使用。

## 硬體原型構想（尚未實作）

參考 [Jarvis Arc](https://github.com/TKasperczyk/jarvis-arc) 的 ESP32-S3 語音按鍵與狀態顯示，研究是否能做成 USB Agent 的選配配件。現有 USB 套件、本機 Qwen 和終端用法不變。

- **按下才收音。** 使用者先手動開啟 USB Agent，硬體只接收主動按鍵觸發的語音，並顯示聆聽、處理、完成或失敗。
- **先做一個唯讀任務。** 例如說「查 D 槽剩餘空間」，由 Windows 上的 USB Agent 查詢；硬體收到實際結果後才顯示完成。
- **不做自動接管。** 不採用自動注入鍵盤指令、遠端 Shell 或非官方 Skydive 接法。拔線就停止接收新指令。

## 貢獻

歡迎提出可重現的問題或 PR。先執行 `npm ci --omit=dev --ignore-scripts`，在準備好的套件上執行 `node test/usb.e2e.mjs <套件目錄>`。可加 `--browser` 測試主機的 Chromium 系瀏覽器，或加 `--live-codex` 在暫存工作目錄測試已登入的 Codex。用 `node test/qwen-routing.mjs <套件目錄>` 測試繁中工具選擇。

## 授權

USB Agent 專案目前未附獨立授權檔。套件內的推論引擎、權重和其他執行檔各依隨附的授權文件。
