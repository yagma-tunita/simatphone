package com.openandroid.app;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeHttpPlugin.class);
        registerPlugin(NodeBridgePlugin.class);
        registerPlugin(PhoneControlPlugin.class);
        registerPlugin(PdfPlugin.class);
        registerPlugin(StoragePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        try {
            Intent keepAlive = new Intent(this, KeepAliveService.class);
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                startForegroundService(keepAlive);
            } else {
                startService(keepAlive);
            }
        } catch (Throwable ignored) {
        }
    }
}
