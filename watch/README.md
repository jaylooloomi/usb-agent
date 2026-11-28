# USB 插入自動啟動

在自己的電腦連上 USB，從已確認的 USB Agent 套件執行一次登記。套件要放在磁碟根目錄的 `USBAgent` 資料夾。監聽器在目前的桌面帳號執行。Windows 只在收到磁碟掛載通知後檢查 USB；啟用時已插著的 USB 會等到卸載並重新掛載才開窗。macOS 和 Linux 目前每兩秒檢查掛載點，首次找到登記的 USB 即開窗。USB 持續插著時只開一次，拔掉後重新插入會再開。

| 平台 | 啟用 | 停用 |
| --- | --- | --- |
| Windows x64 | 雙擊 `watch/Enable-Windows.cmd` | 雙擊 `watch/Disable-Windows.cmd` |
| Apple Silicon macOS | `sh watch/setup-unix.sh enable` | `sh watch/setup-unix.sh disable` |
| Linux x64 | `sh watch/setup-unix.sh enable` | `sh watch/setup-unix.sh disable` |

登記會把 Agent 程式、推論引擎和設定複製到主機。日後插入 USB 只比對識別碼，執行主機副本，並把該 USB 的套件位置交給 Agent 作為草稿資料位置。識別碼可被複製，所以掃描到兩支相同識別碼的 USB 時會等待。更新套件或模型後，先停用再從新版套件啟用，讓主機更新副本。

已登記的主機也能用 `watch/refresh.mjs` 更新，保留原有登入項目和 USB 登記。先用 Node 執行 `watch/refresh.mjs stage <套件目錄>`，從回傳的 `test` 路徑試跑候選程式。再執行 `watch/refresh.mjs activate <版本 ID>`，此後新開的終端會使用新版。已開啟的終端繼續原本的工作。可用 `watch/refresh.mjs status` 查看目前版本，或用 `watch/refresh.mjs rollback` 切回上一版。

Windows 登入捷徑在目前使用者的 Startup 資料夾。macOS 使用使用者 LaunchAgent。Linux 使用 XDG 桌面登入啟動，需有支援的終端，掃描 `/media`、`/media/$USER`、`/run/media/$USER` 和 `/mnt` 的子目錄。停用會刪除登入項目和主機登記，保留主機副本、日誌及 USB 上的識別碼。要從 USB 拔除後停用，也可以用主機中 `launcher` 下的 Node 執行 `app/watch/watch.mjs disable`。

使用 Windows USB 套件的 Node 執行 `watch/watch.mjs status`，或在 Unix 使用 `sh watch/setup-unix.sh status` 查看登記狀態和日誌位置。公司管理的主機可能限制登入啟動、外接媒體執行或掛載位置。
