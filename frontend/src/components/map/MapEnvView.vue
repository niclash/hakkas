<template>
  <!-- An I/O module on the map (06 §4.17): its sensors, whose values go to the processes, or its
       actuators, each with the user's name for it. -->
  <div class="hk-map-node hk-map-env" data-testid="map-env" :data-key="data.box.key"
       :title="data.box.title + (data.box.sensor ? ', sensors' : ', actuators')">
    <div class="hk-map-title"><span class="hk-map-name" data-testid="map-env-name">{{ data.box.title }}</span></div>
    <div class="hk-map-ports" :class="{out: data.box.sensor}">
      <div class="hk-map-column" :class="{out: data.box.sensor}">
        <div v-for="c in data.box.channels" :key="c.label" class="hk-map-port" :class="data.box.sensor ? 'out' : 'in'"
             data-testid="map-env-channel" :data-channel="c.label">
          <Ref v-if="!data.box.sensor" class="hk-map-socket-ref" :emit="emit"
               :data="{type: 'socket', side: 'input', key: c.label, nodeId: data.id, payload: data.inputs[c.label]?.socket}"/>
          <span class="hk-map-port-name">{{ channelText(c.label, c.name) }}</span>
          <Ref v-if="data.box.sensor" class="hk-map-socket-ref" :emit="emit"
               :data="{type: 'socket', side: 'output', key: c.label, nodeId: data.id, payload: data.outputs[c.label]?.socket}"/>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import {Ref} from "rete-vue-plugin";
import {channelText} from "@/components/bindings";
import type {EnvNode} from "./nodes";

defineProps<{ data: EnvNode, emit: (...args: any[]) => void }>();
</script>
