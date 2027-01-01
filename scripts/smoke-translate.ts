import { readFileSync, writeFileSync } from "node:fs";
import { translateLongText } from "../src/lib/translate";
import { markdownToDocxBytes, docxBytesToContent } from "../src/lib/documents";

async function main() {
  const key = readFileSync("C:/Users/22462/AppData/Local/Temp/opencode/devkey.txt", "utf8").trim();
  const settings = { apiKey: key, baseUrl: "https://api.deepseek.com/v1", model: "deepseek-v4-pro", workspace: "opencode", maxSteps: 40 };
  const sample = `# 项目启动公告\n\n我们很高兴地宣布，新一代数据分析平台将于本季度正式启动。\n\n## 目标\n\n- 构建统一的数据接入层\n- 提供实时报表能力\n- 支持多团队协作\n\n## 里程碑\n\n1. 完成架构设计\n2. 上线测试环境\n3. 正式发布\n\n感谢各位的参与和支持。`;
  const start = Date.now();
  const translated = await translateLongText(settings, sample, { target: "中文", source: "英语" }, { aborted: false, abort: () => {} });
  console.log("=== 译文 ===");
  console.log(translated.slice(0, 600));
  const bytes = await markdownToDocxBytes(translated, "项目启动公告", { author: "测试", date: "2027-01-01", footerText: "项目启动公告" });
  writeFileSync("C:/Users/22462/AppData/Local/Temp/opencode/translate-test.docx", bytes);
  const content = await docxBytesToContent(bytes);
  console.log("=== docx 校验 ===");
  console.log("字节数:", bytes.length, "| 提取文本前80字:", content.text.slice(0, 80).replace(/\n/g, " / "));
  console.log("耗时(秒):", ((Date.now() - start) / 1000).toFixed(1));
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
