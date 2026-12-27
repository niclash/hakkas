<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- A link between processes, or a process port's binding to a channel (06 §4.17), with its
       live value in the middle of its line. -->
  <svg class="hk-map-link" :class="{binding: channel}" data-testid="map-link" :data-kind="channel ? 'binding' : 'link'" :data-link="name">
    <!-- For the pointer: a dashed line takes no click in its gaps. -->
    <path class="hk-map-hit" :d="drawn.path"/>
    <path :d="drawn.path"/>
    <path ref="line" class="hk-map-measure" :d="drawn.last"/>
    <foreignObject v-if="live" :x="middle.x - 140" :y="middle.y - 24" width="280" height="48">
      <div class="hk-live" :class="{stale: live.stale}" data-testid="map-link-value" :data-link="name">
        <span>{{ linkValueText(live.value) }}</span>
      </div>
    </foreignObject>
  </svg>
</template>

<script lang="ts" setup>
import {computed, nextTick, ref, watch} from "vue";
import {linkValueText} from "@/components/watches";
import {parseChannel} from "@/components/bindings";
import {device, valueKey} from "@/components/device";
import {endKey, linkValues, lineRoutes, mapOffline} from "./map";
import {routedPath} from "./state";

const props = defineProps<{
  data: { id: string, source: string, target: string, sourceOutput: string, targetInput: string },
  start?: unknown, end?: unknown, path: string
}>();

// "<process>.<outport>><process>.<inport>", for the tests, or the channel for an end in the
// environment; a node's id is "process:<id>" or "environment:<box>" (nodes.ts).
const graph = (id: string) => id.replace(/^process:/, "");
const isEnv = (id: string) => id.startsWith("environment:");
const end = (id: string, port: string) => isEnv(id) ? port : graph(id) + "." + port;
const name = computed(() => end(props.data.source, props.data.sourceOutput) + ">" + end(props.data.target, props.data.targetInput));

// The bound channel, if it is a binding.
const channel = computed(() => isEnv(props.data.source) ? props.data.sourceOutput
    : isEnv(props.data.target) ? props.data.targetInput : undefined);

// A link's value is its outport's; a binding's the channel's: the sensor's, or the last written to
// the actuator (none before the first).
const live = computed(() => {
  if (channel.value === undefined)
    return linkValues.get(endKey({graph: graph(props.data.source), port: props.data.sourceOutput}));
  const {env, index} = parseChannel(channel.value);
  const value = device.values[valueKey(env, index)];
  return value === undefined ? undefined : {value, stale: mapOffline.value};
});

// The line past the boxes between its ends (state.ts routeLines); `path` runs straight there.
const drawn = computed(() => {
  const passes = lineRoutes.value.get(props.data.id), n = (props.path ?? "").match(/-?\d+(\.\d+)?(e-?\d+)?/g)?.map(Number);
  return passes === undefined || n === undefined || n.length < 4 ? {path: props.path, last: props.path}
      : routedPath({x: n[0], y: n[1]}, {x: n[n.length - 2], y: n[n.length - 1]}, passes);
});

// The middle of the drawn line, or of its last curve, where the value goes.
const line = ref<SVGPathElement | null>(null);
const middle = ref({x: 0, y: 0});
watch(() => [drawn.value.last, live.value !== undefined], async () => {
  await nextTick();
  if (line.value === null || !props.path)
    return;
  const p = line.value.getPointAtLength(line.value.getTotalLength() / 2);
  middle.value = {x: p.x, y: p.y};
}, {immediate: true});
</script>
