<script setup lang="ts">
import type { ContactChoice } from '../data/report'

defineProps<{
  idPrefix: string
  errors: readonly string[]
  /** Leaves out the choice of giving no contact. */
  required?: boolean
}>()
const choice = defineModel<ContactChoice>('choice', { required: true })
const value = defineModel<string>('value', { required: true })
</script>

<template>
  <fieldset class="contact-fieldset">
    <legend v-if="required">
      Your contact <span aria-hidden="true">*</span>
    </legend>
    <legend v-else>Optional follow-up contact</legend>
    <p class="contact-help">
      <slot />
    </p>

    <div class="contact-options">
      <label
        v-if="!required"
        class="radio-option"
      >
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
        :required="required"
        :aria-invalid="errors.length ? 'true' : undefined"
        :aria-describedby="errors.length ? `${idPrefix}-contact-note` : undefined"
      >
      <p
        v-for="msg in errors"
        :id="`${idPrefix}-contact-note`"
        :key="msg"
        class="field-error"
      >
        {{ msg }}
      </p>
    </div>
  </fieldset>
</template>

<style scoped src="../styles/form.css"></style>
