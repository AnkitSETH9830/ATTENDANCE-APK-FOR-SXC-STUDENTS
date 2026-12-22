package com.ankitseth.attendance;

import android.Manifest;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.app.TimePickerDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.EditText;
import android.widget.TimePicker;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * JavascriptInterface bridging storage, CORS-free HTTP/cookies, dialogs, reminders, and image picking.
 */
public class SxcBridge {
    private static final String MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

    private final MainActivity activity;
    private final CookieManager cookieManager;

    public SxcBridge(MainActivity activity) {
        this.activity = activity;
        this.cookieManager = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
        CookieHandler.setDefault(this.cookieManager);
    }

    @JavascriptInterface
    public String storageGet(String key) {
        if (AttendanceStateHelper.KEY_STATE.equals(key)) {
            return AttendanceStateHelper.getRawState(activity);
        }
        return AttendanceStateHelper.prefs(activity).getString(key, "");
    }

    @JavascriptInterface
    public void storageSet(String key, String value) {
        if (AttendanceStateHelper.KEY_STATE.equals(key)) {
            AttendanceStateHelper.putRawState(activity, value);
        } else {
            AttendanceStateHelper.prefs(activity).edit().putString(key, value).apply();
        }
    }

    @JavascriptInterface
    public void storageRemove(String key) {
        AttendanceStateHelper.prefs(activity).edit().remove(key).apply();
    }

    @JavascriptInterface
    public String nativeFetch(String urlStr, String method, String contentType, String body) {
        JSONObject out = new JSONObject();
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method != null ? method : "GET");
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(25000);
            conn.setRequestProperty("User-Agent", MOBILE_UA);
            conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/*,*/*;q=0.8");
            if (urlStr != null && urlStr.contains("online.sxccal.edu")) {
                conn.setRequestProperty("Referer", "https://online.sxccal.edu/WebAttn_BCOM/Attendance.aspx");
            }

            if ("POST".equalsIgnoreCase(method) && body != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", contentType != null ? contentType : "application/x-www-form-urlencoded");
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
            }

            int status = conn.getResponseCode();
            InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (is != null) {
                byte[] tmp = new byte[8192];
                int n;
                while ((n = is.read(tmp)) != -1) {
                    buf.write(tmp, 0, n);
                }
                is.close();
            }
            out.put("status", status);
            out.put("contentType", conn.getContentType() != null ? conn.getContentType() : "text/html");
            out.put("base64", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP));
        } catch (Exception e) {
            try {
                out.put("error", e.getMessage() != null ? e.getMessage() : "Network error");
            } catch (Exception ignored) {}
        } finally {
            if (conn != null) conn.disconnect();
        }
        return out.toString();
    }

    @JavascriptInterface
    public String queryPermission(String name) {
        if ("notifications".equals(name) && Build.VERSION.SDK_INT >= 33) {
            boolean ok = activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            return ok ? "granted" : "prompt";
        }
        return "granted";
    }

    @JavascriptInterface
    public void requestPermission(final String cbId, final String name) {
        if ("notifications".equals(name) && Build.VERSION.SDK_INT >= 33) {
            boolean ok = activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            if (ok) {
                activity.resolveJsCallback(cbId, "\"granted\"");
            } else {
                activity.requestNotificationsPermission(cbId);
            }
            return;
        }
        activity.resolveJsCallback(cbId, "\"granted\"");
    }

    @JavascriptInterface
    public void toast(final String text) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(activity, text, Toast.LENGTH_SHORT).show();
            }
        });
    }

    @JavascriptInterface
    public void haptic(String kind) {
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            long ms = "error".equals(kind) ? 45 : "success".equals(kind) ? 28 : 16;
            if (Build.VERSION.SDK_INT >= 26) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(ms);
            }
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void showConfirm(final String cbId, final String title, final String message, final String ok, final String cancel) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                new AlertDialog.Builder(activity)
                        .setTitle(title)
                        .setMessage(message)
                        .setPositiveButton(ok, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                activity.resolveJsCallback(cbId, "true");
                            }
                        })
                        .setNegativeButton(cancel, new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                activity.resolveJsCallback(cbId, "false");
                            }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override
                            public void onCancel(DialogInterface d) {
                                activity.resolveJsCallback(cbId, "false");
                            }
                        })
                        .show();
            }
        });
    }

    @JavascriptInterface
    public void showPrompt(final String cbId, final String title, final String message, final String value, final String placeholder) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                final EditText input = new EditText(activity);
                input.setText(value != null ? value : "");
                if (placeholder != null && !placeholder.isEmpty()) input.setHint(placeholder);
                int pad = (int) (18 * activity.getResources().getDisplayMetrics().density);
                input.setPadding(pad, pad / 2, pad, pad / 2);

                AlertDialog.Builder b = new AlertDialog.Builder(activity)
                        .setTitle(title)
                        .setView(input)
                        .setPositiveButton("OK", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                activity.resolveJsCallback(cbId, JSONObject.quote(input.getText().toString()));
                            }
                        })
                        .setNegativeButton("Cancel", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                                activity.resolveJsCallback(cbId, "null");
                            }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override
                            public void onCancel(DialogInterface d) {
                                activity.resolveJsCallback(cbId, "null");
                            }
                        });
                if (message != null && !message.isEmpty()) b.setMessage(message);
                b.show();
            }
        });
    }

    @JavascriptInterface
    public void pickTime(final String cbId, final String value) {
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                int hour = 8, min = 15;
                try {
                    String[] parts = value.split(":");
                    hour = Integer.parseInt(parts[0]);
                    min = Integer.parseInt(parts[1]);
                } catch (Exception ignored) {}

                TimePickerDialog dlg = new TimePickerDialog(activity, new TimePickerDialog.OnTimeSetListener() {
                    @Override
                    public void onTimeSet(TimePicker view, int h, int m) {
                        String res = String.format(Locale.US, "%02d:%02d", h, m);
                        activity.resolveJsCallback(cbId, JSONObject.quote(res));
                    }
                }, hour, min, false);
                dlg.setOnCancelListener(new DialogInterface.OnCancelListener() {
                    @Override
                    public void onCancel(DialogInterface d) {
                        activity.resolveJsCallback(cbId, "null");
                    }
                });
                dlg.show();
            }
        });
    }

    @JavascriptInterface
    public void pickImage(String cbId) {
        activity.launchImagePicker(cbId);
    }

    @JavascriptInterface
    public void scheduleMorningReminder(String hhmm, String daysCsv) {
        AttendanceStateHelper.syncAllAlarmsFromState(activity);
    }

    @JavascriptInterface
    public void cancelReminder(String id) {
        AttendanceStateHelper.cancelAlarm(activity, AttendanceStateHelper.ACTION_MORNING, 201);
    }

    @JavascriptInterface
    public void scheduleFollowUp(String hhmm, String daysCsv) {
        AttendanceStateHelper.syncAllAlarmsFromState(activity);
    }

    @JavascriptInterface
    public void cancelFollowUp() {
        AttendanceStateHelper.cancelAlarm(activity, AttendanceStateHelper.ACTION_FOLLOWUP, 202);
    }

    @JavascriptInterface
    public void showReminderNow(String title, String body) {
        AttendanceStateHelper.showPromptNotification(
                activity,
                AttendanceStateHelper.NOTIF_ID_MORNING,
                title,
                body
        );
    }

    @JavascriptInterface
    public void dismissNotification(String id) {
        NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(AttendanceStateHelper.NOTIF_ID_MORNING);
    }
}
