package com.ankitseth.attendance;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Shared state, notification helper, and exact/inexact AlarmManager scheduling.
 */
public final class AttendanceStateHelper {
    public static final String PREFS_NAME = "sxc_attendance_prefs";
    public static final String KEY_STATE = "sxc.attendance.state.v1";
    public static final String CHANNEL_ID = "attendance-reminders";
    public static final int NOTIF_ID_MORNING = 1001;
    public static final int NOTIF_ID_FOLLOWUP = 1002;
    public static final int NOTIF_ID_CONFIRM = 1003;

    public static final String ACTION_MORNING = "com.ankitseth.attendance.ACTION_MORNING";
    public static final String ACTION_FOLLOWUP = "com.ankitseth.attendance.ACTION_FOLLOWUP";
    public static final String ACTION_ATTENDED_ALL = "com.ankitseth.attendance.ACTION_ATTENDED_ALL";
    public static final String ACTION_MISSED_ALL = "com.ankitseth.attendance.ACTION_MISSED_ALL";

    private AttendanceStateHelper() {}

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static String getRawState(Context ctx) {
        return prefs(ctx).getString(KEY_STATE, "");
    }

    public static void putRawState(Context ctx, String json) {
        prefs(ctx).edit().putString(KEY_STATE, json).apply();
    }

    public static String todayDateKey() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    public static int todayDow() {
        // JS Date.getDay(): 0 = Sunday .. 6 = Saturday
        return Calendar.getInstance().get(Calendar.DAY_OF_WEEK) - 1;
    }

