# USB Agent

USB 帶著 Qwen3.5-4B 量化權重、地端推論引擎、Node.js、工具程式和設定。預設用 Qwen 理解繁中口語和選擇工具。離線可以聊天、查找與搬移檔案、操作 `.xlsx`，也能查自己的網路設定。Codex 使用主機上的 CLI 和登入狀態。瀏覽器工具使用主機上的 Chrome、Edge 或 Chromium。

| 電腦 | 手動開啟 |
| --- | --- |
| Windows x64 | 雙擊 `Start-Windows.cmd`，或從終端執行 `Start-Windows.cmd "D:\我的專案"`。 |
| Apple Silicon Mac | 在終端執行 `sh "/Volumes/USB磁碟/USBAgent/Start-Unix.sh" "/工作目錄"`。外接媒體允許執行時，也可用 `Start-macOS.command`。 |
| Linux x64 | 執行 `sh "/USB掛載點/USBAgent/Start-Unix.sh" "/工作目錄"`。 |

Windows 預設從使用者目錄開始，Unix 從終端目前目錄開始。用 `/cd 路徑` 切到工作目錄後再派工。USB 手動開啟不需另外裝 Node.js。Intel Mac 與其他 CPU 架構目前沒有隨附對應的整包。公司管理的主機仍可能限制執行外接媒體。

## 終端指令

可直接輸入「這個專案裡有沒有檔名帶 README 的東西」、「我想去油管看看，幫我開一下」、「看看這台電腦拿到哪個 IP」或「用 Codex 幫我修這個專案的登入測試」。模型會依意思選擇工具或回覆，缺少必要資訊時會詢問。已支援的操作會直接執行。輸入 `/help` 可查看對應的手動指令。

| 工作 | 指令範例 |
| --- | --- |
| 查找和讀取 | `/list`、`/find README`、`/read notes/README.md` |
| 搬移 | `/move ["草稿.txt","notes/草稿.txt"]`，既有目的檔會保留。 |
| Codex | `/codex 修復登入測試`、`/codex-read 解釋登入流程` |
| 草稿 | `/drafts`、`/retry 草稿ID`。重送前先回到原工作目錄。 |
| Excel 檔案 | `/excel sheets "銷售表.xlsx"`、`/excel read "銷售表.xlsx" "本月 業績" A1:C5`、`/excel write "銷售表.xlsx" "本月 業績" B2 42` |
| Windows 已開啟的 Excel | 把 `/excel` 改成 `/excel-live`，指定同一份工作簿，修改後在 Excel 內檢查並儲存。 |
| 瀏覽器 | `/browser open https://example.com`、`/browser read`、`/browser fill "#name" "王小明"`、`/browser click #save`、`/browser close` |
| 本機網路資訊 | `/network`。Windows 同時顯示原生 `ipconfig` 的結果。 |
| Markdown 報告 | 先查網路或讀文字檔，再說「把剛剛的結果整理成 Markdown，幫我打開」，或輸入 `/report`。 |

Excel 寫入接受 JSON 文字、數字、布林或 `null`，每次寫一格。直接操作檔案時，公式讀到的是 Excel 上次計算後儲存的值。瀏覽器使用獨立工作階段，網頁文字只回到終端。新網站可用完整網址、網域或已設定的常用網站名稱開啟。

明確要求交給 Codex 時，Agent 顯示原句與工作目錄後就連線。可用 `/codex-read` 唯讀，或用 `/codex` 允許修改工作區。若缺少 CLI、連線失敗或取消，任務會保留成草稿。程式會找 PATH 中的原生 Codex CLI，也支援 Windows Codex 桌面版附帶的 CLI。若有多個版本，可將 `USBAgentCodex` 設為指定原生執行檔的絕對路徑。執行中的 Codex 可按 Ctrl+C 取消。

## 插入自動啟動

只在自己的電腦登記一次。Windows 雙擊 `watch/Enable-Windows.cmd`，停用用 `watch/Disable-Windows.cmd`。Mac/Linux 執行 `sh watch/setup-unix.sh enable` 或 `disable`。登入後，監聽器在約兩秒內偵測已登記 USB，持續插著時開一個終端。每台主機有各自的登記。詳細行為見 [自動啟動說明](watch/README.md)。

## 更換地端模型

預設模型檔是 `runtime/models/Qwen3.5-4B-Q4_K_M.gguf`，約 3.03 GB。第一次輸入自然語句時會從 USB 載入權重，後續工作沿用本機推論程序。在 `config.json` 的 `models` 下可新增模型、設定權重和各平台引擎，再改 `active`。舊的 `needle3` 保留為輕量選項。

若改用已在電腦上執行、支援 OpenAI 格式工具呼叫的推論服務，可新增如下設定，並把 `active` 改成 `local`。此轉接器只接收 loopback 位址，例如本機 llama.cpp 或 Ollama 提供的相容端點。

```json
{
  "adapter": "local-openai",
  "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
  "model": "填入服務支援的模型名稱"
}
```

啟用插入啟動的主機使用安裝時的程式與模型副本。可用 [更新工具](watch/README.md) 換版並保留 USB 登記。

## 重建與測試

在原始碼目錄使用 PowerShell 7，先執行 `npm ci --omit=dev --ignore-scripts`，再執行 `./Package-USB.ps1 -Destination <USB上的USBAgent目錄>` 和 `./Package-Qwen.ps1 -Destination <USB上的USBAgent目錄>`。封裝會下載並核對固定版本的模型與執行檔。已有正確執行檔時，可用 `-SourceOnly` 更新程式。測試可用 `node test/usb.e2e.mjs <套件目錄>`，加 `--browser` 可測真實 Chromium 系列瀏覽器，加 `--live-codex` 會在獨立暫存工作目錄跑一次已登入的 Codex。用 `node test/qwen-routing.mjs <套件目錄>` 可測實際繁中選工具。
