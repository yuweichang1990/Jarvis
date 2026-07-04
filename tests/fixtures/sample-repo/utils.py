"""固定樣本：共用小工具——只 import 外部套件（json），不產生任何內部邊。"""
import json


def normalize(text: str) -> str:
    return json.dumps(text.strip().lower())