    public static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Daily Attendance Reminders",
                        NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("Morning college attendance prompt and post-college check");
                ch.enableVibration(true);
                nm.createNotificationChannel(ch);
            }
        }
    }

    public static void showPromptNotification(Context ctx, int notifId, String title, String body) {
        ensureChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.putExtra("action", "missed_some");
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(ctx, 10, openIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent allIntent = new Intent(ctx, AttendanceActionReceiver.class);
        allIntent.setAction(ACTION_ATTENDED_ALL);
        allIntent.putExtra("notif_id", notifId);
        PendingIntent allPi = PendingIntent.getBroadcast(ctx, 11, allIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent missIntent = new Intent(ctx, AttendanceActionReceiver.class);
        missIntent.setAction(ACTION_MISSED_ALL);
        missIntent.putExtra("notif_id", notifId);
        PendingIntent missPi = PendingIntent.getBroadcast(ctx, 12, missIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_ID)
                : new Notification.Builder(ctx);

        b.setSmallIcon(android.R.drawable.ic_menu_today)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setContentIntent(openPi)
                .addAction(new Notification.Action.Builder(0, "Yes, All Periods", allPi).build())
                .addAction(new Notification.Action.Builder(0, "Missed Some", openPi).build())
                .addAction(new Notification.Action.Builder(0, "Didn't Go", missPi).build());

        nm.notify(notifId, b.build());
    }

    public static int markTodayAll(Context ctx, String targetStatus) {
        String raw = getRawState(ctx);
        if (raw == null || raw.isEmpty()) return 0;
        try {
            JSONObject state = new JSONObject(raw);
            JSONObject timetable = state.optJSONObject("timetable");
            JSONArray subjects = state.optJSONArray("subjects");
            if (timetable == null || subjects == null) return 0;

            String dowKey = String.valueOf(todayDow());
            JSONArray periods = timetable.optJSONArray(dowKey);
            if (periods == null || periods.length() == 0) return 0;

            JSONObject logs = state.optJSONObject("logs");
            if (logs == null) {
                logs = new JSONObject();
                state.put("logs", logs);
            }
            String dateKey = todayDateKey();
            JSONObject dayLog = logs.optJSONObject(dateKey);
            if (dayLog == null) {
                dayLog = new JSONObject();
                logs.put(dateKey, dayLog);
            }

            int changed = 0;
            int nextA = "attended".equals(targetStatus) ? 1 : 0;
            int nextD = ("attended".equals(targetStatus) || "missed".equals(targetStatus)) ? 1 : 0;

            for (int i = 0; i < periods.length(); i++) {
                String subId = periods.optString(i, "");
                if (subId.isEmpty()) continue;
                String pKey = String.valueOf(i);
                JSONObject oldEntry = dayLog.optJSONObject(pKey);
                String oldStatus = oldEntry != null ? oldEntry.optString("status", "pending") : "pending";
                if (targetStatus.equals(oldStatus)) continue;

                int prevA = "attended".equals(oldStatus) ? 1 : 0;
                int prevD = ("attended".equals(oldStatus) || "missed".equals(oldStatus)) ? 1 : 0;

                for (int s = 0; s < subjects.length(); s++) {
                    JSONObject sub = subjects.optJSONObject(s);
                    if (sub != null && subId.equals(sub.optString("id"))) {
                        sub.put("attended", Math.max(0, sub.optInt("attended", 0) + (nextA - prevA)));
                        sub.put("delivered", Math.max(0, sub.optInt("delivered", 0) + (nextD - prevD)));
                        break;
                    }
                }
                JSONObject entry = new JSONObject();
                entry.put("subjectId", subId);
                entry.put("status", targetStatus);
                entry.put("updatedAt", System.currentTimeMillis());
                dayLog.put(pKey, entry);
                changed++;
            }

            putRawState(ctx, state.toString());
            return changed;
        } catch (Exception e) {
            return 0;
        }
    }

    public static boolean isTodayLogged(Context ctx) {
        String raw = getRawState(ctx);
        if (raw == null || raw.isEmpty()) return false;
        try {
            JSONObject state = new JSONObject(raw);
            JSONObject timetable = state.optJSONObject("timetable");
            if (timetable == null) return true;
            JSONArray periods = timetable.optJSONArray(String.valueOf(todayDow()));
            if (periods == null || periods.length() == 0) return true;
            JSONObject logs = state.optJSONObject("logs");
            JSONObject dayLog = logs != null ? logs.optJSONObject(todayDateKey()) : null;
            if (dayLog == null) return false;
            for (int i = 0; i < periods.length(); i++) {
                JSONObject entry = dayLog.optJSONObject(String.valueOf(i));
                String st = entry != null ? entry.optString("status", "pending") : "pending";
                if ("pending".equals(st) || st.isEmpty()) return false;
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static boolean isActiveDayToday(Context ctx) {
        String raw = getRawState(ctx);
        if (raw == null || raw.isEmpty()) return todayDow() != 0;
        try {
            JSONObject state = new JSONObject(raw);
            JSONObject settings = state.optJSONObject("settings");
            if (settings == null) return todayDow() != 0;
            JSONArray days = settings.optJSONArray("activeDays");
            if (days == null) return todayDow() != 0;
            int today = todayDow();
            for (int i = 0; i < days.length(); i++) {
                if (days.optInt(i, -1) == today) return true;
            }
            return false;
        } catch (Exception e) {
            return todayDow() != 0;
        }
    }

    public static void scheduleNextAlarm(Context ctx, String action, String hhmm, int reqCode) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;

        int hour = 8, min = 15;
        try {
            String[] parts = hhmm.split(":");
            hour = Integer.parseInt(parts[0].trim());
            min = Integer.parseInt(parts[1].trim());
        } catch (Exception ignored) {}

        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, min);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 5000L) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }

        Intent intent = new Intent(ctx, AlarmReceiver.class);
        intent.setAction(action);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, reqCode, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        long triggerAt = cal.getTimeInMillis();
        boolean canExact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (canExact) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        }
    }

    public static void cancelAlarm(Context ctx, String action, int reqCode) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(ctx, AlarmReceiver.class);
        intent.setAction(action);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, reqCode, intent, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    public static void syncAllAlarmsFromState(Context ctx) {
        String raw = getRawState(ctx);
        boolean remEnabled = true;
        String remTime = "08:15";
        boolean followEnabled = true;
        String followTime = "10:05";

        if (raw != null && !raw.isEmpty()) {
            try {
                JSONObject settings = new JSONObject(raw).optJSONObject("settings");
                if (settings != null) {
                    remEnabled = settings.optBoolean("reminderEnabled", true);
                    remTime = settings.optString("reminderTime", "08:15");
                    followEnabled = settings.optBoolean("followUpEnabled", true);
                    followTime = settings.optString("followUpTime", "10:05");
                }
            } catch (Exception ignored) {}
        }

        if (remEnabled) {
            scheduleNextAlarm(ctx, ACTION_MORNING, remTime, 201);
        } else {
            cancelAlarm(ctx, ACTION_MORNING, 201);
        }

        if (remEnabled && followEnabled) {
            scheduleNextAlarm(ctx, ACTION_FOLLOWUP, followTime, 202);
        } else {
            cancelAlarm(ctx, ACTION_FOLLOWUP, 202);
        }
    }
}
