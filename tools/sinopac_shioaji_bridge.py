#!/usr/bin/env python3
"""
InvestDog × 永豐金 Shioaji 期貨本機安全橋接伺服器 (Local Futures Execution Bridge)
================================================================================
用途：
  在您自己的電腦本機啟動 (預設 http://127.0.0.1:8787)，讓 https://investdog.win
  前端「回測 / 永豐期貨」面板可透過本機加密 Token 安全呼叫您自己的永豐 Shioaji API：
  - 金鑰 (API Key / Secret) 與電子憑證 (.pfx) 100% 留在您的電腦，絕不上傳任何第三方伺服器
  - 預設啟動為永豐官方模擬環境 (simulation=True)，可用於「一鍵完成永豐期貨 API 簽署測試」
  - 加上 --live 參數並設定憑證後，即可切換為正式期貨下單環境 (大台 TXFR1 / 小台 MXFR1 / 微台 TMFR1)

安裝與啟動方式：
  1. pip install shioaji
  2. 設定環境變數 (建議寫在個人本機環境，勿公開)：
       export SINOPAC_API_KEY="您的_API_KEY"
       export SINOPAC_SECRET_KEY="您的_SECRET_KEY"
       export BRIDGE_TOKEN="自訂本機連線密碼"
       # 若要正式下單 (--live) 再加上憑證路徑與密碼：
       export SINOPAC_CA_PATH="/path/to/Sinopac.pfx"
       export SINOPAC_CA_PASSWD="您的憑證密碼"
       export SINOPAC_PERSON_ID="您的身分證字號"
  3. 啟動模擬測試模式 (預設安全模式)：
       python3 sinopac_shioaji_bridge.py
  4. 啟動正式期貨環境：
       python3 sinopac_shioaji_bridge.py --live --max-lots 2
"""

import argparse
import hmac
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, Optional

try:
    import shioaji as sj
except ImportError:
    sj = None

ALLOWED_ORIGINS = {
    "https://investdog.win",
    "https://www.investdog.win",
    "http://localhost:8080",
    "http://localhost:8082",
    "http://127.0.0.1:8080",
}


