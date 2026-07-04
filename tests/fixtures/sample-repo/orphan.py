"""固定樣本：孤兒檔——沒人 import 它，它也不 import 任何內部模組。"""
import os


def lonely() -> str:
    return os.getcwd()
