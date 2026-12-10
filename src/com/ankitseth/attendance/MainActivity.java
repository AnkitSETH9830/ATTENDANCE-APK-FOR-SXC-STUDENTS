package com.ankitseth.attendance;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * Standalone WebView host Activity serving bundled assets at https://sxc-app.local/.
 */
public class MainActivity extends Activity {
    private static final String APP_HOST = "sxc-app.local";
    private static final int REQ_NOTIF_PERM = 101;
    private static final int REQ_PICK_IMAGE = 102;
    private static final int REQ_FILE_CHOOSER = 103;

    private WebView webView;
    private String pendingNotifCbId;
    private String pendingImageCbId;
    private ValueCallback<Uri[]> pendingFileCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);

        webView.addJavascriptInterface(new SxcBridge(this), "__NATIVE_BRIDGE__");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && APP_HOST.equals(uri.getHost())) {
                    String path = uri.getPath();
                    if (path == null || path.isEmpty() || "/".equals(path)) path = "index.html";
                    if (path.startsWith("/")) path = path.substring(1);
                    try {
                        InputStream is = getAssets().open(path);
                        return new WebResourceResponse(mimeFor(path), encodingFor(path), is);
                    } catch (Exception e) {
                        return null;
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = filePathCallback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                startActivityForResult(Intent.createChooser(intent, "Select Screenshot"), REQ_FILE_CHOOSER);
                return true;
            }
        });

        AttendanceStateHelper.ensureChannel(this);
        AttendanceStateHelper.syncAllAlarmsFromState(this);
        webView.loadUrl("https://" + APP_HOST + "/index.html");
        handleIntentAction(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntentAction(intent);
    }

    private void handleIntentAction(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("action");
        if (action != null && !action.isEmpty() && webView != null) {
            final String json = "{\"action\":" + JSONObject.quote(action) + ",\"queued\":true}";
            webView.postDelayed(new Runnable() {
                @Override
                public void run() {
                    webView.evaluateJavascript("window.__NATIVE_EVENT__ && window.__NATIVE_EVENT__('notification', " + JSONObject.quote(json) + ");", null);
                }
            }, 600);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.evaluateJavascript("window.__NATIVE_EVENT__ && window.__NATIVE_EVENT__('resume', null);", null);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript("(window.__NATIVE_ON_BACK__ && window.__NATIVE_ON_BACK__()) ? '1' : '0'", new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String val) {
                    if (!"\"1\"".equals(val) && !"1".equals(val)) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                MainActivity.super.onBackPressed();
                            }
                        });
                    }
                }
            });
        } else {
            super.onBackPressed();
        }
    }

    public void requestNotificationsPermission(String cbId) {
        pendingNotifCbId = cbId;
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF_PERM);
        } else {
            resolveJsCallback(cbId, "\"granted\"");
        }
    }

    public void launchImagePicker(String cbId) {
        pendingImageCbId = cbId;
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        startActivityForResult(Intent.createChooser(intent, "Pick Attendance Screenshot"), REQ_PICK_IMAGE);
    }

    public void resolveJsCallback(final String cbId, final String jsonLiteral) {
        if (webView == null || cbId == null) return;
        webView.post(new Runnable() {
            @Override
            public void run() {
                String arg = JSONObject.quote(jsonLiteral);
                webView.evaluateJavascript("window.__NATIVE_CALLBACK__ && window.__NATIVE_CALLBACK__(" + JSONObject.quote(cbId) + ", " + arg + ");", null);
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF_PERM && pendingNotifCbId != null) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            resolveJsCallback(pendingNotifCbId, granted ? "\"granted\"" : "\"denied\"");
            pendingNotifCbId = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (pendingFileCallback != null) {
                Uri[] res = (resultCode == RESULT_OK && data != null && data.getData() != null)
                        ? new Uri[]{data.getData()}
                        : null;
                pendingFileCallback.onReceiveValue(res);
                pendingFileCallback = null;
            }
            return;
        }

        if (requestCode == REQ_PICK_IMAGE && pendingImageCbId != null) {
            final String cbId = pendingImageCbId;
            pendingImageCbId = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                resolveJsCallback(cbId, "null");
                return;
            }
            final Uri uri = data.getData();
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try (InputStream is = getContentResolver().openInputStream(uri)) {
                        if (is == null) {
                            resolveJsCallback(cbId, "null");
                            return;
                        }
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] tmp = new byte[16384];
                        int n;
                        while ((n = is.read(tmp)) != -1) buf.write(tmp, 0, n);
                        String mime = getContentResolver().getType(uri);
                        if (mime == null || !mime.startsWith("image/")) mime = "image/png";
                        String dataUrl = "data:" + mime + ";base64," + Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP);
                        resolveJsCallback(cbId, JSONObject.quote(dataUrl));
                    } catch (Exception e) {
                        resolveJsCallback(cbId, "null");
                    }
                }
            }).start();
        }
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".gz")) return "application/octet-stream";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private static String encodingFor(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".js") || p.endsWith(".css") || p.endsWith(".json")) return "utf-8";
        return null;
    }
}
