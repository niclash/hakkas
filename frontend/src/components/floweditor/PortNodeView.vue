<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- A process port (06 §4.8): its public name, at the process's edge, joined to its block port;
       with the environment channels it is bound to (06 §4.14) and the other processes' ports it is
       linked to (06 §4.18) at its outer end. -->
  <div class="hk-port-node" :class="[data.direction, texts.length > 0 ? 'bound' : '']" data-testid="port-node"
       :data-direction="data.direction" :data-name="data.name" :data-target="target" :data-bound="channels.join(', ')" :data-linked="linked.join(', ')"
       :title="title">
    <span v-if="texts.length > 0 && data.direction === 'in'" class="hk-port-binding" data-testid="port-binding">⇄ {{ shown }}</span>
    <Ref v-if="data.direction === 'out'" class="hk-port-socket" :emit="emit"
         :data="{type: 'socket', side: 'input', key: 'port', nodeId: data.id, payload: data.inputs.port?.socket}"/>
    <span class="hk-port-arrow" aria-hidden="true">{{ data.direction === 'in' ? '→' : '←' }}</span>
    <span class="hk-port-name" data-testid="port-name">{{ data.name }}</span>
    <Ref v-if="data.direction === 'in'" class="hk-port-socket" :emit="emit"
         :data="{type: 'socket', side: 'output', key: 'port', nodeId: data.id, payload: data.outputs.port?.socket}"/>
    <span v-if="texts.length > 0 && data.direction === 'out'" class="hk-port-binding" data-testid="port-binding">⇄ {{ shown }}</span>
  </div>
</template>

<script lang="ts" setup>
import {computed} from "vue";
import {Ref} from "rete-vue-plugin";
import {PortNode, vueModel} from "@/components/model";
import {bindingLabel, bindingsAt, bindingText} from "@/components/environment";
import {endText, linksAt, otherEnd} from "@/components/links";
import {editor} from "./viewmodel/default";

const props = defineProps<{ data: PortNode, emit: (...args: any[]) => void, seed?: number }>();

const target = computed(() => {
  void props.seed;
  return (editor.getNode(props.data.block)?.label ?? "") + "." + props.data.port;
});
// The channels the port is bound to: a sensor feeding an inport, the actuators an outport drives.
const channels = computed(() => {
  void props.seed;
  return bindingsAt(vueModel.currentGraphId.value, props.data.direction, props.data.name).map(bindingLabel);
});
// The other processes' ports it is linked to (06 §4.18).
const linked = computed(() => {
  void props.seed;
  return linksAt(vueModel.currentGraphId.value, props.data.direction, props.data.name)
      .map(l => endText(otherEnd(l, props.data.direction)));
});
// With the user's names for the channels (06 §4.14).
const channelTexts = computed(() => {
  void props.seed;
  return bindingsAt(vueModel.currentGraphId.value, props.data.direction, props.data.name).map(bindingText);
});
const texts = computed(() => [...channelTexts.value, ...linked.value]);
// Several: the first and how many more (all of them in the tooltip).
const shown = computed(() => texts.value.length <= 1 ? texts.value.join("")
    : `${texts.value[0]} +${texts.value.length - 1}`);
const title = computed(() => (props.data.direction === "in" ? "Process input " : "Process output ") + props.data.name
    + ", " + target.value + (channels.value.length === 0 ? ""
        : (props.data.direction === "in" ? "; from the environment: " : "; to the environment: ") + channelTexts.value.join(", "))
    + (linked.value.length === 0 ? ""
        : (props.data.direction === "in" ? "; from another process: " : "; to other processes: ") + linked.value.join(", ")));
</script>
