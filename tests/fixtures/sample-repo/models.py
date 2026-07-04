"""固定樣本：資料模型——依賴 utils；外部套件 dataclasses 應被忽略。"""
from dataclasses import dataclass

import utils


@dataclass(frozen=True)
class Book:
    title: str

    def slug(self) -> str:
        return utils.normalize(self.title)
