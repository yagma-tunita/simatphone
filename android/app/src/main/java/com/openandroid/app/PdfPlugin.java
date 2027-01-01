package com.openandroid.app;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "Pdf")
public class PdfPlugin extends Plugin {

    private static final int PAGE_W = 595;
    private static final int PAGE_H = 842;
    private static final int MARGIN = 48;
    private static final int TEXT_W = PAGE_W - MARGIN * 2;

    @PluginMethod
    public void write(PluginCall call) {
        try {
            String workspace = call.getString("workspace", "opencode");
            String path = call.getString("path", "document.pdf");
            String title = call.getString("title", "");
            JSArray blocks = call.getArray("blocks", new JSArray());

            File root = new File(getContext().getExternalFilesDir(null), workspace);
            root.mkdirs();
            File out = new File(root, path);
            File parent = out.getParentFile();
            if (parent != null) parent.mkdirs();

            PdfDocument document = new PdfDocument();
            PageState state = new PageState(document);

            if (!title.isEmpty()) {
                state.drawTitle(title);
            }

            for (int i = 0; i < blocks.length(); i++) {
                JSONObject block = blocks.optJSONObject(i);
                if (block == null) continue;
                state.drawBlock(block);
            }
            state.finishPage();

            document.writeTo(new FileOutputStream(out));
            document.close();

            JSObject result = new JSObject();
            result.put("path", path);
            result.put("bytes", out.length());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("PDF 生成失败: " + error.getMessage(), error);
        }
    }

    private static class PageState {
        private final PdfDocument document;
        private PdfDocument.Page page;
        private Canvas canvas;
        private int pageNumber = 1;
        private int y = MARGIN + 24;

        PageState(PdfDocument document) {
            this.document = document;
            startPage();
        }

        private void startPage() {
            page = document.startPage(
                    new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNumber).create());
            canvas = page.getCanvas();
            y = MARGIN + 24;
        }

        private void ensureSpace(int needed) {
            if (y + needed > PAGE_H - MARGIN - 24) {
                finishPage();
                startPage();
            }
        }

        private void finishPage() {
            Paint footerPaint = basePaint(8f);
            footerPaint.setColor(Color.GRAY);
            String label = "第 " + pageNumber + " 页";
            float width = footerPaint.measureText(label);
            canvas.drawText(label, (PAGE_W - width) / 2f, PAGE_H - 26, footerPaint);
            document.finishPage(page);
            pageNumber += 1;
        }

