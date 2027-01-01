package com.openandroid.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "Storage")
public class StoragePlugin extends Plugin {

    private static final int MAX_TEXT_BYTES = 2_000_000;
    private static final int MAX_BINARY_BYTES = 20_000_000;
    private static final int MAX_TEXT_CHARS = 200_000;

    private boolean appOwn(File file) {
        File base = getContext().getExternalFilesDir(null);
        return base != null && file.getAbsolutePath().startsWith(base.getAbsolutePath());
    }

    private File resolve(String path) throws Exception {
        if (path == null || path.trim().isEmpty()) throw new Exception("路径不能为空");
        String clean = path.trim().replace("\\", "/");
        if (clean.contains("..")) throw new Exception("非法路径");
        File file = new File(clean);
        String root = Environment.getExternalStorageDirectory().getAbsolutePath();
        if (!appOwn(file) && !file.getAbsolutePath().startsWith(root)) {
            throw new Exception("只允许访问 " + root + " 目录");
        }
        return file;
    }

    private boolean canAccess(File file) {
        return Environment.isExternalStorageManager() || appOwn(file);
    }

    @PluginMethod
    public void hasAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("access", Environment.isExternalStorageManager());
        call.resolve(result);
    }

    @PluginMethod
    public void request(PluginCall call) {
        Intent intent = new Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void stat(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            JSObject result = new JSObject();
            result.put("exists", file.exists());
            result.put("type", file.isDirectory() ? "directory" : "file");
            result.put("size", file.length());
            result.put("mtime", file.lastModified());
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void listDir(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!file.exists() || !file.isDirectory()) {
                call.reject("目录不存在：" + file.getAbsolutePath());
                return;
            }
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能读取此目录，请在设置里授权。");
                return;
            }
            File[] children = file.listFiles();
            JSArray items = new JSArray();
            if (children != null) {
                java.util.Arrays.sort(children, (a, b) -> {
                    if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
                    return a.getName().compareToIgnoreCase(b.getName());
                });
                for (File child : children) {
                    JSObject item = new JSObject();
                    item.put("name", child.getName());
                    item.put("type", child.isDirectory() ? "directory" : "file");
                    item.put("size", child.length());
                    item.put("mtime", child.lastModified());
                    items.put(item);
                }
            }
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("items", items);
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void readText(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!file.exists() || file.isDirectory()) {
                call.reject("文件不存在：" + file.getAbsolutePath());
                return;
            }
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能读取此文件，请在设置里授权。");
                return;
            }
            byte[] bytes = readBytes(file, MAX_TEXT_BYTES);
            boolean truncatedBytes = file.length() > MAX_TEXT_BYTES;
            String text = new String(bytes, StandardCharsets.UTF_8);
            boolean truncatedChars = text.length() > MAX_TEXT_CHARS;
            if (truncatedChars) text = text.substring(0, MAX_TEXT_CHARS);
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("text", text);
            result.put("truncated", truncatedBytes || truncatedChars);
            result.put("bytes", file.length());
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void readBinary(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!file.exists() || file.isDirectory()) {
                call.reject("文件不存在：" + file.getAbsolutePath());
                return;
            }
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能读取此文件，请在设置里授权。");
                return;
            }
            if (file.length() > MAX_BINARY_BYTES) {
                call.reject("文件过大（超过 20MB），无法读取。");
                return;
            }
            byte[] bytes = readBytes(file, MAX_BINARY_BYTES);
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP));
            result.put("bytes", file.length());
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void writeText(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能写入此位置，请在设置里授权。");
                return;
            }
            File parent = file.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            byte[] data = call.getString("text", "").getBytes(StandardCharsets.UTF_8);
            try (FileOutputStream stream = new FileOutputStream(file)) {
                stream.write(data);
            }
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("bytes", data.length);
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void writeBinary(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能写入此位置，请在设置里授权。");
                return;
            }
            File parent = file.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            byte[] data = android.util.Base64.decode(call.getString("base64", ""), android.util.Base64.DEFAULT);
            try (FileOutputStream stream = new FileOutputStream(file)) {
                stream.write(data);
            }
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("bytes", data.length);
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    @PluginMethod
    public void deletePath(PluginCall call) {
        try {
            File file = resolve(call.getString("path"));
            if (!file.exists()) {
                JSObject result = new JSObject();
                result.put("path", file.getAbsolutePath());
                result.put("deleted", false);
                call.resolve(result);
                return;
            }
            if (!canAccess(file)) {
                call.reject("需要“所有文件访问”权限才能删除此路径，请在设置里授权。");
                return;
            }
            boolean deleted = deleteRecursive(file);
            JSObject result = new JSObject();
            result.put("path", file.getAbsolutePath());
            result.put("deleted", deleted);
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage(), error);
        }
    }

    private static byte[] readBytes(File file, int max) throws IOException {
        int length = (int) Math.min(file.length(), max);
        byte[] buffer = new byte[length];
        try (FileInputStream stream = new FileInputStream(file)) {
            int offset = 0;
            while (offset < length) {
                int read = stream.read(buffer, offset, length - offset);
                if (read < 0) break;
                offset += read;
            }
        }
        return buffer;
    }

    private static boolean deleteRecursive(File file) {
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        return file.delete();
    }
}
