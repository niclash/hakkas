<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- The own password (06 §4.20), for every user. -->
  <Popup :onOk="send" :onCancel="() => emit('close')" :okLabel="busy ? 'Working…' : 'Change'" :okDisabled="busy">
    <h4>Change your password</h4>
    <form data-testid="password-dialog" @submit.prevent="send">
      <div class="hk-field"><label class="hk-label" for="oldPassword">Old password</label>
        <input id="oldPassword" class="hk-input" type="password" v-model="old" autocomplete="current-password"/></div>
      <div class="hk-field"><label class="hk-label" for="newPassword">New password</label>
        <input id="newPassword" class="hk-input" type="password" v-model="password" autocomplete="new-password"/></div>
      <div class="hk-field"><label class="hk-label" for="newPassword2">New password again</label>
        <input id="newPassword2" class="hk-input" type="password" v-model="again" autocomplete="new-password"/></div>
      <button type="submit" class="hk-hidden"></button>
    </form>
    <p class="hk-inspector-note">You are logged out everywhere, and log in with the new one.</p>
    <p v-if="message" class="hk-dialog-error" role="alert" data-testid="password-message">{{ message }}</p>
  </Popup>
</template>

<script lang="ts" setup>
import {ref} from "vue";
import Popup from "@/components/Popup.vue";
import {vueModel} from "@/components/model";
import {changeOwnPassword, passwordProblem} from "@/components/users";

const emit = defineEmits<{ (e: "close"): void }>();
const old = ref("");
const password = ref("");
const again = ref("");
const busy = ref(false);
const message = ref("");

const send = async () => {
  if (busy.value)
    return;
  message.value = old.value === "" ? "Give the old password" : passwordProblem(password.value, again.value);
  if (message.value !== "")
    return;
  busy.value = true;
  try {
    await changeOwnPassword(vueModel.user.value, old.value, password.value);
    emit("close");
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
};
</script>
