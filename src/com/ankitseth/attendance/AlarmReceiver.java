package com.ankitseth.attendance;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

/**
 * Fires daily morning reminders, post-college unlogged follow-up checks, and reboot rescheduling.
 */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : "";
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            AttendanceStateHelper.syncAllAlarmsFromState(context);
            return;
        }

        String start = "06:00";
        String end = "10:00";
        String raw = AttendanceStateHelper.getRawState(context);
        if (raw != null && !raw.isEmpty()) {
            try {
                JSONObject settings = new JSONObject(raw).optJSONObject("settings");
                if (settings != null) {
                    start = settings.optString("collegeStart", "06:00");
                    end = settings.optString("collegeEnd", "10:00");
                }
            } catch (Exception ignored) {}
        }

        if (AttendanceStateHelper.ACTION_MORNING.equals(action)) {
            if (AttendanceStateHelper.isActiveDayToday(context)) {
                AttendanceStateHelper.showPromptNotification(
                        context,
                        AttendanceStateHelper.NOTIF_ID_MORNING,
                        "Did you attend college today?",
                        "College window " + start + "–" + end + ". Tap \"Yes, All Periods\" if you attended every class."
                );
            }
            AttendanceStateHelper.syncAllAlarmsFromState(context);
        } else if (AttendanceStateHelper.ACTION_FOLLOWUP.equals(action)) {
            if (AttendanceStateHelper.isActiveDayToday(context) && !AttendanceStateHelper.isTodayLogged(context)) {
                AttendanceStateHelper.showPromptNotification(
                        context,
                        AttendanceStateHelper.NOTIF_ID_FOLLOWUP,
                        "College ended — log today's classes",
                        "Did you attend all periods between " + start + " and " + end + "?"
                );
            }
            AttendanceStateHelper.syncAllAlarmsFromState(context);
        }
    }
}
