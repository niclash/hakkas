<!-- SPDX-License-Identifier: GPL-2.0-only -->
<template>
  <!-- The users and their roles (06 §4.20), for an admin. The list changes with the engine's events. -->
  <Popup :onOk="() => emit('close')" :onCancel="() => emit('close')" :cancelLabel="null" okLabel="Close">
    <h4>Users</h4>
    <div class="hk-users" data-testid="users-dialog">
      <table class="hk-users-table">
        <thead><tr><th>Name</th><th>Role</th><th></th></tr></thead>
        <tbody>
          <tr v-for="u in users ?? []" :key="u.user" data-testid="user-row" :data-user="u.user">
            <td>{{ u.user }}<span v-if="u.user === me" class="hk-users-me"> (you)</span></td>
            <td>
              <select class="hk-input" data-testid="user-role" :value="u.role" :aria-label="'Role of ' + u.user"
                      @change="setRole(u.user, $event)">
                <option v-for="r in ROLES" :key="r" :value="r">{{ r }}</option>
              </select>
            </td>
            <td class="hk-users-actions">
              <button v-if="u.user !== me" type="button" class="hk-button small" data-testid="user-password"
                      @click="edit('password', u.user)">New password…</button>
              <button v-if="u.user !== me" type="button" class="hk-button small" data-testid="user-remove"
                      @click="edit('remove', u.user)">Remove…</button>
            </td>
          </tr>
        </tbody>
      </table>

      <p v-if="mode === 'remove'" class="hk-users-form" data-testid="user-remove-question">
        Remove “{{ name }}”? Their sessions end at once.
        <span class="hk-actions">
          <button type="button" class="hk-button" @click="mode = ''">Keep</button>
          <button type="button" class="hk-button danger" data-testid="user-remove-confirm" @click="remove">Remove</button>
        </span>
      </p>
      <form v-else-if="mode !== ''" class="hk-users-form" data-testid="user-form" @submit.prevent="send">
        <template v-if="mode === 'add'">
          <div class="hk-field"><label class="hk-label" for="userName">Name</label>
            <input id="userName" class="hk-input" v-model.trim="name" autocomplete="off" spellcheck="false"/></div>
          <div class="hk-field"><label class="hk-label" for="userRole">Role</label>
            <select id="userRole" class="hk-input" v-model="role">
              <option v-for="r in ROLES" :key="r" :value="r">{{ r }}</option>
            </select></div>
        </template>
        <p v-else>A new password for “{{ name }}”. Their sessions end at once.</p>
        <div class="hk-field"><label class="hk-label" for="userPassword">Password</label>
          <input id="userPassword" class="hk-input" type="password" v-model="password" autocomplete="new-password"/></div>
        <div class="hk-field"><label class="hk-label" for="userPassword2">Password again</label>
          <input id="userPassword2" class="hk-input" type="password" v-model="again" autocomplete="new-password"/></div>
        <span class="hk-actions">
          <button type="button" class="hk-button" @click="mode = ''">Cancel</button>
          <button type="submit" class="hk-button primary" data-testid="user-send" :disabled="busy">
            {{ busy ? "Working…" : mode === "add" ? "Add" : "Set" }}</button>
        </span>
      </form>
      <button v-else type="button" class="hk-button" data-testid="user-add" @click="edit('add', '')">Add a user…</button>
      <p v-if="message" class="hk-dialog-error" role="alert" data-testid="users-message">{{ message }}</p>
    </div>
  </Popup>
</template>

<script lang="ts" setup>
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from "vue";
import Popup from "@/components/Popup.vue";
import {errorClaims, vueModel} from "@/components/model";
import {ROLES} from "@/components/protocols/users";
import {nameProblem, passwordProblem, users} from "@/components/users";

const emit = defineEmits<{ (e: "close"): void }>();
const me = computed(() => vueModel.user.value);
const protocol = () => vueModel.connection.value?.proto.users;

const mode = ref<"" | "add" | "password" | "remove">("");
const name = ref("");
const role = ref("viewer");
const password = ref("");
const again = ref("");
const busy = ref(false);
const message = ref("");

const edit = (m: "add" | "password" | "remove", user: string) => {
  mode.value = m;
  name.value = user;
  role.value = "viewer";
  password.value = again.value = message.value = "";
};

// The select shows the engine's role until its event comes, also after a refusal.
const setRole = (user: string, event: Event) => {
  const select = event.target as HTMLSelectElement;
  const wanted = select.value;
  message.value = "";
  select.value = users.value?.find(u => u.user === user)?.role ?? "";
  protocol()?.request_role(user, wanted);
};

const remove = () => {
  protocol()?.request_remove(name.value);
  mode.value = "";
};

const send = async () => {
  message.value = (mode.value === "add" ? nameProblem(name.value, users.value ?? []) : "")
      || passwordProblem(password.value, again.value);
  if (message.value !== "" || busy.value)
    return;
  busy.value = true;
  await nextTick();
  try {
    await protocol()?.request_password(name.value, password.value, mode.value === "add" ? role.value : undefined);
    mode.value = "";
  } catch (e) {
    message.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
    password.value = again.value = "";
  }
};

// The engine's refusals are shown here.
const refusals = /^(There must be an admin|Unable to save the users|Too many users|Unknown user: .*|Not permitted: users:.*|Invalid field: (user|role|credentials))$/;
const claim = (text: string) => {
  if (!refusals.test(text))
    return false;
  message.value = text;
  return true;
};
onMounted(() => {
  errorClaims.push(claim);
  protocol()?.request_list();
});
onUnmounted(() => errorClaims.splice(errorClaims.indexOf(claim), 1));
// The session changed (reconnected): the list again.
watch(() => users.value === undefined, gone => gone && protocol()?.request_list());
</script>
