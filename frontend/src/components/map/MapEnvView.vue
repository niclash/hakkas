<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- A channel of the environment on the map (06 §4.17), as a process port in the process editor
       (PortNodeView.vue): the user's name for it, with the channel at its outer end. -->
  <div class="hk-port-node" :class="c.sensor ? 'in' : 'out'" data-testid="map-env-channel" :data-channel="c.label"
       :title="title">
    <span v-if="c.sensor && c.name" class="hk-port-binding">{{ c.label }}</span>
    <Ref v-if="!c.sensor" class="hk-port-socket" :emit="emit"
         :data="{type: 'socket', side: 'input', key: c.label, nodeId: data.id, payload: data.inputs[c.label]?.socket}"/>
    <span class="hk-port-arrow" aria-hidden="true">{{ c.sensor ? "→" : "←" }}</span>
    <span class="hk-port-name" data-testid="map-env-name">{{ c.name || c.label }}</span>
    <Ref v-if="c.sensor" class="hk-port-socket" :emit="emit"
         :data="{type: 'socket', side: 'output', key: c.label, nodeId: data.id, payload: data.outputs[c.label]?.socket}"/>
    <span v-if="!c.sensor && c.name" class="hk-port-binding">{{ c.label }}</span>
  </div>
</template>

<script lang="ts" setup>
import {computed} from "vue";
import {Ref} from "rete-vue-plugin";
import {channelText} from "@/components/bindings";
import type {EnvNode} from "./nodes";

const props = defineProps<{ data: EnvNode, emit: (...args: any[]) => void }>();
const c = computed(() => props.data.tag.channel);
const title = computed(() => `${channelText(c.value.label, c.value.name)}, ${c.value.sensor ? "a sensor" : "an actuator"} of ${props.data.tag.module}`);
</script>
