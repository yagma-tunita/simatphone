package com.openandroid.app;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

@CapacitorPlugin(name = "PhoneControl")
public class PhoneControlPlugin extends Plugin {

    private PhoneControlService service() {
        return PhoneControlService.getInstance();
    }

    private boolean requireService(PluginCall call) {
        if (service() == null) {
            call.reject("无障碍服务未开启。请先在系统设置中开启 OpenAndroid 无障碍服务（可点“去开启”按钮）。");
            return false;
        }
        return true;
    }

    @PluginMethod
    public void bringToFront(PluginCall call) {
        Intent intent = new Intent(getContext(), MainActivity.class);
        intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", PhoneControlService.isRunning());
        call.resolve(result);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void dumpScreen(PluginCall call) {
        if (!requireService(call)) return;
        JSObject result = new JSObject();
        result.put("text", service().dumpScreen());
        call.resolve(result);
    }

    @PluginMethod
    public void tap(PluginCall call) {
        if (!requireService(call)) return;
        float x = floatValue(call, "x");
        float y = floatValue(call, "y");
        boolean ok = service().dispatchTap(x, y);
        sleepQuietly(350);
        JSObject result = new JSObject();
        result.put("ok", ok);
        result.put("message", ok ? "已点击 (" + (int) x + ", " + (int) y + ")" : "点击失败");
        call.resolve(result);
    }

    @PluginMethod
    public void swipe(PluginCall call) {
        if (!requireService(call)) return;
        float x1 = floatValue(call, "x1");
        float y1 = floatValue(call, "y1");
        float x2 = floatValue(call, "x2");
        float y2 = floatValue(call, "y2");
        long duration = call.getInt("duration", 300);
        boolean ok = service().dispatchSwipe(x1, y1, x2, y2, duration);
        sleepQuietly(Math.min(duration, 1200) + 150);
        JSObject result = new JSObject();
        result.put("ok", ok);
        result.put("message", ok ? "已滑动" : "滑动失败");
        call.resolve(result);
    }

    @PluginMethod
    public void clickText(PluginCall call) {
        if (!requireService(call)) return;
        String text = call.getString("text", "");
        if (text.trim().isEmpty()) {
            call.reject("text 不能为空");
            return;
        }
        String message = service().clickText(text.trim());
        sleepQuietly(350);
        JSObject result = new JSObject();
        result.put("message", message);
        call.resolve(result);
    }

    @PluginMethod
    public void inputText(PluginCall call) {
        if (!requireService(call)) return;
        String text = call.getString("text", "");
        String message = service().inputText(text);
        sleepQuietly(250);
        JSObject result = new JSObject();
        result.put("message", message);
        call.resolve(result);
    }

    @PluginMethod
    public void key(PluginCall call) {
        if (!requireService(call)) return;
        String name = call.getString("name", "back");
        int action;
        if ("home".equals(name)) {
            action = AccessibilityService.GLOBAL_ACTION_HOME;
        } else if ("recents".equals(name)) {
            action = AccessibilityService.GLOBAL_ACTION_RECENTS;
        } else if ("notifications".equals(name)) {
            action = AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS;
        } else {
            action = AccessibilityService.GLOBAL_ACTION_BACK;
        }
        boolean ok = service().globalAction(action);
        sleepQuietly(300);
        JSObject result = new JSObject();
        result.put("ok", ok);
        result.put("message", ok ? "已执行按键: " + name : "按键失败");
        call.resolve(result);
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String query = call.getString("name", "").trim();
        if (query.isEmpty()) {
            call.reject("name 不能为空");
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN, null);
        launcher.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(launcher, 0);
        String lower = query.toLowerCase();
        ResolveInfo matched = null;
        for (ResolveInfo info : apps) {
            String pkg = info.activityInfo.packageName;
            String label = String.valueOf(info.loadLabel(pm));
            if (pkg.equals(query)) {
                matched = info;
                break;
            }
            if (matched == null && !query.contains(".")) {
                if (label.toLowerCase().contains(lower) || pkg.toLowerCase().contains(lower)) {
                    matched = info;
                }
            }
        }
        if (matched == null) {
            call.reject("没有找到应用：“" + query + "”。可以先用 list_apps 查看已安装应用。");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_MAIN);
        intent.addCategory(Intent.CATEGORY_LAUNCHER);
        intent.setClassName(matched.activityInfo.packageName, matched.activityInfo.name);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        getContext().startActivity(intent);
        sleepQuietly(600);
        JSObject result = new JSObject();
        result.put("message", "已打开 " + matched.loadLabel(pm) + " (" + matched.activityInfo.packageName + ")");
        call.resolve(result);
    }

    @PluginMethod
    public void listApps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Intent launcher = new Intent(Intent.ACTION_MAIN, null);
        launcher.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(launcher, 0);
        List<String> lines = new ArrayList<>();
        for (ResolveInfo info : apps) {
            String label = String.valueOf(info.loadLabel(pm));
            lines.add(label + " | " + info.activityInfo.packageName);
        }
        Collections.sort(lines, String.CASE_INSENSITIVE_ORDER);
        StringBuilder sb = new StringBuilder();
        for (String line : lines) {
            if (sb.length() > 0) sb.append("\n");
            sb.append(line);
        }
        JSObject result = new JSObject();
        result.put("text", sb.toString());
        call.resolve(result);
    }

    @PluginMethod
    public void screenshot(PluginCall call) {
        if (!requireService(call)) return;
        String base64 = service().takeScreenshotBase64();
        if (base64 == null) {
            call.reject("截图失败（系统限制或版本不支持）。");
            return;
        }
        JSObject result = new JSObject();
        result.put("image", base64);
        call.resolve(result);
    }

    private static float floatValue(PluginCall call, String key) {
        Double value = call.getDouble(key);
        return value == null ? 0f : value.floatValue();
    }

    private static void sleepQuietly(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException ignored) {
        }
    }
}
