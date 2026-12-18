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
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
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
  private val store by lazy { getSharedPreferences("trip-follow", MODE_PRIVATE) }
  private val notifications by lazy { NotificationManagerCompat.from(this) }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == STOP) {
      end()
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

  /** Draws it, warns if it is time, and comes back at the next change (or in 30 s, for new times) */
  private fun step(refresh: Boolean) {
    main.removeCallbacks(tick)
    val t = trip ?: return
    val now = System.currentTimeMillis()
    if (now >= endsAt(t, now) || now - started > MAX_MS) return end()
    if (t.warnAt > 0 && now >= t.warnAt && now < t.alightAt && warned != t.alightId) {
      warned = t.alightId
      warn(t)
    }
    post(ONGOING, draw(t))
    val next = listOf(t.boardAt, if (warned == t.alightId) 0.0 else t.warnAt, t.alightAt, endsAt(t, now)).filter { it > now }.minOrNull() ?: (now + REFRESH_MS).toDouble()
    main.postDelayed(tick, min(REFRESH_MS, (next - now).toLong() + 50))
    if (refresh) listener?.invoke("refresh")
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

  private fun draw(t: Followed): Notification {
    val now = System.currentTimeMillis()
    val waiting = now < t.boardAt
    val old = old(t, now)
    val there = now >= t.alightAt && !old
    val stop = PendingIntent.getService(this, 0, Intent(this, TripFollowService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
    val title = if (there) t.arrived else if (waiting) t.waiting else t.riding
    // A started journey says where to board, then where to get off; what is wrong goes first, while the times are fresh
    val own = if (now >= t.alightAt) "" else if (!old && t.alert.isNotEmpty()) t.alert else if (waiting) t.waitingText else t.ridingText
    val text = own.ifEmpty { if (old) t.oldDetail else t.detail }
    val progress = if (waiting) -1 else (1000 * (now - t.boardAt) / max(1.0, t.alightAt - t.boardAt)).toInt().coerceIn(0, 1000)
    val b = base(t, CHANNEL)
      .setContentTitle(title)
      .setContentText(text)
      .setLargeIcon(badge(t))
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setRequestPromotedOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .addAction(0, t.stop, stop)
    // The countdown runs by itself
    if (now >= t.alightAt) b.setShowWhen(false)
    else b.setShowWhen(true).setWhen((if (waiting) t.boardAt else t.alightAt).toLong()).setUsesChronometer(true).setChronometerCountDown(true)
    if (!waiting) b.setProgress(1000, progress, false)
    // Opened: the rest of the way. Android's own header (the countdown) and the Stop button stay around it.
    val rows = t.rows.filter { it.endAt > now }
    if (rows.isNotEmpty()) b.setStyle(NotificationCompat.DecoratedCustomViewStyle()).setCustomBigContentView(route(title, text, progress, rows))
    return b.build()
  }

  /** The opened notification of a started journey: a row per leg, the line's badge in its colours */
  private fun route(title: String, text: String, progress: Int, rows: List<Leg>): RemoteViews {
    val big = RemoteViews(packageName, R.layout.trip_follow_big)
    big.setTextViewText(R.id.trip_follow_title, title)
    big.setTextViewText(R.id.trip_follow_text, text)
    big.setViewVisibility(R.id.trip_follow_progress, if (progress < 0) View.GONE else View.VISIBLE)
    if (progress >= 0) big.setProgressBar(R.id.trip_follow_progress, 1000, progress, false)
    // (what fits under the two lines in the height Android gives an opened notification)
    val shown = if (rows.size > MAX_ROWS) rows.take(MAX_ROWS - 1) else rows
    for (r in shown) {
      val row = RemoteViews(packageName, R.layout.trip_follow_row)
      if (r.line.isEmpty()) row.setViewVisibility(R.id.trip_follow_badge, View.GONE)
      else row.setImageViewBitmap(R.id.trip_follow_badge, chip(r))
      row.setTextViewText(R.id.trip_follow_leg, r.text)
      row.setTextViewText(R.id.trip_follow_time, r.time)
      big.addView(R.id.trip_follow_rows, row)
    }
    if (shown.size < rows.size) {
      val more = RemoteViews(packageName, R.layout.trip_follow_row)
      more.setViewVisibility(R.id.trip_follow_badge, View.GONE)
      more.setTextViewText(R.id.trip_follow_leg, "+${rows.size - shown.size}")
      more.setTextViewText(R.id.trip_follow_time, rows.last().time)
      big.addView(R.id.trip_follow_rows, more)
    }
    return big
  }

  /** A line's badge for a row: its number on its colour, as wide as the number needs */
  private fun chip(r: Leg): Bitmap {
    val d = resources.displayMetrics.density
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.typeface = Typeface.DEFAULT_BOLD
    paint.textAlign = Paint.Align.CENTER
    paint.textSize = 12f * d
    val height = (18 * d).toInt()
    val width = max(24 * d, paint.measureText(r.line) + 10 * d).toInt()
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    paint.color = colour(r.lineColor, Color.GRAY)
    canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), 5 * d, 5 * d, paint)
    paint.color = colour(r.lineTextColor, Color.WHITE)
    canvas.drawText(r.line, width / 2f, height / 2f - (paint.ascent() + paint.descent()) / 2, paint)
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
    private const val REFRESH_MS = 30_000L
    private const val MAX_ROWS = 6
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
