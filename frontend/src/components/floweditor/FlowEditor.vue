<!-- SPDX-License-Identifier: GPL-2.0-only -->
<script lang="ts" setup>
import SidePane from "@/components/SidePane.vue";
import Processes from "@/components/Processes.vue";
import Components from "@/components/floweditor/Components.vue";
import {Connection as WsConnection, Connection, Packet} from "@/components/protocols/websocket";
import {onMounted, ref, watch} from "vue";
import ReteEditor from "@/components/floweditor/ReteController.vue";
import Inspector from "@/components/Inspector.vue";
import EnvironmentPanel from "@/components/EnvironmentPanel.vue";
import MapView from "@/components/map/MapView.vue";
import {mapOpen} from "@/components/map/map";
import {environment} from "@/components/environment";
import {can, openGraph, vueModel} from "@/components/model";
import {editor as reteEditor} from "@/components/floweditor/viewmodel/default";
import {RuntimeEvent} from "@/components/protocols/runtime";

const name = "FlowEditor";
const components = {Components, Processes};
const callbackMethods: Record<string, Function[]> = {};

const props = defineProps({
  secret: {
    type: String,
    required: true
  }
});

const openProcess = (processId: string) => {
  console.log("openProcess(" + processId + ");");
  mapOpen.value = false;
  openGraph(vueModel.connection.value, processId);
}

// A block picked in the palette goes in the middle of the view (06 §4.5).
const addComponent = (componentType: string) => {
  const newNodeName = vueModel.nextName(componentType, (name) => reteEditor.getNodes().some(n => n.label === name));
  const at = reteEditor.viewCenter();
  vueModel.connection.value?.proto.graph.request_addnode(newNodeName, componentType, Math.round(at.x - 90), Math.round(at.y - 60));
}

const comps = ref(null);
const procs = ref(null);
const editor = ref(null);

defineExpose({
  callbacks: []
});

onMounted(() => {
  console.log("FlowEditor.mounted()");
});


</script>


<template>
  <div class="hk-workspace">
    <SidePane side="left">
      <Processes ref="procs" :current="mapOpen ? '' : vueModel.currentGraphId.value" @onSelection="(processName:string) => {openProcess(processName)}"/>
      <!-- Only with a process or type open to put a block in (06 §4.5). -->
      <Components v-if="can.edit && !mapOpen && vueModel.currentGraphId.value !== ''" ref="comps" @onSelection="(compType:string) => {addComponent(compType)}"
                  @openType="(type: string) => openProcess(type)"/>
    </SidePane>
    <!-- The process map (06 §4.17) in the editor's place; the editor stays, hidden. -->
    <ReteEditor ref="editor" v-show="!mapOpen"/>
    <MapView v-if="mapOpen"/>
    <SidePane v-if="!mapOpen || environment.description" side="right">
      <EnvironmentPanel/>
      <Inspector v-if="!mapOpen"/>
    </SidePane>
  </div>
</template>

<style scoped>

</style>