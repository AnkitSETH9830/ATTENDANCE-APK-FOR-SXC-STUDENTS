package com.ankitseth.attendance;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Handles one-tap "Yes, All Periods" and "Didn't Go" actions directly from the notification shade.
 */
public class AttendanceActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        int notifId = intent.getIntExtra("notif_id", AttendanceStateHelper.NOTIF_ID_MORNING);

        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(notifId);

        String targetStatus = AttendanceStateHelper.ACTION_ATTENDED_ALL.equals(action) ? "attended"
                : AttendanceStateHelper.ACTION_MISSED_ALL.equals(action) ? "missed" : null;
        if (targetStatus == null) return;

        int changed = AttendanceStateHelper.markTodayAll(context, targetStatus);
        AttendanceStateHelper.ensureChannel(context);

        if (nm != null) {
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(context, AttendanceStateHelper.CHANNEL_ID)
                    : new Notification.Builder(context);
            String title = "attended".equals(targetStatus) ? "Marked All Periods Attended" : "Marked Absent Today";
            String body = changed > 0
                    ? "Updated " + changed + " period" + (changed > 1 ? "s" : "") + " for today."
                    : "No pending periods left for today.";
            b.setSmallIcon(android.R.drawable.ic_menu_today)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setAutoCancel(true);
            nm.notify(AttendanceStateHelper.NOTIF_ID_CONFIRM, b.build());
        }
    }
}
