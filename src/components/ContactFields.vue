<script setup lang="ts">
import type { ContactChoice } from '../data/report'

defineProps<{ idPrefix: string; errors: readonly string[] }>()
const choice = defineModel<ContactChoice>('choice', { required: true })
const value = defineModel<string>('value', { required: true })
</script>

<template>
  <fieldset class="contact-fieldset">
    <legend>Optional follow-up contact</legend>
    <p class="contact-help">
      <slot />
    </p>

    <div class="contact-options">
      <label class="radio-option">
        <input
          v-model="choice"
          type="radio"
          value="none"
        >
        No contact needed
      </label>
      <label class="radio-option">
        <input
          v-model="choice"
          type="radio"
          value="email"
        >
        Email
      </label>
      <label class="radio-option">
        <input
          v-model="choice"
          type="radio"
          value="discord"
        >
        Discord username
      </label>
    </div>

    <div
      v-if="choice !== 'none'"
      class="field"
    >
      <label :for="`${idPrefix}-contact`">
        {{ choice === 'email' ? 'Email address' : 'Discord username' }}
      </label>
      <input
        :id="`${idPrefix}-contact`"
        v-model="value"
        :type="choice === 'email' ? 'email' : 'text'"
        :maxlength="choice === 'email' ? 254 : 32"
        :placeholder="choice === 'email' ? 'you@example.com' : 'username'"
      >
      <p
        v-for="msg in errors"
        :key="msg"
        class="field-error"
      >
        {{ msg }}
      </p>
    </div>
  </fieldset>
</template>

<style scoped src="../styles/form.css"></style>
