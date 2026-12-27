<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- A connection, or a value node's line (06 §4.3), with its input's live value (06 §4.7); or a
       process port's line, drawn as a binding's when its port is bound (06 §4.14). -->
  <svg :class="kind === 'value' ? 'hk-value-connection' : kind === 'connection' ? 'hk-connection'
           : 'hk-port-connection' + (bound || linked ? ' binding' : '')"
       :data-testid="kind === 'value' ? 'value-connection' : kind === 'port' ? 'port-connection' : 'connection'"
       :data-bound="kind === 'port' ? String(bound) : undefined">
    <path ref="line" :d="path"/>
    <foreignObject v-if="value !== undefined" :x="middle.x - 140" :y="middle.y - 24" width="280" height="48">
      <div class="hk-live" :class="{stale: value.stale}" data-testid="live-value" :data-target="target"
           :title="value.stale ? 'Not current: the connection to the engine was lost' : 'Live value'">
        <span>{{ text }}</span>
      </div>
    </foreignObject>
    <foreignObject v-else-if="channelText !== undefined" :x="middle.x - 140" :y="middle.y - 24" width="280" height="48">
      <div class="hk-live" data-testid="port-live-value" :data-port="portKey"
           :title="'Live value of ' + channelLabel">
        <span>{{ channelText }}</span>
      </div>
    </foreignObject>
  </svg>
</template>

<script lang="ts" setup>
import {computed, nextTick, ref, watch} from "vue";
import {isPortNode, isValueNode, PrimitiveNode, vueModel} from "@/components/model";
import {bindingsAt} from "@/components/environment";
import {device, valueKey} from "@/components/device";
import {editor} from "./viewmodel/default";
import {live, liveValue, outputValue} from "./live";
import {linksAt} from "@/components/links";
import {formatLive, pointKey} from "@/components/watches";

const props = defineProps<{
  data: { source: string, sourceOutput: string, target: string, targetInput: string },
  start?: unknown, end?: unknown, path: string
}>();

// A connection, a value node's line (06 §4.3) or a process port's line (06 §4.8).
const kind = computed(() => {
  const source = editor.getNode(props.data.source), target = editor.getNode(props.data.target);
  if (isValueNode(source))
    return "value";
  return isPortNode(source) || isPortNode(target) ? "port" : "connection";
});
const marker = computed(() => [editor.getNode(props.data.source), editor.getNode(props.data.target)].find(isPortNode));
// The environment bindings of a port's line (06 §4.14).
const bindings = computed(() => {
  const m = marker.value;
  return m !== undefined ? bindingsAt(vueModel.currentGraphId.value, m.direction, m.name) : [];
});
const bound = computed(() => bindings.value.length > 0);
// Linked to another process (06 §4.18): drawn as a binding's.
const linked = computed(() => marker.value !== undefined
    && linksAt(vueModel.currentGraphId.value, marker.value.direction, marker.value.name).length > 0);
const portKey = computed(() => marker.value ? marker.value.direction + ":" + marker.value.name : "");
const channelLabel = computed(() => {
  const b = bindings.value[0];
  return b ? valueKey(b.env, b.index) : "";
});
// With "watch all", a bound port's line shows its channel's value (06 §4.7): the sensor's for an
// inport, the value last written to the actuator for an outport (the first, if it drives several:
// they all get the same value). Nothing until the environment has given one.
const channelText = computed(() => {
  if (kind.value !== "port" || !live.all || !bound.value)
    return undefined;
  const b = bindings.value[0];
  const v = device.values[valueKey(b.env, b.index)];
  if (v === undefined || v === null)
    return undefined;
  return typeof v === "boolean" ? String(v) : formatLive("number", String(v));
});
const block = computed(() => {
  void live.version;
  const node = editor.getNode(props.data.target);
  return node instanceof PrimitiveNode ? node : undefined;
});
// The block of a process outport's line.
const outBlock = computed(() => {
  void live.version;
  const node = editor.getNode(props.data.source);
  return marker.value?.direction === "out" && node instanceof PrimitiveNode ? node : undefined;
});
const target = computed(() => {
  void live.version;
  if (outBlock.value)
    return outBlock.value.label + "." + props.data.sourceOutput;
  return block.value ? block.value.label + "." + props.data.targetInput : "";
});
const value = computed(() => {
  void live.version;
  // A process outport's line shows its block output's value, unless it is bound (its channel's).
  if (outBlock.value !== undefined)
    return bound.value ? undefined : outputValue({node: outBlock.value.label, port: props.data.sourceOutput});
  if (block.value === undefined)
    return undefined;
  const input = {node: block.value.label, port: props.data.targetInput};
  // A process inport's line shows its input's value, unless the input has a line of its own
  // (a connection, a fixed value), or the port is bound: with "watch all" its channel's is shown.
  if (kind.value === "port" && (!live.exposed.has(pointKey(input)) || (bound.value && live.all)))
    return undefined;
  return liveValue(input);
});
const text = computed(() => value.value && outBlock.value
    ? formatLive(outBlock.value.outports.find(p => p.id === props.data.sourceOutput)?.type ?? "", value.value.data)
    : value.value && block.value ? formatLive(block.value.inputType(props.data.targetInput), value.value.data) : "");

// The middle of the drawn line, where the label goes.
const line = ref<SVGPathElement | null>(null);
const middle = ref({x: 0, y: 0});
watch(() => [props.path, value.value !== undefined, channelText.value !== undefined], async () => {
  await nextTick();
  const path = line.value;
  if (path === null || props.path === "")
    return;
  const p = path.getPointAtLength(path.getTotalLength() / 2);
  middle.value = {x: p.x, y: p.y};
}, {immediate: true});
</script>