class ShioajiGateway:
    def __init__(self, live_mode: bool = False, max_lots: int = 3) -> None:
        self.live_mode = live_mode
        self.max_lots = max_lots
        self.api: Any = None
        self.logged_in = False
        self.ca_activated = False
        self.last_error = ""

    def connect(self) -> Dict[str, Any]:
        if sj is None:
            self.last_error = "尚未安裝 shioaji 套件，請先執行: pip install shioaji"
            return self.status()

        api_key = os.environ.get("SINOPAC_API_KEY", "").strip()
        secret_key = os.environ.get("SINOPAC_SECRET_KEY", "").strip()
        if not api_key or not secret_key:
            self.last_error = "請先設定環境變數 SINOPAC_API_KEY 與 SINOPAC_SECRET_KEY"
            return self.status()

        try:
            self.api = sj.Shioaji(simulation=not self.live_mode)
            self.api.login(api_key=api_key, secret_key=secret_key)
            self.logged_in = True
            self.last_error = ""

            if self.live_mode:
                ca_path = os.environ.get("SINOPAC_CA_PATH", "").strip()
                ca_passwd = os.environ.get("SINOPAC_CA_PASSWD", "").strip()
                person_id = os.environ.get("SINOPAC_PERSON_ID", "").strip()
                if ca_path and ca_passwd:
                    kwargs: Dict[str, Any] = {"ca_path": ca_path, "ca_passwd": ca_passwd}
                    if person_id:
                        kwargs["person_id"] = person_id
                    self.api.activate_ca(**kwargs)
                    self.ca_activated = True
        except Exception as exc:
            self.logged_in = False
            self.last_error = str(exc)
        return self.status()

    def get_futures_contract(self, code: str) -> Any:
        """同時相容 Shioaji 1.7+ (api.contracts.get) 與舊版 1.0~1.6 (api.Contracts.Futures)"""
        if not self.api:
            raise RuntimeError("Shioaji 尚未連線")
        code = code.upper().strip()
        if hasattr(self.api, "contracts") and hasattr(self.api.contracts, "get"):
            c = self.api.contracts.get(code)
            if c is not None:
                return c
        root = code[:3]
        fut_group = getattr(self.api.Contracts.Futures, root, None)
        if fut_group is not None:
            return fut_group[code]
        raise ValueError(f"找不到期貨合約代碼: {code}")

    def status(self) -> Dict[str, Any]:
        fut_acc = getattr(self.api, "futopt_account", None) if self.logged_in else None
        resolved = {}
        if self.logged_in:
            for sym in ("TXFR1", "MXFR1", "TMFR1"):
                try:
                    c = self.get_futures_contract(sym)
                    resolved[sym] = getattr(c, "target_code", None) or getattr(c, "code", sym)
                except Exception:
                    resolved[sym] = None
        return {
            "ok": self.logged_in,
            "shioajiInstalled": sj is not None,
            "shioajiVersion": getattr(sj, "__version__", "not-installed"),
            "mode": "LIVE (正式實盤)" if self.live_mode else "SIMULATION (永豐官方模擬)",
            "simulation": not self.live_mode,
            "caActivated": self.ca_activated,
            "maxLots": self.max_lots,
            "accountId": getattr(fut_acc, "account_id", None) if fut_acc else None,
            "signed": getattr(fut_acc, "signed", None) if fut_acc else None,
            "contracts": resolved,
            "error": self.last_error,
        }

    def query_account(self) -> Dict[str, Any]:
        if not self.logged_in:
            self.connect()
        if not self.logged_in:
            return {"ok": False, "error": self.last_error}

        positions = []
        margin_info = {}
        try:
            if hasattr(self.api, "list_positions"):
                raw_pos = self.api.list_positions(self.api.futopt_account)
                for p in raw_pos:
                    positions.append({
                        "code": getattr(p, "code", ""),
                        "direction": str(getattr(p, "direction", "")),
                        "quantity": int(getattr(p, "quantity", 0)),
                        "price": float(getattr(p, "price", 0)),
                        "last_price": float(getattr(p, "last_price", 0)),
                        "pnl": float(getattr(p, "pnl", 0)),
                    })
        except Exception as exc:
            margin_info["positionNote"] = str(exc)

        try:
            if hasattr(self.api, "margin"):
                m = self.api.margin(self.api.futopt_account)
                margin_info.update({
                    "equity": float(getattr(m, "equity", 0) or 0),
                    "availableMargin": float(getattr(m, "available_margin", 0) or 0),
                    "initialMargin": float(getattr(m, "initial_margin", 0) or 0),
                    "maintenanceMargin": float(getattr(m, "maintenance_margin", 0) or 0),
                })
        except Exception as exc:
            margin_info["marginNote"] = str(exc)

        return {"ok": True, "positions": positions, "margin": margin_info}

    def place_futures_order(
        self,
        code: str,
        action_str: str,
        quantity: int,
        price: float = 0.0,
        price_type_str: str = "MKT",
        order_type_str: str = "IOC",
        octype_str: str = "Auto",
    ) -> Dict[str, Any]:
        if not self.logged_in:
            self.connect()
        if not self.logged_in:
            return {"ok": False, "error": self.last_error}

        qty = int(quantity)
        if qty <= 0 or qty > self.max_lots:
            return {"ok": False, "error": f"委託口數 {qty} 超過本機安全風控上限 ({self.max_lots} 口)"}
        if self.live_mode and not self.ca_activated:
            return {"ok": False, "error": "正式環境下單前必須設定 SINOPAC_CA_PATH 與 SINOPAC_CA_PASSWD 啟用憑證"}

        contract = self.get_futures_contract(code)

        act_enum = getattr(sj, "Action", None) or sj.constant.Action
        pt_enum = getattr(sj, "FuturesPriceType", None) or sj.constant.FuturesPriceType
        ot_enum = getattr(sj, "OrderType", None) or sj.constant.OrderType
        oc_enum = getattr(sj, "FuturesOCType", None) or sj.constant.FuturesOCType

        action = act_enum.Buy if action_str.lower() == "buy" else act_enum.Sell
        price_type = getattr(pt_enum, price_type_str.upper(), pt_enum.LMT)
        order_type = getattr(ot_enum, order_type_str.upper(), ot_enum.ROD)
        if price_type_str.upper() in ("MKT", "MKP") and order_type_str.upper() == "ROD":
            order_type = ot_enum.IOC
        octype = getattr(oc_enum, octype_str, oc_enum.Auto)

        order_cls = getattr(sj, "FuturesOrder", None) or self.api.Order
        order = order_cls(
            action=action,
            price=float(price),
            quantity=qty,
            price_type=price_type,
            order_type=order_type,
            octype=octype,
            account=self.api.futopt_account,
        )
        trade = self.api.place_order(contract, order)
        st = getattr(trade, "status", None)
        return {
            "ok": True,
            "contract": getattr(contract, "code", code),
            "action": action_str,
            "quantity": qty,
            "price": price,
            "priceType": price_type_str,
            "orderType": str(order_type),
            "status": str(getattr(st, "status", "PendingSubmit")),
            "orderId": str(getattr(st, "id", "")),
            "msg": str(getattr(st, "msg", "")),
        }

    def run_api_qualification_test(self, code: str = "TMFR1", ref_price: float = 36000.0) -> Dict[str, Any]:
        """
        永豐金期貨 API 簽署後開通測試：
        依官方規定於週一至週五 08:00~20:00 在 simulation=True 模式完成 login 與 place_order (間隔 > 1 秒)
        """
        if self.live_mode:
            return {"ok": False, "error": "API 開通測試必須在不帶 --live 的模擬模式 (simulation=True) 執行"}
        self.connect()
        if not self.logged_in:
            return {"ok": False, "error": self.last_error}
        time.sleep(1.2)
        res = self.place_futures_order(
            code=code,
            action_str="Buy",
            quantity=1,
            price=round(ref_price * 0.96),
            price_type_str="LMT",
            order_type_str="ROD",
            octype_str="Auto",
        )
        res["note"] = "已送出模擬期貨委託測試單！請等待約 5 分鐘後以正式模式登入確認 futopt_account.signed == True。"
        return res


