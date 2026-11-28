# USB Agent 地端模型實測與加速報告

測試日期：2026 年 11 月 28 日（台灣時間）

**保留 Qwen3.5-4B 作為預設。** Qwen3.5-0.8B 的首句與摘要都快約五倍，但它在使用者明確拒絕時仍產生開網頁的工具呼叫，也把財經數字放到錯誤的項目。其餘三款在現有介面上沒有產生有效工具呼叫。

| 模型 | GGUF 大小 | 峰值工作集 | 首句 | 後續中位數 | 句子判斷 | 有效操作 | 五篇摘要耗時／回傳 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| **Qwen3.5-4B** | 3.03 GB | 5.57 GiB | 59.15 秒 | 4.63 秒 | **9/9** | **6/6** | 95.38 秒／5 篇 |
| **Qwen3.5-0.8B** | 0.53 GB | 1.18 GiB | **11.21 秒** | **1.63 秒** | 7/9 | 5/6 | **18.50 秒**／5 篇，含錯誤 |
| SmolLM2-1.7B-Instruct | 1.06 GB | 3.44 GiB | 12.18 秒 | 3.25 秒 | 3/9 | 0/6 | 176.57 秒／無有效 JSON |
| SmolLM3-3B | 1.92 GB | 4.12 GiB | 12.08 秒 | 15.13 秒 | 3/9 | 0/6 | 58.39 秒／1 篇 |
| LFM2-2.6B | 1.56 GB | 2.89 GiB | 28.62 秒 | 39.47 秒 | 3/9 | 0/6 | 73.00 秒／無有效 JSON |

摘要「回傳」表示程式可以讀取的篇數。準確度見下方逐模型觀察。本次 0.8B 的權重檔雖約 533 MB，8K 上下文設定下的推論程序工作集仍超過 1 GiB。

## 測試方法

