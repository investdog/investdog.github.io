# InvestDog — 全自動台股產業鏈・題材熱力・量化選股平台

**InvestDog** 蒸餾台股產業分析平台的核心資訊架構與 Graphite 深／淺雙色設計，並內建**全自動化臺灣證券交易所（TWSE）與櫃買中心（TPEx）盤後資料同步引擎**與 **GitHub Actions 自動部署管線**。

---

## 全自動化架構一覽

1. **每日台股盤後真實資料自動同步（`scripts/update_market_data.py`）**
   - 零外部套件依賴，直接串接官方公開 OpenAPI：
     - **證交所 TWSE**：加權指數與類股指數（`MI_INDEX`）、近 60 日真實開高低收 K 線（`MI_5MINS_HIST` + `FMTQIK`）、三大法人買賣金額（`BFI82U`）、上市個股收盤（`STOCK_DAY_ALL`）、本益比與殖利率（`BWIBBU_ALL`）、三大法人個股買賣超（`T86`）。
     - **櫃買中心 TPEx**：櫃買指數（`tpex_index`）、上櫃個股收盤（`tpex_mainboard_daily_close_quotes`）、上櫃本益比殖利率（`tpex_mainboard_peratio_analysis`）、上櫃三大法人買賣超（`tpex_3insti_daily_trading`）。
   - 自動計算全市場普通股漲跌家數、11 階漲跌分布、動態納入當日高成交值人氣股，並自動結算 **12 大產業供應鏈題材**（CoWoS、測試介面、CPO 矽光子、高階 CCL/載板、ASIC/IP、AI 液冷、BBU 等）的最新漲跌幅與領頭羊。

2. **雲端常駐排程守護程序（`scripts/auto_daemon.py`）**
   - 每逢台灣交易日（週一至週五）**14:40、15:30、17:15（台灣時間）** 自動觸發盤後同步，無須人工介入。

3. **全自動免費公開網址部署（`.github/workflows/auto-update-and-deploy.yml`）**
   - 推送至 GitHub `investdog` 儲存庫後，GitHub Actions 將：
     1. 每次推送時自動部署公開網站至 **`https://<您的GitHub帳號>.github.io/investdog/`**。
     2. 每個台股交易日收盤後（15:15 與 17:15 台灣時間）由 GitHub 雲端排程自動抓取最新證交所／櫃買數據、寫回儲存庫並自動重新發佈網站（電腦關機亦永久免費自動運作）。
   - 亦內建 `wrangler.toml`，可一鍵連接 Cloudflare Pages 取得 **`https://investdog.pages.dev`** 網址。

---

## 常用指令

```bash
# 立即手動執行一次證交所＋櫃買中心最新盤後資料同步
python3 scripts/update_market_data.py

# 啟動常駐自動排程與本機伺服器 (Port 8080)
python3 scripts/auto_daemon.py
```
