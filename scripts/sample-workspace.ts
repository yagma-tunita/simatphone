import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { markdownToDocxBytes, sheetsToXlsxBytes, slidesToPptxBytes } from "../src/lib/documents";

async function main() {
const out = "C:/Users/22462/AppData/Local/Temp/opencode/sample-ws";
mkdirSync(out + "/docs", { recursive: true });
mkdirSync(out + "/data", { recursive: true });
mkdirSync(out + "/slides", { recursive: true });

writeFileSync(join(out, "index.html"), `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>记一笔</title>
<link rel="stylesheet" href="style.css" />
</head>
<body>
<header>
  <h1>记一笔</h1>
  <p class="sub">极简记账 · 示例网页应用</p>
</header>
<main>
  <section class="card balance">
    <span>本月支出</span>
    <strong id="total">¥0</strong>
  </section>
  <form id="form" class="card row">
    <input id="name" placeholder="花了什么？" required />
    <input id="amount" type="number" inputmode="decimal" placeholder="金额" required />
    <button type="submit">添加</button>
  </form>
  <ul id="list" class="card list"></ul>
</main>
<script src="app.js"></script>
</body>
</html>`);

writeFileSync(join(out, "style.css"), `*{box-sizing:border-box}
body{margin:0;font-family:system-ui,"PingFang SC",sans-serif;background:#0f172a;color:#e2e8f0;padding:20px}
header h1{margin:0;font-size:24px}
.sub{margin:4px 0 18px;color:#94a3b8;font-size:13px}
main{max-width:520px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.card{background:#1e293b;border:1px solid #334155;border-radius:16px;padding:14px}
.balance{display:flex;justify-content:space-between;align-items:center}
.balance strong{font-size:26px;color:#fbbf24}
.row{display:flex;gap:8px}
input{flex:1;min-width:0;background:#0f172a;border:1px solid #334155;border-radius:10px;color:#e2e8f0;padding:10px;font-size:15px}
button{background:linear-gradient(135deg,#fbbf24,#f97316);border:0;border-radius:10px;padding:0 16px;font-weight:700;color:#111}
.list{list-style:none;margin:0;padding:0}
.list li{display:flex;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #334155}
.list li:last-child{border-bottom:0}
.del{background:#334155;color:#fca5a5;padding:6px 10px;border-radius:8px;font-size:12px}`);

writeFileSync(join(out, "app.js"), `const items = [{ name: "早餐", amount: 12 }, { name: "地铁", amount: 4 }];
const list = document.getElementById("list");
const total = document.getElementById("total");
function render() {
  list.innerHTML = "";
  let sum = 0;
  items.forEach((item, index) => {
    sum += item.amount;
    const li = document.createElement("li");
    li.innerHTML = "<span>" + item.name + "</span><span>¥" + item.amount + " <button class='del'>删除</button></span>";
    li.querySelector(".del").onclick = () => { items.splice(index, 1); render(); };
    list.appendChild(li);
  });
  total.textContent = "¥" + sum;
  console.log("已渲染", items.length, "条记录，合计", sum);
}
document.getElementById("form").onsubmit = (event) => {
  event.preventDefault();
  const name = document.getElementById("name").value.trim();
  const amount = Number(document.getElementById("amount").value);
  if (!name || !amount) return;
  items.push({ name, amount });
  event.target.reset();
  render();
};
render();`);

writeFileSync(join(out, "README.md"), "# OpenCode 手机工作区\n\n这是一个示例工作区，包含:\n\n- `index.html` 网页应用（点 ▶ 预览运行）\n- `docs/report.docx` Word 周报\n- `data/expenses.xlsx` 记账表格\n- `slides/demo.pptx` 演示文稿\n");
writeFileSync(join(out, "docs/report.docx"), await markdownToDocxBytes("# 每周工作周报\n\n## 本周完成\n\n- 完成记账网页应用原型\n- 整理了项目周报模板\n- 和团队评审了下季度计划\n\n## 下周计划\n\n1. 上线记账应用 Beta\n2. 补充数据统计报表\n\n## 风险与需要的支持\n\n| 事项 | 负责人 | 截止时间 |\n| --- | --- | --- |\n| 设计稿确认 | 小王 | 周五 |\n| 测试环境 | 小李 | 下周一 |\n", "工作周报"));
writeFileSync(join(out, "data/expenses.xlsx"), sheetsToXlsxBytes([{ name: "11月记账", rows: [["日期", "项目", "分类", "金额"], ["11-01", "早餐", "餐饮", "12"], ["11-01", "地铁", "交通", "4"], ["11-03", "超市", "日用", "86.5"], ["11-05", "午饭", "餐饮", "25"]] }]));
writeFileSync(join(out, "slides/demo.pptx"), await slidesToPptxBytes([{ title: "项目进度汇报", bullets: ["网页应用原型已完成", "文档与表格工具已上线", "下一步：性能优化"] }, { title: "下周计划", bullets: ["上线 Beta 版本", "补充自动化测试"], notes: "重点讲排期" }]));
console.log("samples written");
}
main().catch((e) => { console.error(e); process.exit(1); });
