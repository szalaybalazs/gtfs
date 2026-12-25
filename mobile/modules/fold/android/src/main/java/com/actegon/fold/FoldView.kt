package com.actegon.fold

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.animation.OvershootInterpolator
import android.view.animation.PathInterpolator
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** The times of shared/src/trip.ts: OPENING, fillMs, and of a stop's parts coming in */
private const val PULL = 380f
private const val FILL_AFTER = 240f
private const val DOT_MS = 300f
private const val TEXT_MS = 280f
private val DOT_EASE = OvershootInterpolator(1.7f)
private val TEXT_EASE = PathInterpolator(0.2f, 0.8f, 0.2f, 1f)

/**
 * A trip's earlier stops, folded and opening (EarlierStops.tsx; iOS: EarlierStops in TripView.swift). React lays it out twice: folded, and
 * at its whole height the moment it is tapped. Everything in between is made here by moving and fading what is there already, which the
 * GPU does without anything being drawn or laid out again: the rows are held at the bottom of the height reached so far, what stands
 * below them on the page is moved up by the rest, and the card round them ends sooner. Laid out anew for each step, a weak phone took 60
 * to 90 ms a frame. Its line is drawn here too, until the rows' own take over.
 */
class FoldView(context: Context, appContext: AppContext) : ExpoView(context, appContext), ViewTreeObserver.OnPreDrawListener {
  var opened = false
  /** Reduced motion: open at once */
  var still = false
  var count = 1
  var closed = 44f
  var row = 48f
  var lineLeft = 0f
  var atTop = true
  var lineColor = Color.BLACK

  private class Part(val view: View, val dot: Boolean, val wait: Float)

  private val dp = resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val path = Path()
  private val clip = Rect()
  private var start = 0L
  private var done = false
  private var watching = false
  private var parts = emptyList<Part>()
  private var lines = emptyList<View>()
  private var below = emptyList<View>()
  /** The card's bottom as laid out, and as shortened here */
  private var cardEnd = 0
  private var cardNow = -1

  private val whole get() = count * row
  private val fillMs get() = 350f + min(450f, 30f * count)

  fun update() {
    paint.color = lineColor
    // Passed: as faded as the rows' own line
    paint.alpha = 115
    if (opened && !done && !watching) {
      watching = true
      viewTreeObserver.addOnPreDrawListener(this)
    }
    invalidate()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (watching) viewTreeObserver.addOnPreDrawListener(this)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(this)
    if (watching) finish()
    super.onDetachedFromWindow()
  }

  private fun rows(): ViewGroup? = (0 until childCount).map(::getChildAt).firstOrNull { nameOf(it) == "rows" } as? ViewGroup

  /** Where React Native keeps a view's `nativeID` */
  private val nameTag = resources.getIdentifier("view_tag_native_id", "id", context.packageName)

  private fun nameOf(v: View) = if (nameTag == 0) null else v.getTag(nameTag) as? String

  /** Before each frame is drawn: laid out by then, whatever order React put things in */
  override fun onPreDraw(): Boolean {
    val rows = rows()
    // (not at its whole height yet)
    if (rows == null || height < whole * dp - 2) return true
    if (start == 0L) begin(rows)
    val ms = if (still) 1e6f else (SystemClock.uptimeMillis() - start).toFloat()
    if (ms >= FILL_AFTER + fillMs + DOT_MS) {
      finish()
      return true
    }
    show(rows, ms)
    postInvalidateOnAnimation()
    return true
  }

  private fun begin(rows: ViewGroup) {
    start = SystemClock.uptimeMillis()
    val found = ArrayList<Part>()
    val own = ArrayList<View>()
    fun look(v: View, wait: Float) {
      when (nameOf(v)) {
        "dot" -> found.add(Part(v, true, wait))
        "part" -> found.add(Part(v, false, wait))
        "line" -> own.add(v)
        else -> if (v is ViewGroup) for (i in 0 until v.childCount) look(v.getChildAt(i), wait)
      }
    }
    val n = rows.childCount
    for (i in 0 until n) {
      // The one nearest the vehicle, the last, comes first: once the line's full width is at its middle
      val order = n - 1 - i
      look(rows.getChildAt(i), FILL_AFTER + fillMs * (1 - sqrt(1 - min(1f, (order + 0.5f) / n))))
    }
    parts = found
    lines = own
    lines.forEach { it.visibility = View.INVISIBLE }
    // What follows on the page, up to what scrolls
    val after = ArrayList<View>()
    var v: View = this
    while (true) {
      val p = v.parent as? ViewGroup ?: break
      if (v !== this && p is ScrollView) break
      for (i in p.indexOfChild(v) + 1 until p.childCount) after.add(p.getChildAt(i))
      v = p
      if (p.parent is ScrollView) break
    }
    below = after
  }

