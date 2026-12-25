package com.actegon.rollingnumber

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RollingNumberModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RollingNumber")
    View(RollingNumberView::class) {
      Prop("value") { v: RollingNumberView, x: String -> v.value = x }
      Prop("initial") { v: RollingNumberView, x: String -> v.initial = x }
      Prop("slots") { v: RollingNumberView, x: Int -> v.slots = x }
      Prop("halfRoom") { v: RollingNumberView, x: Boolean -> v.halfRoom = x }
      Prop("textSize") { v: RollingNumberView, x: Float -> v.textPx = x }
      Prop("weight") { v: RollingNumberView, x: Int -> v.weight = x }
      Prop("textColor") { v: RollingNumberView, x: Int -> v.textColor = x }
      Prop("fromRight") { v: RollingNumberView, x: Boolean -> v.fromRight = x }
      OnViewDidUpdateProps { v: RollingNumberView -> v.update() }
    }
  }
}
