// 固定樣本：畫面層——只依賴 helpers。
import { greet } from './helpers.js';

export function render(text) {
  return `<p>${greet(text)}</p>`;
}