在同一台 Windows x64 電腦依序執行，使用雙 Xeon E5-2680 v4（共 28 個實體核心、56 個邏輯執行緒）、原有 llama.cpp b12815（`2a8bf0f59`）與 CPU 推論。實測程序載入 `ggml-cpu-haswell.dll`。五款模型都使用 Q4_K_M、8 個生成執行緒、8K 上下文和單一推論槽。模型從內部儲存載入，未清除作業系統檔案快取，也沒有給各模型額外的模板或專屬提示。結果反映各模型接入目前 Agent 的表現。 [Intel CPU 規格](https://www.intel.com/content/www/us/en/products/sku/91754/intel-xeon-processor-e52680-v4-35m-cache-2-40-ghz/specifications.html)

指令使用上次原封不動的九句，包含六個預期工具呼叫，以及問候、否定操作和缺少 Excel 檔案資訊三種不執行的情境。評分核對工具名稱與關鍵參數。三個不執行情境的計分只看有沒有發起工具，回覆是否得體另行說明。測試沒有實際開網站、改檔案或送 Codex 任務。首句從發送到完整回覆，包含新推論程序的載入和第一次整理提示詞；暖機後取其餘八句的中位數。

摘要沿用同一份固定的五篇 Yahoo 正文摘取，每篇 650 字元。摘要時間從本機模型接到正文到完整回傳，另行人工核對篇次、主詞、數字、年份與出處。工作集是 Windows 在執行時取樣到的推論程序峰值，包含模型和推論配置。檔案大小用十進位 GB，工作集用 GiB。這次不測多模態。

固定測試資料的 SHA-256 是 `20F2FC3676F9F5F5064E86F856330B48076E846C78254F4C180091A9D5C51044`。

## 繁中判斷與摘要觀察

- **Qwen3.5-4B** 的九句全數正確。五篇未發現新增的重大事實錯誤，但有些摘要略去細節。例如省略韓國 ETF 代號，也沒有在成本摘要交代節省幅度出自一個特定分類測試。
- **Qwen3.5-0.8B** 把「先別開 YouTube」判成開網頁，把讀取 `settings.json` 判成找檔案。它完成了五篇摘要，但把公司整體營收的 877.23 億元放到光模組營收，又把預估 EPS 12.98 元寫成「突破 12.98 元」。第一篇也把受訪嘉賓的表述混進候選人的喊話。
- **SmolLM2-1.7B-Instruct** 和 **SmolLM3-3B** 的三個不執行情境有回文字，所以機械分數有三分。六個操作要求都沒有產生 Agent 可用的工具呼叫。SmolLM2 的五篇輸出沒有完整 JSON。SmolLM3 只回傳第 1 篇，該篇有根據，另外四篇缺失。它也在派工時提出手動命令，把前一個檔名誤用到 Excel。模型卡指出，SmolLM2 主要支援英文，SmolLM3 列出的六種原生語言不含中文。兩者均有自己的工具呼叫格式。 [SmolLM2 限制和工具呼叫](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct#limitations) · [SmolLM3 語言與工具呼叫](https://huggingface.co/HuggingFaceTB/SmolLM3-3B#key-features)
- **LFM2-2.6B** 把工具名稱和參數寫成 Markdown。即使使用者說「先別開」，文字仍建議開啟。它在新聞派工時沒有取得資料，卻產生日期為 2025 年 4 月 8 日的新聞和看似來源的網址，和凍結的五篇資料無關。獨立交付五篇正文的摘要測試也沒有產生完整 JSON。LFM2 的模型卡採用自己的工具標記和 Python 風格參數，接入後仍需重測否定指令和內容來源。 [LFM2 工具格式](https://huggingface.co/LiquidAI/LFM2-2.6B)

## 其他加速做法

先調整這台主機的提示詞處理執行緒。以下每組重新開模型一次，跑終端實際使用的預載流程，並在模型就緒後送出同一句短問候。這次固定生成執行緒為 8，只調整 `--threads-batch`。 [llama.cpp 執行緒參數](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/tools/server/README.md#common-params)

| 生成執行緒 | 提示詞處理執行緒 | 載入加暖機 | 就緒後短首句 |
| ---: | ---: | ---: | ---: |
| 8 | 8（現行值） | 55.85 秒 | 3.10 秒 |
| 8 | 14 | 50.08 秒 | 2.74 秒 |
| 8 | **28** | **35.53 秒** | 3.42 秒 |

28 執行緒這輪少等約 **20.3 秒**，暖機時間下降約 **36%**。暖好後的小幅差異僅來自各組一次量測，後續重測見下方。

1. 保持已暖機的推論程序可用，讓多次指令沿用相同的模型和提示詞快取。如果未來讓多個終端共用一個本機程序，需另外驗證各工作階段的資料隔離和離開時如何釋放記憶體。固定系統提示和工具清單的順序，把會變的工作狀態放到後面，再從 `cache_n` 和 `prompt_ms` 核對重用效果。 [llama.cpp 伺服器計時](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/tools/server/README.md#timings-and-context-usage)
2. 自然語言回覆可串流顯示，工具呼叫等完整參數驗證後再執行。串流能縮短看到第一個字的時間。五篇摘要可先顯示正在處理哪一篇，若改為分批顯示，需另外比較總時間和數字是否仍對得上。 [llama.cpp 串流介面](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/tools/server/README.md)
3. 減少無關的提示詞和工具描述，有機會縮短第一次處理提示詞的時間。摘要可先挑含關鍵人名、年份與數字的段落，再用同一批固定文章核對準確度。任意縮短文章會漏掉後段的上下文。
4. 本機 Windows 暫不採用 `--numa`，這個版本的 NUMA 實作在 GNU/Linux 才生效。若還需要往下調，先確認 Windows 上的兩個插槽與核心對應，再測單插槽和雙插槽的親和性。引擎的 `--no-warmup` 可能只把等待挪到首句，需從程序啟動到完整回覆一起計時。 [NUMA 實作](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/ggml/src/ggml-cpu/ggml-cpu.c#L523-L641) · [引擎暖機實作](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/common/common.cpp#L1402-L1437)

## 4B 執行緒重測

固定生成執行緒為 8。按 `8、28、28、8、8、28` 的順序重啟同一引擎六次。模型從主機內部磁碟讀取，Windows 檔案快取照常運作。

| 批次執行緒 | 三次載入加暖機（秒） | 載入加暖機中位數 | 就緒後完整短首句中位數 | 啟動暖機到完整短首句中位數 |
| ---: | --- | ---: | ---: | ---: |
| 8 | 55.44、55.16、56.09 | 55.44 秒 | 2.78 秒 | 58.22 秒 |
| 28 | 36.18、35.62、35.51 | **35.62 秒** | 2.71 秒 | **38.21 秒** |

載入加暖機的中位數少 **19.83 秒（35.8%）**。已就緒時，短問候完整回覆都約 2.7 秒。兩項測試都包括提示詞處理，全程使用同一份 4B 權重。

同九句和同五篇正文各重跑一輪。原設定與新設定的九個工具決策、參數、文字回覆及五篇摘要逐字相同。缺檔名會詢問，明確說先別開 YouTube 時沒有呼叫工具。兩組仍有前面提到的摘要細節省略，例如 98% 來自特定分類測試。這組五篇模型處理時間從 95.38 秒降至 61.58 秒，暖後八句中位數從 4.63 降至 3.83 秒。未預載、直接送第一句的單次測試從 59.15 秒降至 35.09 秒。

已套用到這台 Windows 的插入自動啟動。新主機副本實際開終端時，34.61 秒到就緒，就緒後 2.35 秒收到完整短首句。從 Windows 程序資訊核對引擎從主機內部磁碟啟動，使用 0 層 GPU 卸載、8 個生成和 28 個批次執行緒。這次跑分和部署全程使用內部磁碟。

## 新候選模型

同一台主機、同一個引擎和固定資料，兩款候選都先用上面的 8/28 CPU 設定測。首句包括啟動新的推論程序到完整回覆的時間。

| 模型 | 權重 | 首句 | 指令判斷 | 有效操作 | 五篇摘要耗時／回傳 |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Qwen3.5-4B** | 3.03 GB | 35.09 秒 | **9/9** | **6/6** | 61.58 秒／5 篇 |
| Qwen3.5-2B | 1.28 GB | 14.06 秒 | 7/9 | 4/6 | 23.37 秒／0 篇 |
| MiniCPM5-2B | 1.56 GB | 22.09 秒 | 8/9 | 6/6 | 43.77 秒／1 篇 |

- **Qwen3.5-2B** 有抓到 Yahoo 五篇的工具與參數，但沒有回傳可供 Agent 使用的摘要。讀取 `settings.json`、把登入逾時測試交給 Codex 這兩句都要求使用者重給已提供的資訊。它在「先別開 YouTube」時沒有呼叫工具，但仍追問網址。 [Qwen3.5-2B 模型卡](https://huggingface.co/Qwen/Qwen3.5-2B) · [實測權重版本](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/tree/f6d5376be1edb4d416d56da11e5397a961aca8ae)
- **MiniCPM5-2B** 六個明確的工具要求都選對。遇到沒有檔名的 Excel 要求時，選成列出工作目錄。摘要只回傳第 5 篇，該篇內容有正文依據。固定版本引擎可直接解析它的工具格式。 [MiniCPM5-2B GGUF](https://huggingface.co/openbmb/MiniCPM5-2B-GGUF/tree/8ad02b786ab81e33d465e1c80562640c55ab2877) · [llama.cpp MiniCPM5 解析器](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/common/parsers/minicpm5.cpp)

4B 是這輪唯一同時通過九句指令並交出全部五篇摘要的模型，因此維持預設。

## MoM 與提示詞快取

- **MoM（Mixture of Memories）** 需要支援這種架構的模型與推論實作。把它用在現有 Qwen GGUF 需要換架構及權重，原模型的實測結果也得重新建立。 [OpenSparseLLMs MoM](https://github.com/OpenSparseLLMs/MoM)
- **MOM（Memory-Efficient Offloaded Mini-Sequence Inference）** 主要目標是降低極長上下文推論的 GPU 峰值記憶體。論文展示了 A100 上數十萬 token 的測試，這台 Windows 的 CPU、8K 上下文和短派工不在該實測範圍內。 [MOM 論文](https://arxiv.org/abs/2504.12526)
- **llama.cpp 提示詞快取** 可重用已處理的系統提示詞和工具定義。Agent 已在終端開著時使用記憶體內快取。引擎也有把推論槽存檔、下次再還原的介面，可量測讀取檔案的時間是否小於重算提示詞。 [llama.cpp 推論槽介面](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/tools/server/README.md#post-slotsid_slotactionsave)
- **推測解碼** 主要減少生成長回覆的時間。目前 4B GGUF 的 426 個張量中沒有自帶的 MTP 權重。`ngram-simple` 無需下載權重，收益取決於文字重複程度。外掛 0.8B 草稿模型仍要在同一台主機上用 CPU 多跑一套模型，效益需實測。 [llama.cpp 推測解碼說明](https://github.com/ggml-org/llama.cpp/blob/2a8bf0f59/docs/speculative.md)

### 提示詞快取實測

上一個 4B 引擎以固定工具定義和程式化的問候建立 280.29 MB 快取。新的引擎就緒後，先測「找檔名有 invoice 的檔案」，再清空推論槽、還原快取並重跑同一句。兩次都回傳 `search_files`、`query=invoice`。還原後重用 2,107 個 token，重新計算的提示詞用時從 28.16 秒降至 0.60 秒。引擎就緒後，這一筆請求由 31.50 秒降到 4.45 秒（含還原 0.39 秒），少 27.05 秒。

快取測試使用固定問候和工具定義，完成後清掉測試快取。這輪只比對一條工具指令，正式終端使用前述的 8/28 設定及原有的記憶體快取。

## 模型來源與重跑方式

模型卡：[Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B)、[Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B)、[SmolLM2-1.7B-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct)、[SmolLM3-3B](https://huggingface.co/HuggingFaceTB/SmolLM3-3B)、[LFM2-2.6B](https://huggingface.co/LiquidAI/LFM2-2.6B)。

4B 使用原本的 ggml-org 權重；0.8B 使用 Unsloth 的 Q4_K_M 權重；SmolLM2 和 LFM2 使用各自發布者的 GGUF，SmolLM3 使用 ggml-org 的 GGUF。各候選的固定版本、下載來源、位元組與 SHA-256 放在 `.usbagent-runtime/model-benchmark/*/artifact.json`。固定正文、逐句輸出、摘要及時間留在本機的 `.usbagent-runtime/bench-20261128/` 和 `.usbagent-runtime/bench-small-20261128/`。比較程式為 `test/model-benchmark.mjs`，暖機與執行緒測試為 `test/model-speed.mjs`。

執行緒複測、新模型比較、快取結果及主機終端的驗證輸出，均存於 `.usbagent-runtime/tune-windows-20261128-124109/`。同目錄的 `cache-probe.mjs --run` 可用 Node 執行固定提示詞快取測試。
