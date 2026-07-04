"""固定樣本：入口檔——同時用 import 與 from-import 依賴兩個內部模組。"""
import utils
from models import Book


def main() -> None:
    book = Book(title=utils.normalize("Dune"))
    print(book)


if __name__ == "__main__":
    main()
