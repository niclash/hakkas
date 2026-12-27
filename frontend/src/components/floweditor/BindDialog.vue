<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- Binding a process port to an environment channel (06 §4.14): an inport to a sensor, an
       outport to an actuator. From a block port that no process port exposes, it first makes one
       (its name asked, the block port's offered), then binds it: one undo step, and the port
       removed again if the binding is refused. It stays open until the binding's event arrives;
       a refusal is shown in it. -->
  <Popup :onOk="send" :onCancel="cancel" okLabel="Bind">
    <h4>Bind to environment</h4>
    <p class="hk-dialog-note">{{ note }}</p>
    <div v-if="block !== undefined" class="hk-field">
      <label class="hk-label" for="hk-bind-name">Process {{ direction === "in" ? "input" : "output" }}</label>
      <input id="hk-bind-name" ref="nameField" class="hk-input" data-testid="bind-port-name" v-model="name"
             spellcheck="false" autocomplete="off" :aria-invalid="nameProblem !== ''" @keydown.enter.prevent="send"/>
      <p v-if="nameProblem" class="hk-inspector-note" role="alert" data-testid="bind-name-problem">{{ nameProblem }}</p>
    </div>
    <div class="hk-field">
      <label class="hk-label" for="hk-bind-channel">Channel</label>
      <select id="hk-bind-channel" ref="field" class="hk-input" data-testid="bind-channel" v-model="channel"
              @keydown.enter.prevent="send">
        <optgroup v-for="group in groups" :key="group.port" :label="group.label">
          <option v-for="c in group.channels" :key="c.label" :value="c.label" :disabled="c.taken !== ''">
            {{ channelText(c.label, c.name) }}{{ c.taken ? " — " + c.taken : "" }}
          </option>
        </optgroup>
      </select>
      <p v-if="groups.length === 0" class="hk-inspector-note" data-testid="bind-none">
        The environment has no {{ direction === "in" ? "sensors" : "actuators" }}.</p>
      <p v-if="warning" class="hk-inspector-note" data-testid="bind-warning">{{ warning }}</p>
      <p v-if="error" class="hk-inspector-note" role="alert" data-testid="bind-error">{{ error }}</p>
    </div>
  </Popup>
</template>

<script lang="ts" setup>
import {computed, nextTick, onMounted, ref} from "vue";
import Popup from "@/components/Popup.vue";
import {vueModel} from "@/components/model";
import {bindingLabel, bindingsAt, boundTo, environment} from "@/components/environment";
import {channelsOfPort, channelText, parseChannel, typeWarning} from "@/components/bindings";
import {innerPort, PortProps, usePortFirst} from "./port-first";

const props = defineProps<PortProps>();
const emit = defineEmits<{ close: [] }>();

const graph = () => vueModel.currentGraphId.value;
const processName = (id: string) => vueModel.graphs.value.get(id)?.name ?? id;

const note = computed(() => props.block !== undefined
    ? `${props.block}.${props.blockPort} — exposed as a process ${props.direction === "in" ? "input, fed by a sensor" : "output, driving an actuator"}`
    : `Process ${props.direction === "in" ? "input" : "output"} ${props.port} — ${props.direction === "in"
        ? "a sensor feeds it" : "it drives an actuator"}`);

// The channels of the right kind by port: an actuator already driven cannot take a second
// driver (04 §4); a sensor may feed any number of inports.
const groups = computed(() => {
  const d = environment.description;
  if (d === undefined)
    return [];
  return (props.direction === "in" ? d.outPorts : d.inPorts).map(p => ({
    port: p.id,
    label: p.id + (p.unit ? " (" + p.unit + ")" : "") + (p.description ? " — " + p.description : ""),
    channels: channelsOfPort(d, p.id).map(c => {
      const driver = props.direction === "in" ? undefined : boundTo(c.env, c.index)[0];
      const taken = driver === undefined ? ""
          : "driven by " + (driver.graph === graph() ? "" : processName(driver.graph) + ": ") + driver.port;
      return {...c, taken};
    }),
  }));
});

const channel = ref("");
const field = ref<HTMLSelectElement | null>(null);
const nameField = ref<HTMLInputElement | null>(null);

// A channel of another type than the block port's may be bound; what that does is said (decided
// with the user 2026-12-25).
const warning = computed(() => {
  const inner = innerPort(props);
  const c = groups.value.flatMap(g => g.channels).find(c => c.label === channel.value);
  if (inner === undefined || c === undefined)
    return undefined;
  return props.direction === "in" ? typeWarning(c.label, c.type, inner.label, inner.type)
      : typeWarning(inner.label, inner.type, c.label, c.type);
});

const refusal = /^(Invalid id|Unknown environment port|Index required|No index expected|Index out of range|Unknown port|Invalid binding direction|Input already connected|Actuator already driven|No environment|Not permitted: environment:bind)/;
let asked = "";   // the channel sent
const {name, nameProblem, error, start, cancel} = usePortFirst(props, port => {
  asked = channel.value;
  const {env, index} = parseChannel(asked);
  vueModel.connection.value?.proto.environment.request_bind(index !== undefined
      ? {graph: graph(), port, env, index} : {graph: graph(), port, env});
}, port => bindingsAt(graph(), props.direction, port).map(bindingLabel).includes(asked), refusal, () => emit("close"));

const send = () => {
  if (channel.value !== "")
    start();
};

onMounted(async () => {
  channel.value = groups.value.flatMap(g => g.channels).find(c => c.taken === "")?.label ?? "";
  await nextTick();
  if (props.block !== undefined) {
    nameField.value?.focus();
    nameField.value?.select();
  } else {
    field.value?.focus();
  }
});
</script>
