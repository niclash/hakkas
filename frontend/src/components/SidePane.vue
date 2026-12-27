<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- A pane beside the canvas with its edge at the page's side (06 §4.19). Hidden, its contents
       stay, so that a dialog or the device window opened from it does too. -->
  <div ref="root" class="hk-side" :class="[side, {away: !shown, over: mode === 'auto'}]" :data-testid="'pane-' + side" :data-mode="mode"
       :data-shown="shown">
    <div class="hk-edge" :data-testid="'pane-edge-' + side" @mouseenter="atEdge" @click.self="edgeClicked">
      <button type="button" class="hk-edge-button" :data-testid="'pane-toggle-' + side" :aria-expanded="mode === 'open'"
              :title="toggleTitle" :aria-label="toggleTitle" @click="setMode(mode === 'open' ? 'collapsed' : 'open')">
        {{ (mode === "open") === (side === "left") ? "‹" : "›" }}</button>
      <button type="button" class="hk-edge-button" :data-testid="'pane-auto-' + side" :aria-pressed="mode === 'auto'"
              :title="autoTitle" :aria-label="autoTitle" @click="toggleAuto">↔</button>
    </div>
    <aside class="hk-sidebar" :class="{'hk-sidebar-right': side === 'right'}">
      <slot/>
    </aside>
  </div>
</template>

<script lang="ts" setup>
import {computed, onMounted, onUnmounted, ref} from "vue";
import {HIDE_MS, type PaneMode, REVEAL_MS, usePaneMode} from "@/components/side-pane";

const props = defineProps<{ side: "left" | "right" }>();

const {mode, setMode: keepMode} = usePaneMode(props.side);
const root = ref<HTMLElement | null>(null);
// Automatic: whether it is out now, over the canvas (which keeps its size).
const revealed = ref(false);
const shown = computed(() => mode.value === "open" || (mode.value === "auto" && revealed.value));

const toggleTitle = computed(() => `${mode.value === "open" ? "Collapse" : "Open"} the ${props.side} pane`);
const autoTitle = computed(() => mode.value === "auto"
    ? `Keep the ${props.side} pane open` : `Open the ${props.side} pane only while the mouse is at the edge`);

let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;   // what the timer will set
const later = (to: boolean) => {
  if (timer !== undefined && pending === to)
    return;
  clearTimeout(timer);
  timer = undefined;
  if (revealed.value === to)
    return;
  pending = to;
  timer = setTimeout(() => {
    timer = undefined;
    if (to || !typing())
      revealed.value = to;
  }, to ? REVEAL_MS : HIDE_MS);
};
const now = (to: boolean) => {
  clearTimeout(timer);
  timer = undefined;
  revealed.value = to;
};

const setMode = (m: PaneMode) => {
  now(false);
  keepMode(m);
};
const toggleAuto = () => {
  const auto = mode.value !== "auto";
  setMode(auto ? "auto" : "open");
  revealed.value = auto;   // the pointer is at the edge
};

// Not while something is dragged on the canvas.
const atEdge = (e: MouseEvent) => {
  if (mode.value === "auto" && e.buttons === 0)
    later(true);
};
// Without a mouse: a tap on the edge.
const edgeClicked = () => {
  if (mode.value === "auto")
    now(!revealed.value);
  else if (mode.value === "collapsed")
    setMode("open");
};

// In the pane: not in the device window, which is its child but floats on its own.
const inside = (target: EventTarget | null) => target instanceof Element && root.value !== null
    && root.value.contains(target) && target.closest(".hk-device") === null;
// A field being filled in keeps the pane until something else is clicked.
const typing = () => inside(document.activeElement)
    && document.activeElement!.matches("input:not([type=checkbox]):not([type=file]), textarea, select");

const moved = (e: Event) => {
  if (mode.value !== "auto")
    return;
  if (!inside(e.target))
    later(false);
  else if (revealed.value)
    later(true);   // back in time
};
const left = () => mode.value === "auto" && later(false);
const pressed = (e: Event) => {
  if (mode.value === "auto" && !inside(e.target))
    now(false);
};
// A block type dragged out of the palette: out of the way at once, so it can be dropped anywhere.
const draggedOver = (e: Event) => pressed(e);

onMounted(() => {
  document.addEventListener("pointermove", moved);
  document.addEventListener("pointerdown", pressed, true);
  document.addEventListener("dragover", draggedOver, true);
  document.documentElement.addEventListener("mouseleave", left);
});
onUnmounted(() => {
  clearTimeout(timer);
  document.removeEventListener("pointermove", moved);
  document.removeEventListener("pointerdown", pressed, true);
  document.removeEventListener("dragover", draggedOver, true);
  document.documentElement.removeEventListener("mouseleave", left);
});
</script>
