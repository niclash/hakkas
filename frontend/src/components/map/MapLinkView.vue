<template>
  <!-- A link between processes (06 §4.17), with its live value in the middle of its line. -->
  <svg class="hk-map-link" data-testid="map-link" :data-link="name">
    <path ref="line" :d="path"/>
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
import {endKey, linkValues} from "./map";

const props = defineProps<{
  data: { source: string, target: string, sourceOutput: string, targetInput: string },
  start?: unknown, end?: unknown, path: string
}>();

// "<process>.<outport> > <process>.<inport>", for the tests; a node's id is "process:<id>".
const graph = (id: string) => id.replace(/^process:/, "");
const name = computed(() => `${graph(props.data.source)}.${props.data.sourceOutput}>${graph(props.data.target)}.${props.data.targetInput}`);

const live = computed(() => linkValues.get(endKey({graph: graph(props.data.source), port: props.data.sourceOutput})));

// The middle of the drawn line, where the value goes.
const line = ref<SVGPathElement | null>(null);
const middle = ref({x: 0, y: 0});
watch(() => [props.path, live.value !== undefined], async () => {
  await nextTick();
  if (line.value === null || !props.path)
    return;
  const p = line.value.getPointAtLength(line.value.getTotalLength() / 2);
  middle.value = {x: p.x, y: p.y};
}, {immediate: true});
</script>