  private fun show(rows: ViewGroup, ms: Float) {
    val a = min(1f, ms / PULL)
    val reached = (closed + (whole - closed) * a * a * (3 - 2 * a)) * dp
    val short = height - reached
    rows.translationY = -short
    for (v in below) v.translationY = -short
    (parent as? View)?.let { card ->
      // (laid out again meanwhile: that is its bottom now)
      if (card.bottom != cardNow) cardEnd = card.bottom
      cardNow = (cardEnd - short).toInt()
      card.bottom = cardNow
    }
    clip.set(0, 0, width, reached.toInt())
    clipBounds = clip
    for (p in parts) {
      val k = min(1f, max(0f, (ms - p.wait) / (if (p.dot) DOT_MS else TEXT_MS)))
      if (p.dot) {
        val s = if (k == 0f) 0f else 0.2f + 0.8f * DOT_EASE.getInterpolation(k)
        p.view.scaleX = s
        p.view.scaleY = s
      } else {
        val e = TEXT_EASE.getInterpolation(k)
        p.view.alpha = e
        p.view.translationX = -8 * dp * (1 - e)
      }
    }
    val b = min(1f, max(0f, (ms - FILL_AFTER) / fillMs))
    trace(reached / dp, min(reached / dp, whole * (1 - (1 - b) * (1 - b))))
  }

  private fun finish() {
    watching = false
    done = true
    viewTreeObserver.removeOnPreDrawListener(this)
    rows()?.translationY = 0f
    for (v in below) v.translationY = 0f
    (parent as? View)?.let { if (cardNow >= 0 && it.bottom == cardNow) it.bottom = cardEnd }
    clipBounds = null
    for (p in parts) {
      p.view.scaleX = 1f
      p.view.scaleY = 1f
      p.view.alpha = 1f
      p.view.translationX = 0f
    }
    lines.forEach { it.visibility = View.VISIBLE }
    parts = emptyList()
    lines = emptyList()
    below = emptyList()
    invalidate()
  }

  /** `pulledLine` of shared/src/trip.ts, 8 wide: `solid` of its `height` is full from below, above that a drip, and a string up to the top */
  private fun trace(height: Float, solid: Float) {
    val drip = if (atTop) closed else closed * 0.47f
    val end = if (atTop) max(0f, height - whole + row / 2) else 0f
    val bottom = max(end, height - solid)
    val top = max(end, bottom - drip)
    path.rewind()
    fun taper(y0: Float, y1: Float) {
      val h = y1 - y0
      path.moveTo(2.8f, y0)
      path.cubicTo(2.8f, y0 + h * 0.55f, 0f, y0 + h * 0.6f, 0f, y1)
      path.lineTo(8f, y1)
      path.cubicTo(8f, y0 + h * 0.6f, 5.2f, y0 + h * 0.55f, 5.2f, y0)
      path.close()
    }
    if (height > bottom) path.addRect(0f, bottom, 8f, height, Path.Direction.CW)
    taper(top, bottom)
    if (!atTop) taper(drip, 0f)
    val from = if (atTop) end else drip
    if (top > from) path.addRect(2.8f, from, 5.2f, top, Path.Direction.CW)
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (!done) {
      if (start == 0L) trace(closed, 0f)
      canvas.save()
      canvas.translate(lineLeft * dp, 0f)
      canvas.scale(dp, dp)
      canvas.drawPath(path, paint)
      canvas.restore()
    }
    super.dispatchDraw(canvas)
  }
}
