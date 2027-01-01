import { markdownToDocxBytes, diffParagraphs, diffToMarkdown, diffToDocxBytes, splitParagraphs } from "../src/lib/documents";
import { docxBytesToContent } from "../src/lib/documents";
import { writeFileSync } from "node:fs";
async function main() {
  const doc = await markdownToDocxBytes("# 一、概述\n\n这是正文第一段。\n\n## 二、方法\n\n- 项目一\n- 项目二\n\n| 指标 | 数值 |\n| --- | --- |\n| A | 10 |\n| B | 20 |\n\n## 三、结论\n\n结论内容。", "季度工作报告", { author: "张三", date: "2027-01-01", subtitle: "2026 Q4", includeToc: true, footerText: "季度工作报告" });
  writeFileSync("C:/Users/22462/AppData/Local/Temp/opencode/report-test.docx", doc);
  const content = await docxBytesToContent(doc);
  console.log("report docx bytes", doc.length, "text head:", content.text.slice(0, 80).replace(/\n/g, " / "));
  const a = splitParagraphs("第一段：项目启动。\n\n第二段：完成了原型。\n\n第三段：遗留问题：性能优化。");
  const b = splitParagraphs("第一段：项目启动。\n\n第二段：完成了原型和测试。\n\n新增段：已上线。");
  const segs = diffParagraphs(a, b);
  console.log("diff md:\n" + diffToMarkdown(segs));
  const diffDoc = await diffToDocxBytes(segs, "文档对比测试");
  writeFileSync("C:/Users/22462/AppData/Local/Temp/opencode/compare-test.docx", diffDoc);
  console.log("diff docx bytes", diffDoc.length);
}
main().catch((e) => { console.error(e); process.exit(1); });
