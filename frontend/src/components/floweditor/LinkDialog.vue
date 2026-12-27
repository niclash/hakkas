<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- Linking a process port to another process's (06 §4.18): an inport to an outport feeding it, an
       outport to an inport. From a block port that no process port exposes, it first makes one,
       as the bind dialog does (port-first.ts). -->
  <Popup :onOk="send" :onCancel="cancel" okLabel="Link">
    <h4>Link to process</h4>
    <p class="hk-dialog-note">{{ note }}</p>
    <div v-if="block !== undefined" class="hk-field">
      <label class="hk-label" for="hk-link-name">Process {{ direction === "in" ? "input" : "output" }}</label>
      <input id="hk-link-name" ref="nameField" class="hk-input" data-testid="link-port-name" v-model="name"
             spellcheck="false" autocomplete="off" :aria-invalid="nameProblem !== ''" @keydown.enter.prevent="send"/>
      <p v-if="nameProblem" class="hk-inspector-note" role="alert" data-testid="link-name-problem">{{ nameProblem }}</p>
    </div>
    <div class="hk-field">
      <label class="hk-label" for="hk-link-end">{{ direction === "in" ? "Fed by" : "Feeds" }}</label>
      <select id="hk-link-end" ref="field" class="hk-input" data-testid="link-end" v-model="end"
              @keydown.enter.prevent="send">
        <optgroup v-for="group in groups" :key="group.graph" :label="group.label">
          <option v-for="p in group.ports" :key="p.key" :value="p.key" :disabled="p.taken !== ''">
            {{ p.text }}{{ p.taken ? " — " + p.taken : "" }}
          </option>
        </optgroup>
      </select>
      <p v-if="groups.length === 0" class="hk-inspector-note" data-testid="link-none">
        No process has a process {{ other }} yet. Open the other process and choose
        “Expose as process {{ other }}…” in its block port's menu first.</p>
      <p v-if="error" class="hk-inspector-note" role="alert" data-testid="link-error">{{ error }}</p>
    </div>
  </Popup>
</template>

<script lang="ts" setup>
import {computed, nextTick, onMounted, ref} from "vue";
import Popup from "@/components/Popup.vue";
import {vueModel} from "@/components/model";
import {bindingLabel, bindingsAt} from "@/components/environment";
import {endText, isLinked, linksAt} from "@/components/links";
import {processMap} from "@/components/map/map";
import type {ProcessLink} from "@/components/protocols/link";
import {PortProps, usePortFirst} from "./port-first";

const props = defineProps<PortProps>();
const emit = defineEmits<{ close: [] }>();

const graph = () => vueModel.currentGraphId.value;
const other = computed(() => props.direction === "in" ? "output" : "input");
const note = computed(() => props.block !== undefined
    ? `${props.block}.${props.blockPort} — exposed as a process ${props.direction === "in" ? "input" : "output"}`
    : `Process ${props.direction === "in" ? "input" : "output"} ${props.port}`);

// What already feeds another process's inport (one source per input, 01 §2.2).
const takenBy = (g: string, port: string): string => {
  const l = linksAt(g, "in", port)[0], b = bindingsAt(g, "in", port)[0];
  return l !== undefined ? "fed by " + endText(l.src) : b !== undefined ? "bound to " + bindingLabel(b) : "";
};

// The other direction's ports by process, the open process's own last (it may link to itself).
const groups = computed(() => {
  void processMap.version;
  return [...processMap.state.processes].map(([g, p]) => ({
    graph: g,
    label: (vueModel.graphs.value.get(g)?.name ?? g) + (g === graph() ? " (this process)" : ""),
    ports: (props.direction === "in" ? p.outports : p.inports).map(port =>
        ({text: endText({graph: g, port}), key: JSON.stringify([g, port]), taken: props.direction === "in" ? "" : takenBy(g, port)})),
  })).filter(g => g.ports.length > 0).sort((a, b) => Number(a.graph === graph()) - Number(b.graph === graph()));
});

const end = ref("");
const field = ref<HTMLSelectElement | null>(null);
const nameField = ref<HTMLInputElement | null>(null);

const refusal = /^(Invalid id|Invalid field: (src|tgt)|Unknown graph|Not a process|Unknown port|Invalid link direction|Link exists|Input already connected|Not permitted: link:add)/;
let asked: ProcessLink | undefined;   // the link sent
const {name, nameProblem, error, start, cancel} = usePortFirst(props, port => {
  const [g, p] = JSON.parse(end.value) as [string, string];
  const own = {graph: graph(), port}, far = {graph: g, port: p};
  asked = props.direction === "in" ? {src: far, tgt: own} : {src: own, tgt: far};
  vueModel.connection.value?.proto.link.request_add(asked);
}, () => {
  void processMap.version;
  return asked !== undefined && isLinked(asked);
}, refusal, () => emit("close"));

const send = () => {
  if (end.value !== "")
    start();
};

onMounted(async () => {
  end.value = groups.value.flatMap(g => g.ports).find(p => p.taken === "")?.key ?? "";
  await nextTick();
  if (props.block !== undefined) {
    nameField.value?.focus();
    nameField.value?.select();
  } else {
    field.value?.focus();
  }
});
</script>
