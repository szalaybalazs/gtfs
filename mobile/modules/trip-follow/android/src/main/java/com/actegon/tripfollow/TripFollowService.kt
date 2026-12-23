package com.actegon.tripfollow

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.text.SpannableString
import android.text.style.StyleSpan
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.max
import kotlin.math.min

/**
 * The notification of a followed trip (iOS's Live Activity): counts down to leaving, then to getting off, warns one stop
 * before, and ends by itself. It goes on from the last times it was given if JavaScript doesn't answer, also when Android
 * ended the app and started this again.
 */
class TripFollowService : Service() {
  private val main = Handler(Looper.getMainLooper())
  private val tick = Runnable { step(refresh = true) }
  private var trip: Followed? = null
  /** The stop already warned about */
  private var warned: String? = null
  private var wake: PowerManager.WakeLock? = null
  private var started = 0L
  /** When the clock comes back for a change or for new times, and whether it comes sooner, only for the countdown's next minute */
  private var dueAt = 0L
  private var minuteOnly = false
  private val store by lazy { getSharedPreferences("trip-follow", MODE_PRIVATE) }
  private val notifications by lazy { NotificationManagerCompat.from(this) }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP) {
      end()
      return START_NOT_STICKY
    }
    if (intent?.action == CAUGHT && running === this) {
      listener?.invoke("caught")
      return START_NOT_STICKY
    }
    val first = pending ?: trip ?: store.getString(KEY, null)?.let { runCatching { Followed.saved(it) }.getOrNull() }
    pending = null
    if (first == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    // Another trip: its stop is warned about anew
    if (trip?.url != first.url) {
      forgetWarning()
      started = System.currentTimeMillis()
    }
    keep(first)
    running = this
    channels(first)
    val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    try {
      ServiceCompat.startForeground(this, ONGOING, draw(first), type)
    } catch (_: IllegalStateException) {
      // Android 12 and later may not allow it without the app in front
      end()
      return START_NOT_STICKY
    }
    // Keeps the clock going with the screen off: the warning has to come on time
    if (wake == null) wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "budapestgone:trip").apply { setReferenceCounted(false) }
    wake?.acquire(MAX_MS)
    step(refresh = false)
    return START_STICKY
  }

  override fun onDestroy() {
    main.removeCallbacks(tick)
    if (wake?.isHeld == true) wake?.release()
    if (running === this) running = null
    super.onDestroy()
  }

  private fun change(next: Followed) {
    if (trip?.alightId != next.alightId) forgetWarning()
    keep(next)
    step(refresh = false)
  }

  private fun keep(t: Followed) {
    trip = t
    store.edit().putString(KEY, t.save()).apply()
  }

  private fun forgetWarning() {
    warned = null
    notifications.cancel(WARNING)
  }

  /** No new times for a while (no connection, or the app is gone): it may run later than these say */
  private fun old(t: Followed, now: Long) = now - t.knownAt > OLD_MS
  private fun endsAt(t: Followed, now: Long) = t.alightAt + if (old(t, now)) OLD_THERE_MS else THERE_MS

  private fun end() {
    running = null
    main.removeCallbacks(tick)
    store.edit().remove(KEY).apply()
    forgetWarning()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    listener?.invoke("ended")
  }

  /**
   * Draws it, warns if it is time, and comes back at the next change (or in 30 s, for new times). A started journey's minutes
   * are a text: it also comes back as they change, and asks for nothing then.
   */
  private fun step(refresh: Boolean) {
    main.removeCallbacks(tick)
    val minute = refresh && minuteOnly
    val t = trip ?: return
    val now = System.currentTimeMillis()
    if (now >= endsAt(t, now) || now - started > MAX_MS) return end()
    if (t.warnAt > 0 && now >= t.warnAt && now < t.alightAt && warned != t.alightId) {
      warned = t.alightId
      warn(t)
    }
    post(ONGOING, draw(t))
    val next = listOf(t.boardAt, if (warned == t.alightId) 0.0 else t.warnAt, t.alightAt, endsAt(t, now)).filter { it > now }.minOrNull() ?: (now + REFRESH_MS).toDouble()
    if (!minute) dueAt = now + min(REFRESH_MS, (next - now).toLong() + 50)
    val wait = max(0L, dueAt - now)
    val flip = minuteIn(t, now)
    minuteOnly = flip > 0 && flip + 50 < wait
    main.postDelayed(tick, if (minuteOnly) flip + 50 else wait)
    if (refresh && !minute) listener?.invoke("refresh")
  }

  private fun post(id: Int, n: Notification) {
    try {
      notifications.notify(id, n)
    } catch (_: SecurityException) {
      // Notifications were switched off meanwhile
    }
  }

  private fun channels(t: Followed) = notifications.createNotificationChannelsCompat(
    listOf(
      NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW).setName(t.channel).setShowBadge(false).build(),
      NotificationChannelCompat.Builder(WARNINGS, NotificationManagerCompat.IMPORTANCE_HIGH).setName(t.warningChannel).setVibrationEnabled(true).setVibrationPattern(BUZZ).build(),
    ),
  )

  private fun open(t: Followed): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(t.url)).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun base(t: Followed, channel: String) = NotificationCompat.Builder(this, channel)
    .setSmallIcon(R.drawable.trip_follow)
    .setColor(colour(t.lineColor, Color.GRAY))
    .setContentIntent(open(t))
    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

  /** What a started journey counts down to: leaving, then getting off; 0: nothing any more */
  private fun until(t: Followed, now: Long) = if (now < t.boardAt) t.boardAt.toLong() else if (now < t.alightAt) t.alightAt.toLong() else 0L

  /** In how long the minutes shown change; 0: none are shown (the last minute counts its seconds by itself) */
  private fun minuteIn(t: Followed, now: Long): Long {
    val left = until(t, now) - now
    return if (!t.journey || left <= 60_000) 0 else (left % 60_000).let { if (it == 0L) 60_000 else it }
  }

  private fun draw(t: Followed): Notification {
    val now = System.currentTimeMillis()
    val waiting = now < t.boardAt
    val old = old(t, now)
    val there = now >= t.alightAt && !old
    val stop = PendingIntent.getService(this, 0, Intent(this, TripFollowService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    val title = if (there) t.arrived else if (waiting) t.waiting else t.riding
    // A started journey says where to board, then what comes next; what is wrong goes first, while the times are fresh
    val wrong = now < t.alightAt && !old && t.alert.isNotEmpty()
    val own = if (now >= t.alightAt) "" else if (wrong) t.alert else if (waiting) t.waitingText else t.ridingText
    val text = own.ifEmpty { if (old) t.oldDetail else t.detail }
    val b = base(t, CHANNEL)
      .setContentTitle(title)
      .setContentText(text)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setRequestPromotedOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
    if (t.journey) {
      // Drawn by us, closed and opened, with its own countdown: none in Android's header, which stays around it
      val chip = if (wrong) t.alertWord else ""
      // Opened, what is wrong has its own line above; the sentence under it stays whole
      val calm = if (now >= t.alightAt) text else if (waiting) t.waitingText else t.ridingText
      val big = top(R.layout.trip_follow_big, t, title, if (wrong) calm else text, "", now)
      big.setViewVisibility(R.id.trip_follow_alert, if (wrong) View.VISIBLE else View.GONE)
      if (wrong) {
        big.setTextViewText(R.id.trip_follow_alert, t.alert)
        big.setTextColor(R.id.trip_follow_alert, if (t.alertLost) Color.WHITE else Color.BLACK)
        big.setInt(R.id.trip_follow_alert, "setBackgroundResource", if (t.alertLost) R.drawable.trip_follow_chip_lost else R.drawable.trip_follow_chip_risky)
      }
      val rows = t.rows.filter { it.kind == "arrive" || it.endAt > now }
      // (first emptied: the system applies these steps again onto the views it already has when the notification changes)
      big.removeAllViews(R.id.trip_follow_rows)
      rows.forEachIndexed { i, r -> big.addView(R.id.trip_follow_rows, row(r, i == 0, i == rows.lastIndex)) }
      // Its change was called missed, and you may be on it all the same
      if (t.caught.isNotEmpty() && now < t.alightAt)
        b.addAction(0, t.caught, PendingIntent.getService(this, 1, Intent(this, TripFollowService::class.java).setAction(CAUGHT), PendingIntent.FLAG_IMMUTABLE))
      return b.setShowWhen(false)
        .setCustomContentView(top(R.layout.trip_follow_small, t, title, text, chip, now))
        .setCustomBigContentView(big)
        .build()
    }
    // (a followed trip only: a journey is ended on its page, which a touch opens; owner, 2026-12-18)
    b.addAction(0, t.stop, stop)
    b.setLargeIcon(badge(t))
    // The countdown runs by itself
    if (now >= t.alightAt) b.setShowWhen(false)
    else b.setShowWhen(true).setWhen((if (waiting) t.boardAt else t.alightAt).toLong()).setUsesChronometer(true).setChronometerCountDown(true)
    if (!waiting) b.setProgress(1000, (1000 * (now - t.boardAt) / max(1.0, t.alightAt - t.boardAt)).toInt().coerceIn(0, 1000), false)
    return b.build()
  }

  /**
   * A started journey, what to do now (iOS: JourneyActivityWidget.swift): the line's badge, two lines, and how long until it
   * leaves or you get off: minutes, the time on the clock from an hour up, seconds in the last minute.
   */
  private fun top(layout: Int, t: Followed, title: String, text: String, chip: String, now: Long): RemoteViews {
    val v = RemoteViews(packageName, layout)
    v.setImageViewBitmap(R.id.trip_follow_badge, chip(t.line, t.lineColor, t.lineTextColor, 24f, 14f, 48f, 48f))
    // Before boarding the heading leads and the stop follows; else a small line, then the stop
    val heading = now < t.boardAt && chip.isEmpty() && text == t.waitingText && text.isNotEmpty()
    v.setViewVisibility(R.id.trip_follow_head, if (heading) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.trip_follow_from, if (heading) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.trip_follow_title, if (heading) View.GONE else View.VISIBLE)
    v.setViewVisibility(R.id.trip_follow_text, if (heading) View.GONE else View.VISIBLE)
    v.setTextViewText(R.id.trip_follow_head, text)
    v.setTextViewText(R.id.trip_follow_from, title)
    v.setTextViewText(R.id.trip_follow_title, title)
    v.setTextViewText(R.id.trip_follow_text, text)
    v.setViewVisibility(R.id.trip_follow_chip, if (chip.isEmpty()) View.GONE else View.VISIBLE)
    if (chip.isNotEmpty()) {
      v.setTextViewText(R.id.trip_follow_chip, chip)
      v.setTextColor(R.id.trip_follow_chip, if (t.alertLost) Color.WHITE else Color.BLACK)
      v.setInt(R.id.trip_follow_chip, "setBackgroundResource", if (t.alertLost) R.drawable.trip_follow_chip_lost else R.drawable.trip_follow_chip_risky)
    }
    val until = until(t, now)
    val left = until - now
    val seconds = until > 0 && left <= 60_000
    val clock = if (until == t.boardAt.toLong()) t.boardTime else t.alightTime
    val hour = left >= 3_600_000 && clock.isNotEmpty()
    v.setViewVisibility(R.id.trip_follow_count, if (until > 0 && !seconds) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.trip_follow_unit, if (until > 0 && !seconds && !hour) View.VISIBLE else View.GONE)
    v.setViewVisibility(R.id.trip_follow_seconds, if (seconds) View.VISIBLE else View.GONE)
    if (seconds) {
      v.setChronometerCountDown(R.id.trip_follow_seconds, true)
      v.setChronometer(R.id.trip_follow_seconds, SystemClock.elapsedRealtime() + left, null, true)
    } else if (until > 0) {
      v.setTextViewText(R.id.trip_follow_count, if (hour) clock else (left / 60_000).toString())
      v.setTextViewText(R.id.trip_follow_unit, t.minutes)
    }
    return v
  }

  /** One row of the rest of the way; the arrival is bold */
  private fun row(r: Leg, first: Boolean, last: Boolean): RemoteViews {
    val v = RemoteViews(packageName, R.layout.trip_follow_row)
    v.setTextViewText(R.id.trip_follow_time, r.time)
    v.setImageViewBitmap(R.id.trip_follow_mark, mark(r, first, last))
    v.setTextViewText(R.id.trip_follow_leg, if (r.kind == "arrive") SpannableString(r.text).apply { setSpan(StyleSpan(Typeface.BOLD), 0, length, 0) } else r.text)
    return v
  }

  /**
   * A row's piece of the line that joins the legs, as wide and as high as the row's middle column, with the leg's mark on it:
   * the line's badge, a walker between dots, dots only for the legs left out, a ring where you arrive.
   */
  private fun mark(r: Leg, first: Boolean, last: Boolean): Bitmap {
    val d = resources.displayMetrics.density
    val w = (MARK_W * d).toInt()
    val h = (ROW_H * d).toInt()
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val x = w / 2f
    val y = h / 2f
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    // (a grey that shows on a light and on a dark notification)
    paint.color = JOIN
    paint.strokeWidth = 2 * d
    paint.strokeCap = Paint.Cap.ROUND
    val solid = r.kind == "ride" || r.kind == "arrive"
    if (solid) {
      if (!first) canvas.drawLine(x, 0f, x, y, paint)
      if (!last) canvas.drawLine(x, y, x, h.toFloat(), paint)
    }
    when (r.kind) {
      "ride" -> {
        val badge = chip(r.line, r.lineColor, r.lineTextColor, 19f, 11.5f, 38f, 38f)
        canvas.drawBitmap(badge, x - badge.width / 2f, y - badge.height / 2f, null)
      }
      "walk" -> {
        // A dot above and under the walker: on foot, the line is dotted
        if (!first) canvas.drawCircle(x, 1.5f * d, d, paint)
        if (!last) canvas.drawCircle(x, h - 1.5f * d, d, paint)
        val s = (15 * d).toInt()
        ContextCompat.getDrawable(this, R.drawable.trip_follow_walk)?.apply {
          setBounds((x - s / 2f).toInt(), (y - s / 2f).toInt(), (x - s / 2f).toInt() + s, (y - s / 2f).toInt() + s)
          draw(canvas)
        }
      }
      "arrive" -> {
        canvas.drawCircle(x, y, 5 * d, paint)
        paint.xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
        canvas.drawCircle(x, y, 2.5f * d, paint)
      }
      else -> for (i in 0..3) canvas.drawCircle(x, h * (i + 0.5f) / 4, d, paint)
    }
    return bitmap
  }

  /** A line's badge: its number on its colour, as wide as the number needs (dp; `most`: no wider than this, 0: any width) */
  /** A line's badge: the apps' 2:1 shape when `least` and `most` are both twice `high` (a long name's text shrinks) */
  private fun chip(line: String, background: String, foreground: String, high: Float, text: Float, least: Float, most: Float): Bitmap {
    val d = resources.displayMetrics.density
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textAlign = Paint.Align.CENTER
    paint.textSize = text * d
    val pad = high / 2 * d
    if (most > 0) paint.textSize = min(paint.textSize, paint.textSize * (most * d - pad) / max(1f, paint.measureText(line)))
    val height = (high * d).toInt()
    val width = max(least * d, paint.measureText(line) + pad).toInt()
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    paint.color = colour(background, Color.GRAY)
    canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), high / 3.6f * d, high / 3.6f * d, paint)
    paint.color = colour(foreground, Color.WHITE)
    canvas.drawText(line, width / 2f, height / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    return bitmap
  }

  private fun warn(t: Followed) = post(
    WARNING,
    base(t, WARNINGS)
      .setContentTitle(t.warning)
      .setContentText(t.alight)
      .setLargeIcon(badge(t))
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(NotificationCompat.DEFAULT_SOUND)
      .setVibrate(BUZZ)
      .setAutoCancel(true)
      .setTimeoutAfter(10 * 60_000)
      .build(),
  )

  /** The line's number on its colour */
  private fun badge(t: Followed): Bitmap {
    val size = 128
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = colour(t.lineColor, Color.GRAY)
    canvas.drawRoundRect(0f, 20f, size.toFloat(), size - 20f, 22f, 22f, paint)
    paint.color = colour(t.lineTextColor, Color.WHITE)
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textAlign = Paint.Align.CENTER
    paint.textSize = 64f
    paint.textSize = min(64f, 64f * (size - 20) / max(1f, paint.measureText(t.line)))
    canvas.drawText(t.line, size / 2f, size / 2f - (paint.ascent() + paint.descent()) / 2, paint)
    return bitmap
  }

  private fun colour(hex: String, or: Int) = try { Color.parseColor(hex) } catch (_: IllegalArgumentException) { or }

  companion object {
    private const val ONGOING = 7301
    private const val WARNING = 7302
    private const val CHANNEL = "trip"
    private const val WARNINGS = "trip-warning"
    private const val STOP = "com.actegon.tripfollow.STOP"
    private const val CAUGHT = "com.actegon.tripfollow.CAUGHT"
    private const val REFRESH_MS = 30_000L
    /** A row of the opened journey and its middle column, in dp: as res/layout/trip_follow_row.xml */
    private const val ROW_H = 22f
    private const val MARK_W = 46f
    private val JOIN = Color.rgb(0x8a, 0x90, 0x99)
    /** "You're there" stays this long */
    private const val THERE_MS = 60_000.0
    private const val OLD_MS = 3 * 60_000L
    private const val OLD_THERE_MS = 5 * 60_000.0
    private const val KEY = "trip"
    /** No trip is followed longer than this */
    private const val MAX_MS = 6 * 3_600_000L
    private val BUZZ = longArrayOf(0, 300, 150, 300)

    @Volatile var running: TripFollowService? = null
      private set
    @Volatile private var pending: Followed? = null
    /** Tells JavaScript, when it is there */
    @Volatile var listener: ((String) -> Unit)? = null

    fun show(context: Context, trip: Followed) {
      pending = trip
      ContextCompat.startForegroundService(context, Intent(context, TripFollowService::class.java))
    }

    fun update(trip: Followed) {
      running?.let { s -> s.main.post { if (running === s) s.change(trip) } }
    }

    fun stop() {
      running?.let { s -> s.main.post { if (running === s) s.end() } }
    }
  }
}