GATEWAY: Optional[ShioajiGateway] = None
BRIDGE_TOKEN: str = ""


class BridgeHandler(BaseHTTPRequestHandler):
    def _cors_headers(self) -> None:
        origin = self.headers.get("Origin", "")
        allow = origin if origin in ALLOWED_ORIGINS or origin.startswith("http://localhost") else "https://investdog.win"
        self.send_header("Access-Control-Allow-Origin", allow)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token")
        # Chrome Private Network Access (允許 https://investdog.win 連線至使用者本機 127.0.0.1)
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _reply(self, code: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _check_auth(self) -> bool:
        origin = self.headers.get("Origin", "").strip()
        if origin and not (origin in ALLOWED_ORIGINS or origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:")):
            self._reply(403, {"ok": False, "error": f"拒絕未授權來源網域: {origin}"})
            return False

        req_tok = self.headers.get("X-Bridge-Token", "").strip()
        if not BRIDGE_TOKEN or not req_tok or not hmac.compare_digest(req_tok, BRIDGE_TOKEN):
            self._reply(401, {"ok": False, "error": "本機連線密碼 (BRIDGE_TOKEN) 未填或驗證失敗，請查看您電腦終端機印出的金鑰"})
            return False
        return True

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        if not self._check_auth():
            return
        assert GATEWAY is not None
        if self.path.startswith("/health"):
            if not GATEWAY.logged_in and os.environ.get("SINOPAC_API_KEY"):
                GATEWAY.connect()
            self._reply(200, GATEWAY.status())
        elif self.path.startswith("/positions"):
            self._reply(200, GATEWAY.query_account())
        else:
            self._reply(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        if not self._check_auth():
            return
        assert GATEWAY is not None
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        try:
            data = json.loads(raw)
        except Exception:
            data = {}

        try:
            if self.path.startswith("/connect"):
                self._reply(200, GATEWAY.connect())
            elif self.path.startswith("/order"):
                res = GATEWAY.place_futures_order(
                    code=str(data.get("code", "TMFR1")),
                    action_str=str(data.get("action", "Buy")),
                    quantity=int(data.get("quantity", 1)),
                    price=float(data.get("price", 0)),
                    price_type_str=str(data.get("priceType", "MKT")),
                    order_type_str=str(data.get("orderType", "IOC")),
                    octype_str=str(data.get("octype", "Auto")),
                )
                self._reply(200 if res.get("ok") else 400, res)
            elif self.path.startswith("/verify-futures-test"):
                res = GATEWAY.run_api_qualification_test(
                    code=str(data.get("code", "TMFR1")),
                    ref_price=float(data.get("refPrice", 36000)),
                )
                self._reply(200 if res.get("ok") else 400, res)
            else:
                self._reply(404, {"ok": False, "error": "Unknown endpoint"})
        except Exception as exc:
            self._reply(500, {"ok": False, "error": str(exc)})


def main() -> None:
    global GATEWAY, BRIDGE_TOKEN
    parser = argparse.ArgumentParser(description="InvestDog × 永豐金 Shioaji 期貨本機橋接器")
    parser.add_argument("--host", default="127.0.0.1", help="監聽位址 (預設僅限本機 127.0.0.1，外部電腦無法連入)")
    parser.add_argument("--port", type=int, default=8787, help="監聽埠號 (預設 8787)")
    parser.add_argument("--live", action="store_true", help="切換為正式期貨下單環境 (未加此參數預設為 simulation=True)")
    parser.add_argument("--max-lots", type=int, default=3, help="單筆最大口數安全上限 (預設 3 口)")
    parser.add_argument("--allow-lan", action="store_true", help="明確允許非 127.0.0.1 綁定 (不建議開啟)")
    args = parser.parse_args()

    if args.host not in ("127.0.0.1", "localhost") and not args.allow_lan:
        raise SystemExit("安全保護：預設禁止對外網開放 (--host 僅限 127.0.0.1)。若為內網特殊用途請明確加上 --allow-lan")

    env_tok = os.environ.get("BRIDGE_TOKEN", "").strip()
    auto_generated = False
    if env_tok:
        BRIDGE_TOKEN = env_tok
    else:
        BRIDGE_TOKEN = secrets.token_urlsafe(18)
        auto_generated = True

    GATEWAY = ShioajiGateway(live_mode=args.live, max_lots=args.max_lots)
    if os.environ.get("SINOPAC_API_KEY"):
        GATEWAY.connect()

    mode_str = "LIVE 正式實盤" if args.live else "SIMULATION 官方模擬測試"
    print("=" * 72)
    print(f"[InvestDog Shioaji Bridge] 啟動於 http://{args.host}:{args.port} (僅限本機存取)")
    print(f"[模式] {mode_str} | 單筆安全上限: {args.max_lots} 口")
    if auto_generated:
        print(f"[安全金鑰] 本次自動產生一次性連線密碼 (BRIDGE_TOKEN): {BRIDGE_TOKEN}")
        print("           請將上方密碼貼入 investdog.win「本機連線密碼」欄位才可連線與下單！")
    else:
        print("[安全金鑰] 已啟用環境變數自訂 BRIDGE_TOKEN 強制驗證")
    print("=" * 72)

    server = HTTPServer((args.host, args.port), BridgeHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[InvestDog Shioaji Bridge] 已安全關閉")


if __name__ == "__main__":
    main()
