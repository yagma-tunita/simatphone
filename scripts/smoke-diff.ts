import { diffParagraphs, diffToMarkdown, splitParagraphs, markdownToDocxBytes, docxBytesToContent } from "../src/lib/documents";
async function main() {
  const a = splitParagraphs("第一段：项目启动。\n\n第二段：完成了原型。\n\n第三段：遗留问题：性能优化。");
  const b = splitParagraphs("第一段：项目启动。\n\n第二段：完成了原型和联调测试。\n\n新增段：系统已上线。");
  const segs = diffParagraphs(a, b);
  console.log("diff md:\n" + diffToMarkdown(segs) + "\n---");
  const doc = await markdownToDocxBytes("# 一、概述\n\n正文。\n\n## 二、方法\n\n内容。\n\n## 三、结论\n\n结论。", "季度报告", { includeToc: true });
  const content = await docxBytesToContent(doc);
  console.log("toc text head:", content.text.slice(0, 200).replace(/\n/g, " / "));
}
main().catch((e) => { console.error(e); process.exit(1); });
