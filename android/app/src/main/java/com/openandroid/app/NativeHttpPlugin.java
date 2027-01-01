package com.openandroid.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import okhttp3.Call;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

@CapacitorPlugin(name = "NativeHttp")
public class NativeHttpPlugin extends Plugin {

    private final OkHttpClient client = new OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build();
    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Map<String, Call> activeCalls = new ConcurrentHashMap<>();

    @PluginMethod
    public void stream(PluginCall call) {
        final String requestId = call.getString("requestId");
        final String url = call.getString("url");
        final String method = call.getString("method", "POST");
        final JSObject headers = call.getObject("headers");
        final String body = call.getString("body");

        if (requestId == null || url == null) {
            call.reject("requestId and url are required");
            return;
        }

        call.resolve();

        executor.execute(() -> {
            try {
                Request.Builder builder = new Request.Builder().url(url);
                if (headers != null) {
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        builder.header(key, headers.optString(key, ""));
                    }
                }
                if ("GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method)) {
                    builder.get();
                } else {
                    MediaType type = MediaType.parse("application/json; charset=utf-8");
                    builder.method(method, RequestBody.create(body == null ? "" : body, type));
                }

                Call okCall = client.newCall(builder.build());
                activeCalls.put(requestId, okCall);

                try (Response response = okCall.execute()) {
                    int status = response.code();
                    if (!response.isSuccessful()) {
                        ResponseBody errorBody = response.body();
                        String text = errorBody != null ? errorBody.string() : "";
                        emitError(requestId, "HTTP " + status + ": " + text);
                        return;
                    }
                    ResponseBody responseBody = response.body();
                    if (responseBody == null) {
                        emitDone(requestId, status);
                        return;
                    }
                    BufferedReader reader = new BufferedReader(
                            new InputStreamReader(responseBody.byteStream(), StandardCharsets.UTF_8));
                    String line;
                    while ((line = reader.readLine()) != null) {
                        emitChunk(requestId, line + "\n");
                    }
                    emitDone(requestId, status);
                } finally {
                    activeCalls.remove(requestId);
                }
            } catch (Exception error) {
                String message = error.getMessage() != null ? error.getMessage() : error.toString();
                if (!message.toLowerCase().contains("canceled") && !message.toLowerCase().contains("closed")) {
                    emitError(requestId, message);
                }
            }
        });
    }

    @PluginMethod
    public void abort(PluginCall call) {
        String requestId = call.getString("requestId");
        if (requestId != null) {
            Call okCall = activeCalls.remove(requestId);
            if (okCall != null) {
                okCall.cancel();
            }
        }
        call.resolve();
    }

    private void emitChunk(String requestId, String data) {
        JSObject event = new JSObject();
        event.put("requestId", requestId);
        event.put("data", data);
        notifyListeners("chunk", event);
    }

    private void emitDone(String requestId, int status) {
        JSObject event = new JSObject();
        event.put("requestId", requestId);
        event.put("status", status);
        notifyListeners("done", event);
    }

    private void emitError(String requestId, String message) {
        JSObject event = new JSObject();
        event.put("requestId", requestId);
        event.put("message", message);
        notifyListeners("error", event);
    }
}
