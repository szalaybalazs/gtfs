package com.actegon.rollingnumber

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.view.Choreographer
import android.view.animation.PathInterpolator
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.ceil
import kotlin.math.roundToInt

private const val ROLL_MS = 300f
private const val STAGGER_MS = 60L
/** How small a glyph is as it comes and as it goes */
private const val SMALL = 0.5f
private val EASE = PathInterpolator(0.22f, 1f, 0.36f, 1f)

/**
 * A number whose changed digits roll, drawn whole in one view: a new digit comes in from above, growing and appearing, the old one leaves
 * downwards; several go one after another from the left (the iPhone's `numericText`). In React each digit was two animated views, and
 * every second of every countdown went through all of them. Here a second is one text handed over; the frames are drawn by one clock for
 * all numbers, the rolling glyphs from one set of pictures per size, so the GPU gets them as so many copies of one texture.
 *
 * Its size is an invisible text's under it (RollingNumber.tsx). `slots`: how many digits there is room for: more than the number has
 * while one that goes is still rolling out, so nothing moves sideways until it has.
 */
class RollingNumberView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var value = ""
  var initial = ""
  var slots = 1
  var halfRoom = false
  var textPx = 14f
  var weight = 400
  var textColor = Color.BLACK
  /** It stands at a right edge: places are counted from there, so the digits stay put as the view grows to the left */
  var fromRight = false

  /** One place in the number: what stands there, what is leaving it, and where it is */
  private class Place(var text: String) {
    var old = ""
    var start = 0L
    var x = 0f
    var fromX = 0f
    var glide = 0L
  }

  private val places = LinkedHashMap<String, Place>()
  private var glyphs = Glyphs.of(textPx, weight)
  private val target = RectF()

  init {
    setWillNotDraw(false)
  }

  fun update() {
    val was = glyphs
    glyphs = Glyphs.of(textPx, weight)
    if (places.isEmpty() || was !== glyphs) {
      places.clear()
      put(initial.ifEmpty { value }, false)
    }
    put(value, true)
    invalidate()
  }

  private fun put(number: String, animated: Boolean) {
    val m = PARTS.matchEntire(number)
    val prefix = m?.groupValues?.get(1) ?: ""
    val digits = m?.groupValues?.get(2) ?: ""
    val half = m?.groupValues?.get(3) ?: ""
    val suffix = m?.groupValues?.get(4) ?: number
    val room = maxOf(slots, digits.length)
    val now = System.nanoTime() / 1_000_000
    val next = ArrayList<Triple<String, String, Float>>()
    var x = 0f
    if (prefix.isNotEmpty() || places.containsKey("prefix")) next.add(Triple("prefix", prefix, x))
    x += glyphs.width(prefix)
    for (pos in room - 1 downTo 0) {
      next.add(Triple("d$pos", if (pos < digits.length) digits[digits.length - 1 - pos].toString() else "", x))
      x += glyphs.digit
    }
    if (half.isNotEmpty() || halfRoom || places.containsKey("half")) next.add(Triple("half", half, x))
    if (half.isNotEmpty() || halfRoom) x += glyphs.width("½")
    if (suffix.isNotEmpty() || places.containsKey("suffix")) next.add(Triple("suffix", suffix, x))
    x += glyphs.width(suffix)
    val anchor = if (fromRight) x else 0f
    var turn = 0
    for ((key, text, left) in next) {
      val at = left - anchor
      var p = places[key]
      if (p == null) {
        p = Place(if (animated) "" else text)
        p.x = at
        p.fromX = at
        places[key] = p
      } else if (p.x != at) {
        p.fromX = if (animated) p.now(now) else at
        p.x = at
        p.glide = now
      }
      if (p.text != text) {
        if (key == "suffix") p.text = text
        else {
          p.old = p.text
          p.text = text
          p.start = now + STAGGER_MS * turn++
        }
      }
    }
    // A digit there is no more room for has rolled out already
    places.keys.removeAll { key -> next.none { it.first == key } }
    if (animated) Clock.add(this)
  }

  private fun Place.now(at: Long): Float {
    val t = ((at - glide) / ROLL_MS).coerceIn(0f, 1f)
    return fromX + (x - fromX) * EASE.getInterpolation(t)
  }

  /** Whether anything still moves */
  fun moves(at: Long) = isAttachedToWindow && places.values.any { at - it.start < ROLL_MS || at - it.glide < ROLL_MS }

  override fun onDraw(canvas: Canvas) {
    val now = System.nanoTime() / 1_000_000
    val left = if (fromRight) width.toFloat() else 0f
    val base = glyphs.baseline(height)
    val paint = glyphs.paint
    for (p in places.values) {
      val x = left + p.now(now)
      val t = (now - p.start) / ROLL_MS
      if (t >= 1f) {
        p.old = ""
        if (p.text.isNotEmpty()) {
          paint.color = textColor
          canvas.drawText(p.text, x, base, paint)
        }
        continue
      }
      val e = EASE.getInterpolation(t.coerceIn(0f, 1f))
      if (p.old.isNotEmpty()) glyph(canvas, p.old, x, base + glyphs.roll * e, 1f - (1f - SMALL) * e, 1f - EASE.getInterpolation((t / 0.8f).coerceIn(0f, 1f)))
      if (p.text.isNotEmpty() && t > 0f) glyph(canvas, p.text, x, base - glyphs.roll * (1f - e), SMALL + (1f - SMALL) * e, e)
    }
  }

  private fun glyph(canvas: Canvas, text: String, x: Float, base: Float, scale: Float, alpha: Float) {
    val g = glyphs.picture(text)
    val cx = x + g.advance / 2
    val cy = base - glyphs.middle
    target.set(cx + (g.left - g.advance / 2) * scale, cy + (g.top + glyphs.middle) * scale, 0f, 0f)
    target.right = target.left + g.bitmap.width * scale
    target.bottom = target.top + g.bitmap.height * scale
    val paint = glyphs.tint
    paint.color = textColor
    paint.alpha = (Color.alpha(textColor) * alpha).roundToInt()
    canvas.drawBitmap(g.bitmap, null, target, paint)
  }

  private companion object {
    val PARTS = Regex("^([^\\d½]*)(\\d*)(½?)(.*)$")
  }
}

