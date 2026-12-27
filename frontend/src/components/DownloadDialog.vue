<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- What to download (06 §4.16): the processes, their bindings, the environment for the emulator. -->
  <Popup :onOk="download" :onCancel="() => emit('close')" okLabel="Download" :okDisabled="files === 0 || busy">
    <h4>Download</h4>
    <div class="hk-download" data-testid="download-dialog">
      <div v-if="open !== undefined" class="hk-field">
        <label class="hk-label" for="downloadScope">From</label>
        <select id="downloadScope" class="hk-input" v-model="scope" data-testid="download-scope">
          <option value="all">every process</option>
          <option value="open">the open process, “{{ open.name }}”</option>
        </select>
      </div>
      <label class="hk-download-choice">
        <input type="checkbox" v-model="processes" data-testid="download-processes"/>
        <span><b>Processes</b><small>{{ scope === "all" ? "With every composite type and link: a backup" : "With the composite types it uses" }}</small></span>
      </label>
      <label class="hk-download-choice" :class="{disabled: d === undefined}">
        <input type="checkbox" v-model="bindings" :disabled="d === undefined" data-testid="download-bindings"/>
        <span><b>Bindings</b><small>{{ bindingsText }}</small></span>
      </label>
      <label class="hk-download-choice" :class="{disabled: !environmentThere}">
        <input type="checkbox" v-model="env" :disabled="!environmentThere" data-testid="download-environment"/>
        <span><b>Environment</b><small>{{ environmentThere
            ? "The carrier and its modules, for the Colibri emulator" : "This controller describes no carrier board" }}</small></span>
      </label>
      <p v-if="message" class="hk-dialog-error" role="alert" data-testid="download-message">{{ message }}</p>
    </div>
  </Popup>
</template>

<script lang="ts" setup>
import {computed, ref} from "vue";
import Popup from "@/components/Popup.vue";
import {vueModel} from "@/components/model";
import {bindingsOf, environment, refreshBindings} from "@/components/environment";
import {bindingsFileText} from "@/components/bindings";
import {environmentFileName, environmentFileText, hasEnvironmentFile} from "@/components/environment-file";
import {fileName, transferText} from "@/components/transfer";
import {readFile} from "@/components/transfer-run";
import {saveFile} from "@/components/save-file";

// `current`: the open process, "" for none (or a block type, or the map).
const props = defineProps<{ current: string }>();
const emit = defineEmits<{ (e: "close"): void }>();

const d = computed(() => environment.description);
const environmentThere = computed(() => hasEnvironmentFile(d.value));
const open = computed(() => vueModel.graphs.value.get(props.current));

// As opened: a backup.
const scope = ref<"all" | "open">("all");
const processes = ref(true);
const bindings = ref(d.value !== undefined);
const env = ref(false);
const busy = ref(false);
const message = ref("");

const bindingsText = computed(() => d.value === undefined ? "This controller has no environment"
    : processes.value ? "What the process ports are bound to, in the same file"
    : scope.value === "all" ? "A bindings file for each process that has any" : "The process's bindings file");
const files = computed(() => Number(processes.value) + Number(bindings.value) + Number(env.value));

const download = async () => {
  if (busy.value || files.value === 0)
    return;
  busy.value = true;
  message.value = "";
  const ids = scope.value === "all" ? [...vueModel.graphs.value.keys()] : [props.current];
  const nameOf = (id: string) => vueModel.graphs.value.get(id)?.name ?? id;
  // Everything is made before the first file is saved.
  const out: [string, string][] = [];
  try {
    if (processes.value) {
      const all = scope.value === "all";
      const file = await readFile(all ? "all" : ids, bindings.value);
      out.push([transferText(file), all
          ? fileName(`${String(vueModel.runtime.value?.label ?? "hakkas")} ${file.saved.substring(0, 10)}`, ".backup.json")
          : fileName(nameOf(ids[0]), ".process.json")]);
    } else if (bindings.value && d.value !== undefined) {
      if (vueModel.connection.value !== undefined)
        await refreshBindings(vueModel.connection.value);
      for (const id of ids)
        if (bindingsOf(id).length > 0)
          out.push([bindingsFileText(d.value.name, bindingsOf(id)), fileName(nameOf(id), ".bindings.json")]);
      if (out.length === 0) {
        message.value = "Nothing is bound: there are no bindings to download.";
        return;
      }
    }
    if (env.value && d.value !== undefined)
      out.push([environmentFileText(d.value), environmentFileName(d.value)]);
    for (const [text, name] of out)
      saveFile(text, name);
    emit("close");
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};
</script>
