package com.readest.native_bridge

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * The daily reading reminder: a notification at a set time, on days whose
 * reading goal is not met yet. The app hands over the wording and the last day
 * the goal was met, so the reminder never has to start the app to decide.
 */
internal object ReadingReminder {
    const val ACTION_REMIND = "com.readest.native_bridge.READING_REMINDER"
    private const val TAG = "ReadingReminder"
    private const val PREFS = "readest_reading_reminder_v1"
    private const val CHANNEL_ID = "reading_reminder"
    private const val NOTIFICATION_ID = 7301

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The next time the clock shows [hour]:[minute] after [now]. */
    fun nextTrigger(now: Long, hour: Int, minute: Int, zone: TimeZone): Long {
        val at = Calendar.getInstance(zone)
        at.timeInMillis = now
        at.set(Calendar.HOUR_OF_DAY, hour)
        at.set(Calendar.MINUTE, minute)
        at.set(Calendar.SECOND, 0)
        at.set(Calendar.MILLISECOND, 0)
        if (at.timeInMillis <= now) at.add(Calendar.DAY_OF_MONTH, 1)
        return at.timeInMillis
    }

    /** The day of [now] as YYYY-MM-DD, as the app writes it. */
    fun dayKey(now: Long, zone: TimeZone): String {
        val at = Calendar.getInstance(zone)
        at.timeInMillis = now
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            at.get(Calendar.YEAR),
            at.get(Calendar.MONTH) + 1,
            at.get(Calendar.DAY_OF_MONTH)
        )
    }

    fun save(context: Context, args: ReadingReminderArgs) {
        val edit = prefs(context).edit()
            .putBoolean("enabled", args.enabled)
            .putInt("hour", args.hour.coerceIn(0, 23))
            .putInt("minute", args.minute.coerceIn(0, 59))
            .putString("title", args.title)
            .putString("body", args.body)
            .putString("channelName", args.channelName)
        // Left out, the day kept before still holds.
        args.metOn?.let { edit.putString("metOn", it) }
        edit.apply()
        if (metToday(context)) manager(context).cancel(NOTIFICATION_ID)
        schedule(context)
    }

    private fun metToday(context: Context) =
        prefs(context).getString("metOn", "") ==
            dayKey(System.currentTimeMillis(), TimeZone.getDefault())

    private fun manager(context: Context) =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun immutable(flags: Int) =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags or PendingIntent.FLAG_IMMUTABLE
        } else {
            flags
        }

    /** Sets the next alarm, or takes it away when the reminder is off. */
    fun schedule(context: Context) {
        val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, ReadingReminderReceiver::class.java).setAction(ACTION_REMIND)
        val pending = PendingIntent.getBroadcast(
            context,
            0,
            intent,
            immutable(PendingIntent.FLAG_UPDATE_CURRENT)
        )
        val saved = prefs(context)
        if (!saved.getBoolean("enabled", false)) {
            alarms.cancel(pending)
            return
        }
        val at = nextTrigger(
            System.currentTimeMillis(),
            saved.getInt("hour", 20),
            saved.getInt("minute", 0),
            TimeZone.getDefault()
        )
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            alarms.setExact(AlarmManager.RTC_WAKEUP, at, pending)
            return
        }
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
        if (exact) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        }
    }

    /** Shows the notification, unless the reminder is off or today's goal is met. */
    fun remind(context: Context) {
        val saved = prefs(context)
        if (!saved.getBoolean("enabled", false) || metToday(context)) return
        val manager = manager(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val name = saved.getString("channelName", null).orEmpty().ifEmpty { "Reading reminder" }
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_reading_reminder)
            .setContentTitle(saved.getString("title", ""))
            .setContentText(saved.getString("body", ""))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
            builder.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    0,
                    launch,
                    immutable(PendingIntent.FLAG_UPDATE_CURRENT)
                )
            )
        }
        try {
            manager.notify(NOTIFICATION_ID, builder.build())
        } catch (e: SecurityException) {
            Log.w(TAG, "notifications are not allowed", e)
        }
    }
}

/**
 * Rings the reminder and sets the next one. Alarms are lost when the phone
 * restarts, and are wrong after its clock or time zone changes, so it also
 * runs then.
 */
class ReadingReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ReadingReminder.ACTION_REMIND) ReadingReminder.remind(context)
        ReadingReminder.schedule(context)
    }
}