/** One frame callback for every number that is rolling */
private object Clock : Choreographer.FrameCallback {
  private val rolling = LinkedHashSet<RollingNumberView>()
  private var on = false

  fun add(view: RollingNumberView) {
    rolling.add(view)
    if (on) return
    on = true
    Choreographer.getInstance().postFrameCallback(this)
  }

  override fun doFrame(frame: Long) {
    val now = System.nanoTime() / 1_000_000
    val all = rolling.iterator()
    while (all.hasNext()) {
      val view = all.next()
      view.invalidate()
      // (once more after the last frame, to stand still)
      if (!view.moves(now)) all.remove()
    }
    on = rolling.isNotEmpty()
    if (on) Choreographer.getInstance().postFrameCallback(this)
  }
}

/** A size and weight's measures, and the pictures its rolling glyphs are drawn from */
private class Glyphs(px: Float, weight: Int) {
  class Picture(val bitmap: Bitmap, val left: Float, val top: Float, val advance: Float)

  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textSize = px
    typeface = if (Build.VERSION.SDK_INT >= 28) Typeface.create(Typeface.DEFAULT, weight, false) else if (weight >= 600) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
    fontFeatureSettings = "'tnum'"
  }
  val tint = Paint(Paint.FILTER_BITMAP_FLAG)
  val digit = paint.measureText("0")
  val roll = px * 0.6f
  /** Half of a digit's height: what it grows from */
  val middle = px * 0.36f
  private val metrics = paint.fontMetricsInt
  private val widths = HashMap<String, Float>()
  private val pictures = HashMap<String, Picture>()

  fun width(text: String) = if (text.isEmpty()) 0f else widths.getOrPut(text) { paint.measureText(text) }

  /** Where React Native puts the line in a box of this height */
  fun baseline(height: Int): Float = -metrics.ascent + ceil((height - (metrics.descent - metrics.ascent)) / 2f)

  fun picture(text: String) = pictures.getOrPut(text) {
    val pad = 2
    val w = ceil(width(text)).toInt() + 2 * pad
    val h = metrics.descent - metrics.ascent + 2 * pad
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ALPHA_8)
    paint.color = Color.BLACK
    Canvas(bitmap).drawText(text, pad.toFloat(), (pad - metrics.ascent).toFloat(), paint)
    Picture(bitmap, -pad.toFloat(), (metrics.ascent - pad).toFloat(), width(text))
  }

  companion object {
    private val all = HashMap<Pair<Float, Int>, Glyphs>()
    fun of(px: Float, weight: Int) = all.getOrPut(px to weight) { Glyphs(px, weight) }
  }
}
