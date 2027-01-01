package com.openandroid.app;

import android.content.res.AssetManager;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "NodeBridge")
public class NodeBridgePlugin extends Plugin {

    private static final String TAG = "NodeBridge";
    private static volatile NodeBridgePlugin instance;
    private volatile boolean started = false;
    private boolean libsLoaded = false;

    private native int nativeStartNode(String[] args, String modulesPath, boolean redirectOutputToLogcat);
    private native void nativeSendMessage(String channelName, String message);

    static void onNodeMessage(String channel, String message) {
        NodeBridgePlugin plugin = instance;
        if (plugin == null) return;
        JSObject event = new JSObject();
        event.put("channel", channel);
        event.put("message", message);
        plugin.notifyListeners("nodeMessage", event);
    }

    @Override
    public void load() {
        instance = this;
    }

    private boolean ensureLibs() {
        if (libsLoaded) return true;
        try {
            System.loadLibrary("node");
            System.loadLibrary("nodebridge");
            libsLoaded = true;
            return true;
        } catch (Throwable error) {
            Log.e(TAG, "Failed to load Node runtime", error);
            return false;
        }
    }

    private static void copyAssetDir(AssetManager assets, String assetPath, File target) throws IOException {
        String[] children = assets.list(assetPath);
        if (children == null || children.length == 0) {
            File parent = target.getParentFile();
            if (parent != null) parent.mkdirs();
            try (InputStream in = assets.open(assetPath);
                 OutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
            return;
        }
        if (!target.exists() && !target.mkdirs()) {
            throw new IOException("Cannot create directory " + target);
        }
        for (String child : children) {
            copyAssetDir(assets, assetPath + "/" + child, new File(target, child));
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!ensureLibs()) {
            call.reject("The Node runtime is not available on this device build.");
            return;
        }
        if (started) {
            call.resolve();
            return;
        }
        try {
            File dataDir = new File(getContext().getFilesDir(), "nodejs");
            File projectDir = new File(dataDir, "nodejs-project");
            File modulesDir = new File(dataDir, "nodejs-modules");
            AssetManager assets = getContext().getAssets();
            copyAssetDir(assets, "nodejs-project", projectDir);
            copyAssetDir(assets, "nodejs-modules", modulesDir);

            String workspace = call.getString("workspace", "opencode");
            File external = getContext().getExternalFilesDir(null);
            File workspaceDir = new File(external, workspace);
            workspaceDir.mkdirs();

            String mainJs = new File(projectDir, "main.js").getAbsolutePath();
            String modulesPath = modulesDir.getAbsolutePath();
            String[] args = new String[] {
                "node",
                mainJs,
                workspaceDir.getAbsolutePath(),
                dataDir.getAbsolutePath()
            };

            started = true;
            Thread thread = new Thread(() -> {
                try {
                    int code = nativeStartNode(args, modulesPath, true);
                    Log.i(TAG, "Node exited with code " + code);
                } catch (Throwable error) {
                    Log.e(TAG, "Node crashed", error);
                } finally {
                    started = false;
                }
            }, "nodejs-runtime");
            thread.start();
            call.resolve();
        } catch (Exception error) {
            started = false;
            call.reject("Failed to start Node: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String channel = call.getString("channel", "shell");
        String message = call.getString("message");
        if (message == null) {
            call.reject("message is required");
            return;
        }
        try {
            nativeSendMessage(channel, message);
            call.resolve();
        } catch (Exception error) {
            call.reject("Failed to send message to Node: " + error.getMessage(), error);
        }
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        File external = getContext().getExternalFilesDir(null);
        result.put("externalFilesDir", external != null ? external.getAbsolutePath() : "");
        result.put("dataDir", new File(getContext().getFilesDir(), "nodejs").getAbsolutePath());
        result.put("started", started);
        call.resolve(result);
    }
}
