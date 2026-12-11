package com.actegon.tripfollow

import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import org.json.JSONObject

/** What the notification shows. All its words come from JavaScript, in the app's language; times are epoch milliseconds. */
class Followed : Record {
  @Field var line: String = ""
  @Field var lineColor: String = "#6b7280"
  @Field var lineTextColor: String = "#ffffff"
  /** Where the trip goes, how late it runs and when you arrive */
  @Field var detail: String = ""
  /** The same without how late it runs, for when these times have become old */
  @Field var oldDetail: String = ""
  /** When these times were fetched */
  @Field var knownAt: Double = 0.0
  @Field var boardAt: Double = 0.0
  @Field var alightAt: Double = 0.0
  /** When to warn "get off at the next stop"; 0: never */
  @Field var warnAt: Double = 0.0
  /** The stop to get off at: a new one is warned about again */
  @Field var alightId: String = ""
  @Field var alight: String = ""
  /** The title before it leaves your stop, on the way, and once there */
  @Field var waiting: String = ""
  @Field var riding: String = ""
  @Field var arrived: String = ""
  @Field var warning: String = ""
  @Field var stop: String = ""
  /** The channels' names in Android's settings */
  @Field var channel: String = ""
  @Field var warningChannel: String = ""
  /** What a tap opens */
  @Field var url: String = ""

  /** Kept on the phone, so the service can go on if Android restarts it without the app */
  fun save(): String = JSONObject().apply {
    put("line", line)
    put("lineColor", lineColor)
    put("lineTextColor", lineTextColor)
    put("detail", detail)
    put("oldDetail", oldDetail)
    put("alightId", alightId)
    put("alight", alight)
    put("waiting", waiting)
    put("riding", riding)
    put("arrived", arrived)
    put("warning", warning)
    put("stop", stop)
    put("channel", channel)
    put("warningChannel", warningChannel)
    put("url", url)
    put("knownAt", knownAt)
    put("boardAt", boardAt)
    put("alightAt", alightAt)
    put("warnAt", warnAt)
  }.toString()

  companion object {
    fun saved(json: String) = JSONObject(json).let { o ->
      Followed().apply {
        line = o.getString("line")
        lineColor = o.getString("lineColor")
        lineTextColor = o.getString("lineTextColor")
        detail = o.getString("detail")
        oldDetail = o.getString("oldDetail")
        alightId = o.getString("alightId")
        alight = o.getString("alight")
        waiting = o.getString("waiting")
        riding = o.getString("riding")
        arrived = o.getString("arrived")
        warning = o.getString("warning")
        stop = o.getString("stop")
        channel = o.getString("channel")
        warningChannel = o.getString("warningChannel")
        url = o.getString("url")
        knownAt = o.getDouble("knownAt")
        boardAt = o.getDouble("boardAt")
        alightAt = o.getDouble("alightAt")
        warnAt = o.getDouble("warnAt")
      }
    }
  }
}

class TripFollowModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("TripFollow")

    // refresh: time to fetch the trip's newest times (JavaScript's own timers stop while the app is in the background).
    // ended: stopped from the notification, or you are there.
    Events("refresh", "ended")

    OnCreate { TripFollowService.listener = { sendEvent(it) } }
    OnDestroy { TripFollowService.listener = null }

    Function("allowed") { NotificationManagerCompat.from(context).areNotificationsEnabled() }
    Function("running") { TripFollowService.running != null }
    // Start it with the app open only: Android doesn't let a service start in the background
    Function("show") { trip: Followed -> TripFollowService.show(context, trip) }
    // Only changes what is shown: nothing if it was stopped meanwhile
    Function("update") { trip: Followed -> TripFollowService.update(trip) }
    Function("stop") { TripFollowService.stop() }
  }
}
