#!/usr/bin/env python3
"""
InvestDog 雲端常駐自動化守護程序 (Auto-Sync Scheduler + Static Web Server)
- 排程執行緒：每逢台灣交易日 (週一至週五) 14:40、15:30、17:15 (UTC+8) 自動呼叫 update_market_data.py 更新盤後資料。
- 網頁伺服器：於 Port 8080 即時提供最新 InvestDog 網站預覽與 /api/sync 手動觸發端點。
"""

import datetime
import functools
import http.server
import json
import pathlib
import socketserver
import subprocess
import sys
import threading
import time

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
UPDATER = ROOT_DIR / "scripts" / "update_market_data.py"
LOG_FILE = ROOT_DIR / "data" / "daemon.log"
PORT = 8080


def log(msg: str) -> None:
    tz_tw = datetime.timezone(datetime.timedelta(hours=8))
    now_str = datetime.datetime.now(tz_tw).strftime("%Y-%m-%d %H:%M:%S CST")
    line = f"[{now_str}] {msg}\n"
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(line)
    print(line, end="", flush=True)


def run_sync() -> bool:
    log("觸發 TWSE / TPEx 自動盤後資料同步...")
    res = subprocess.run([sys.executable, str(UPDATER)], capture_output=True, text=True)
    if res.returncode == 0:
        log("盤後資料同步成功！")
        return True
    log(f"同步發生錯誤: {res.stderr.strip()}")
    return False


def scheduler_loop() -> None:
    tz_tw = datetime.timezone(datetime.timedelta(hours=8))
    target_slots = {"14:40", "15:30", "17:15"}
    triggered_keys = set()
    log("InvestDog 每日自動排程引擎已啟動（台灣時間週一至週五 14:40 / 15:30 / 17:15 自動更新）")
    while True:
        now = datetime.datetime.now(tz_tw)
        if now.weekday() < 5:  # 週一(0) 至 週五(4)
            hhmm = now.strftime("%H:%M")
            key = f"{now.strftime('%Y-%m-%d')}_{hhmm}"
            if hhmm in target_slots and key not in triggered_keys:
                triggered_keys.add(key)
                run_sync()
        time.sleep(25)


class InvestDogHandler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self) -> None:
        if self.path == "/api/sync":
            ok = run_sync()
            body = json.dumps({"ok": ok}).encode("utf-8")
            self.send_response(200 if ok else 500)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True


def main() -> None:
    t = threading.Thread(target=scheduler_loop, daemon=True)
    t.start()
    handler = functools.partial(InvestDogHandler, directory=str(ROOT_DIR))
    with ReusableTCPServer(("0.0.0.0", PORT), handler) as httpd:
        log(f"InvestDog 常駐網站伺服器運行於 http://localhost:{PORT}")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
