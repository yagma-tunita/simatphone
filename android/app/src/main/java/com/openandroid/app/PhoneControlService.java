package com.openandroid.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Bitmap;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public class PhoneControlService extends AccessibilityService {

    private static volatile PhoneControlService instance;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Stateless service: the agent pulls the screen tree when it needs it.
    }

    @Override
    public void onInterrupt() {
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    public static PhoneControlService getInstance() {
        return instance;
    }

    public static boolean isRunning() {
        return instance != null;
    }

    private static String describeNode(AccessibilityNodeInfo node) {
        CharSequence text = node.getText();
        CharSequence desc = node.getContentDescription();
        CharSequence hint = node.getHintText();
        String id = node.getViewIdResourceName();
        StringBuilder sb = new StringBuilder();
        if (text != null && text.length() > 0) sb.append("text=").append(text);
        if (desc != null && desc.length() > 0) {
            if (sb.length() > 0) sb.append(" ");
            sb.append("desc=").append(desc);
        }
        if (hint != null && hint.length() > 0) {
            if (sb.length() > 0) sb.append(" ");
            sb.append("hint=").append(hint);
        }
        if (id != null && id.length() > 0) {
            if (sb.length() > 0) sb.append(" ");
            String shortId = id.contains("/") ? id.substring(id.lastIndexOf("/") + 1) : id;
            sb.append("id=").append(shortId);
        }
        return sb.toString();
    }

    public String dumpScreen() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "当前没有可读取的窗口（可能是系统弹窗或安全页面）。";
        StringBuilder out = new StringBuilder();
        CharSequence pkg = root.getPackageName();
        out.append("应用包名: ").append(pkg != null ? pkg : "unknown").append("\n");
        int[] count = new int[]{0};
        walk(root, out, 0, count);
        if (count[0] >= 260) out.append("...（节点过多，已截断）\n");
        return out.toString();
    }

    private void walk(AccessibilityNodeInfo node, StringBuilder out, int depth, int[] count) {
        if (node == null || count[0] >= 260) return;
        count[0]++;
        String label = describeNode(node);
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        int centerX = bounds.centerX();
        int centerY = bounds.centerY();
        boolean visible = node.isVisibleToUser();
        boolean actionable = node.isClickable() || node.isEditable() || node.isFocusable();
        if (visible && label.length() > 0 && bounds.width() > 0 && bounds.height() > 0) {
            out.append("- ").append(label);
            out.append(" [").append(node.isEditable() ? "输入框" : node.isClickable() ? "可点击" : "文本");
            out.append(" 中心=").append(centerX).append(",").append(centerY);
            out.append(" 范围=").append(bounds.left).append(",").append(bounds.top)
                    .append("-").append(bounds.right).append(",").append(bounds.bottom).append("]\n");
            if (out.length() > 9000) {
                count[0] = 999;
                return;
            }
        } else if (visible && actionable && depth <= 2) {
            out.append("- 容器 [中心=").append(centerX).append(",").append(centerY).append("]\n");
        }
        int childCount = node.getChildCount();
        for (int i = 0; i < childCount && count[0] < 260; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) {
                walk(child, out, depth + 1, count);
                child.recycle();
            }
        }
    }

    public boolean dispatchTap(float x, float y) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(path, 0, 60);
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return dispatchGesture(gesture, null, null);
    }

    public boolean dispatchSwipe(float x1, float y1, float x2, float y2, long durationMs) {
        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        long duration = Math.max(100, Math.min(durationMs, 3000));
        GestureDescription.StrokeDescription stroke =
                new GestureDescription.StrokeDescription(path, 0, duration);
        GestureDescription gesture = new GestureDescription.Builder().addStroke(stroke).build();
        return dispatchGesture(gesture, null, null);
    }

    private AccessibilityNodeInfo findTextNode(AccessibilityNodeInfo node, String needle, int depth) {
        if (node == null || depth > 30) return null;
        CharSequence text = node.getText();
        CharSequence desc = node.getContentDescription();
        if (text != null && text.toString().toLowerCase().contains(needle)) return node;
        if (desc != null && desc.toString().toLowerCase().contains(needle)) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo found = findTextNode(child, needle, depth + 1);
            child.recycle();
            if (found != null) return found;
        }
        return null;
    }

    public String clickText(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "当前没有可读取的窗口。";
        String needle = text.toLowerCase();
        AccessibilityNodeInfo node = findTextNode(root, needle, 0);
        if (node == null) return "屏幕上没有找到包含“" + text + "”的内容。";
        AccessibilityNodeInfo current = node;
        while (current != null) {
            if (current.isClickable()) {
                boolean ok = current.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                if (ok) return "已点击包含“" + text + "”的控件。";
            }
            AccessibilityNodeInfo parent = current.getParent();
            if (current != node) current.recycle();
            current = parent;
        }
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        if (bounds.width() > 0 && bounds.height() > 0) {
            dispatchTap(bounds.centerX(), bounds.centerY());
            return "已点击“" + text + "”所在位置（" + bounds.centerX() + "," + bounds.centerY() + "）。";
        }
        return "找到了“" + text + "”，但无法点击。";
    }

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo node, int depth, boolean preferFocused) {
        if (node == null || depth > 30) return null;
        if (node.isEditable()) {
            if (preferFocused && node.isFocused()) return node;
            if (!preferFocused) return node;
            AccessibilityNodeInfo fallback = findEditableInChildren(node, depth);
            return fallback != null ? fallback : node;
        }
        return findEditableInChildren(node, depth);
    }

    private AccessibilityNodeInfo findEditableInChildren(AccessibilityNodeInfo node, int depth) {
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child == null) continue;
            AccessibilityNodeInfo found = findEditable(child, depth + 1, true);
            child.recycle();
            if (found != null) return found;
        }
        return null;
    }

    public String inputText(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "当前没有可读取的窗口。";
        AccessibilityNodeInfo target = findEditable(root, 0, true);
        if (target == null) return "屏幕上没有找到输入框（请先点击输入框使其获得焦点）。";
        Rect bounds = new Rect();
        target.getBoundsInScreen(bounds);
        if (bounds.width() > 0 && bounds.height() > 0 && !target.isFocused()) {
            dispatchTap(bounds.centerX(), bounds.centerY());
        }
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        boolean ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        if (!ok) {
            target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            ok = target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        }
        return ok ? "已输入文字。" : "输入失败：该输入框不允许直接设置文字。";
    }

    public boolean globalAction(int action) {
        return performGlobalAction(action);
    }

    public String takeScreenshotBase64() {
        if (Build.VERSION.SDK_INT < 30) return null;
        try {
            final CountDownLatch latch = new CountDownLatch(1);
            final AtomicReference<String> result = new AtomicReference<>();
            takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult screenshotResult) {
                    try {
                        Bitmap bitmap = Bitmap.wrapHardwareBuffer(
                                screenshotResult.getHardwareBuffer(), screenshotResult.getColorSpace());
                        if (bitmap != null) {
                            Bitmap soft = bitmap.copy(Bitmap.Config.ARGB_8888, false);
                            bitmap.recycle();
                            if (soft != null) {
                                int width = soft.getWidth();
                                int height = soft.getHeight();
                                if (width > 720) {
                                    int newHeight = (int) (height * (720f / width));
                                    Bitmap scaled = Bitmap.createScaledBitmap(soft, 720, newHeight, true);
                                    soft.recycle();
                                    soft = scaled;
                                }
                                ByteArrayOutputStream stream = new ByteArrayOutputStream();
                                soft.compress(Bitmap.CompressFormat.PNG, 100, stream);
                                byte[] bytes = stream.toByteArray();
                                result.set(android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP));
                                soft.recycle();
                            }
                        }
                    } catch (Throwable ignored) {
                    } finally {
                        latch.countDown();
                    }
                }

                @Override
                public void onFailure(int errorCode) {
                    latch.countDown();
                }
            });
            latch.await(4, TimeUnit.SECONDS);
            return result.get();
        } catch (Throwable error) {
            return null;
        }
    }
}
