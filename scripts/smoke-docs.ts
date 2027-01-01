import { markdownToDocxBytes, docxBytesToContent, sheetsToXlsxBytes, xlsxBytesToSheets, slidesToPptxBytes, pptxBytesToSlides } from "../src/lib/documents";

async function main() {
  const md = "# Project Plan\n\nHello **world** and *italic* `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n| Name | Value |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n\n```\nconst x = 1;\n```\n";
  const docx = await markdownToDocxBytes(md, "My Title");
  console.log("docx bytes", docx.length);
  const content = await docxBytesToContent(docx);
  console.log("docx html has table:", content.html.includes("<table>"), "text:", JSON.stringify(content.text.slice(0, 120)));

  const xlsx = sheetsToXlsxBytes([{ name: "Budget", rows: [["Item", "Cost"], ["Hosting", "10"], ["Domain", "12"]] }]);
  console.log("xlsx bytes", xlsx.length);
  console.log("xlsx read:", JSON.stringify(xlsxBytesToSheets(xlsx)));

  const pptx = await slidesToPptxBytes([{ title: "Intro", bullets: ["Point A", "Point B"], notes: "say hi" }, { title: "End", bullets: ["Thanks"] }]);
  console.log("pptx bytes", pptx.length);
  console.log("pptx read:", JSON.stringify(await pptxBytesToSlides(pptx)));
}
main().catch((e) => { console.error("FAIL", e); process.exit(1); });
