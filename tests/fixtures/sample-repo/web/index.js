// 固定樣本：JS 入口——ESM import 與 CJS require 各一條內部邊。
import { render } from './view.js';
const helpers = require('./helpers');

render(helpers.greet('world'));