        private Paint basePaint(float size) {
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));
            paint.setColor(0xFF1F2937);
            paint.setTextSize(size);
            return paint;
        }

        void drawTitle(String title) {
            Paint paint = basePaint(22f);
            paint.setFakeBoldText(true);
            paint.setColor(0xFF111827);
            drawWrapped(title, paint, 24, 34, true);
            y += 18;
        }

        private void drawWrapped(String text, Paint paint, float lineHeight, int maxLinesHint, boolean center) {
            float width = TEXT_W;
            if (text == null || text.isEmpty()) return;
            int lineHeightPx = (int) lineHeight;
            int start = 0;
            while (start < text.length()) {
                int count = paint.breakText(text.substring(start), true, width, null);
                if (count == 0) count = 1;
                String line = text.substring(start, start + count).trim();
                start += count;
                ensureSpace(lineHeightPx);
                if (center) {
                    float lw = paint.measureText(line);
                    canvas.drawText(line, MARGIN + (TEXT_W - lw) / 2f, y + lineHeight - 4, paint);
                } else {
                    canvas.drawText(line, MARGIN, y + lineHeight - 4, paint);
                }
                y += lineHeight;
            }
        }

        void drawBlock(JSONObject block) {
            try {
                String type = block.optString("type", "p");
                String text = block.optString("text", "");
                switch (type) {
                    case "h1": {
                        Paint paint = basePaint(19f);
                        paint.setFakeBoldText(true);
                        paint.setColor(0xFF111827);
                        ensureSpace(34);
                        y += 8;
                        drawWrapped(text, paint, 26, 4, false);
                        y += 6;
                        break;
                    }
                    case "h2": {
                        Paint paint = basePaint(15f);
                        paint.setFakeBoldText(true);
                        paint.setColor(0xFF1F2937);
                        ensureSpace(28);
                        y += 6;
                        drawWrapped(text, paint, 22, 4, false);
                        y += 4;
                        break;
                    }
                    case "h3": {
                        Paint paint = basePaint(12.5f);
                        paint.setFakeBoldText(true);
                        paint.setColor(0xFF374151);
                        ensureSpace(24);
                        drawWrapped(text, paint, 19, 4, false);
                        break;
                    }
                    case "bullet":
                    case "number": {
                        Paint paint = basePaint(11f);
                        ensureSpace(18);
                        if (type.equals("bullet")) {
                            String prefix = "• ";
                            float lw = paint.measureText(prefix);
                            canvas.drawText(prefix, MARGIN + 12, y + 14, paint);
                            drawWrappedIndent(text, paint, 18, MARGIN + 12 + lw + 4);
                        } else {
                            drawWrappedIndent(text, paint, 18, MARGIN + 12);
                        }
                        y += 2;
                        break;
                    }
                    case "code": {
                        Paint paint = basePaint(9.5f);
                        paint.setTypeface(Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL));
                        paint.setColor(0xFF334155);
                        drawWrapped(text, paint, 16, 0, false);
                        break;
                    }
                    case "gap": {
                        y += 12;
                        break;
                    }
                    case "table": {
                        drawTable(block);
                        break;
                    }
                    case "p":
                    default: {
                        Paint paint = basePaint(11f);
                        paint.setColor(0xFF1F2937);
                        ensureSpace(20);
                        y += 2;
                        drawWrapped(text, paint, 18, 0, false);
                        y += 2;
                        break;
                    }
                }
            } catch (Exception ignored) {
            }
        }

        private void drawWrappedIndent(String text, Paint paint, float lineHeight, float indent) {
            float width = PAGE_W - MARGIN - indent;
            if (text == null || text.isEmpty()) return;
            int start = 0;
            while (start < text.length()) {
                int count = paint.breakText(text.substring(start), true, width, null);
                if (count == 0) count = 1;
                String line = text.substring(start, start + count).trim();
                start += count;
                ensureSpace((int) lineHeight);
                canvas.drawText(line, indent, y + lineHeight - 4, paint);
                y += lineHeight;
            }
        }

        private void drawTable(JSONObject block) {
            JSONArray rowsJson = block.optJSONArray("rows");
            if (rowsJson == null || rowsJson.length() == 0) return;
            List<String[]> rows = new ArrayList<>();
            int cols = 0;
            for (int r = 0; r < rowsJson.length(); r++) {
                JSONArray rowJson = rowsJson.optJSONArray(r);
                if (rowJson == null) continue;
                List<String> cells = new ArrayList<>();
                for (int c = 0; c < rowJson.length(); c++) {
                    cells.add(String.valueOf(rowJson.opt(c)));
                }
                cols = Math.max(cols, cells.size());
                rows.add(cells.toArray(new String[0]));
            }
            if (cols == 0 || rows.isEmpty()) return;
            boolean header = block.optBoolean("header", false);
            float colWidth = TEXT_W / (float) cols;
            Paint cellPaint = basePaint(9.5f);
            Paint headerPaint = basePaint(9.5f);
            headerPaint.setFakeBoldText(true);
            float lineHeight = 15f;
            float pad = 4f;

            for (int r = 0; r < rows.size(); r++) {
                String[] row = rows.get(r);
                int maxLines = 1;
                List<List<String>> wrapped = new ArrayList<>();
                for (int c = 0; c < cols; c++) {
                    String cell = c < row.length ? row[c] : "";
                    List<String> lines = wrapCell(cell, cellPaint, colWidth - pad * 2);
                    wrapped.add(lines);
                    maxLines = Math.max(maxLines, lines.size());
                }
                float rowHeight = maxLines * lineHeight + pad * 2;
                ensureSpace((int) rowHeight);
                Paint paint = (header && r == 0) ? headerPaint : cellPaint;
                for (int c = 0; c < cols; c++) {
                    float x = MARGIN + c * colWidth;
                    canvas.drawRect(x, y, x + colWidth, y + rowHeight, borderPaint());
                    for (int l = 0; l < wrapped.get(c).size(); l++) {
                        canvas.drawText(wrapped.get(c).get(l), x + pad, y + pad + lineHeight * (l + 1) - 3, paint);
                    }
                }
                y += rowHeight;
            }
            y += 6;
        }

        private Paint borderPaint() {
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(0.7f);
            paint.setColor(0xFFD1D5DB);
            return paint;
        }

        private List<String> wrapCell(String text, Paint paint, float width) {
            List<String> lines = new ArrayList<>();
            if (text == null || text.isEmpty()) {
                lines.add("");
                return lines;
            }
            int start = 0;
            while (start < text.length()) {
                int count = paint.breakText(text.substring(start), true, width, null);
                if (count == 0) count = 1;
                lines.add(text.substring(start, start + count));
                start += count;
            }
            return lines;
        }
    }
}
