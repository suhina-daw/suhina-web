<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  BUILD_LINE_REGEX,
  DISCORD_USERNAME_REGEX,
  MAX_SCREENSHOT_COUNT,
  SIMPLE_EMAIL_REGEX,
  inferOsFromBuild,
  mapSubmitError,
  parsePrefillBuild,
  reportApiUrl,
  validateScreenshotSelection,
  type ContactChoice,
  type ReportOs,
  type RequestMode,
} from '../data/report'

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string
      action: string
      callback: (token: string) => void
      'expired-callback'?: () => void
      'error-callback'?: () => void
    },
  ): string
  reset(widgetId: string): void
  remove(widgetId: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const base = import.meta.env.BASE_URL
const apiUrl = reportApiUrl(import.meta.env.VITE_REPORT_API_BASE as string | undefined)
const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? ''

const mode = ref<RequestMode>('bug')
const title = ref('')
const whatHappened = ref('')
const steps = ref('')
const expected = ref('')
const buildLine = ref('')
const os = ref<ReportOs>('windows')
const contactChoice = ref<ContactChoice>('none')
const contactValue = ref('')
const screenshots = ref<File[]>([])
const turnstileToken = ref('')

const submitting = ref(false)
const submittedId = ref<string | null>(null)
const errorMessage = ref('')
const fieldErrors = ref<Record<string, string[]>>({})

const turnstileHost = ref<HTMLElement | null>(null)
let turnstileWidgetId: string | null = null

const isFeature = computed(() => mode.value === 'feature')

function mountTurnstile() {
  if (!turnstileSiteKey || !turnstileHost.value || !window.turnstile) return
  if (turnstileWidgetId !== null) return
  turnstileWidgetId = window.turnstile.render(turnstileHost.value, {
    sitekey: turnstileSiteKey,
    action: 'report',
    callback: (token: string) => {
      turnstileToken.value = token
    },
    'expired-callback': () => {
      turnstileToken.value = ''
    },
    'error-callback': () => {
      turnstileToken.value = ''
    },
  })
}

function loadTurnstileScript() {
  if (!turnstileSiteKey || typeof document === 'undefined') return
  if (window.turnstile) {
    mountTurnstile()
    return
  }
  const existing = document.querySelector<HTMLScriptElement>('script[data-suhina-turnstile]')
  if (existing) {
    existing.addEventListener('load', mountTurnstile, { once: true })
    return
  }
  const script = document.createElement('script')
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  script.async = true
  script.defer = true
  script.dataset.suhinaTurnstile = '1'
  script.addEventListener('load', mountTurnstile, { once: true })
  document.head.appendChild(script)
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement | null
  const picked = input?.files ? Array.from(input.files) : []
  const err = validateScreenshotSelection(picked)
  if (err) {
    fieldErrors.value = { ...fieldErrors.value, screenshots: [err] }
    screenshots.value = []
    if (input) input.value = ''
    return
  }
  const nextErrors = { ...fieldErrors.value }
  delete nextErrors.screenshots
  fieldErrors.value = nextErrors
  screenshots.value = picked
}

function removeScreenshot(index: number) {
  screenshots.value = screenshots.value.filter((_, i) => i !== index)
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function validateLocally(): Record<string, string[]> {
  const errors: Record<string, string[]> = {}
  const t = title.value.trim()
  if (t.length < 5 || t.length > 120) {
    errors.title = ['Title must be between 5 and 120 characters.']
  }
  const desc = whatHappened.value.trim()
  if (desc.length < 10 || desc.length > 5000) {
    errors.whatHappened = ['Description must be between 10 and 5000 characters.']
  }
  if (!isFeature.value) {
    const b = buildLine.value.trim()
    if (b.length > 0 && (b.length > 200 || !BUILD_LINE_REGEX.test(b))) {
      errors.buildLine = ['Build line must match the Suhina version line format, or be left empty.']
    }
  }
  if (contactChoice.value === 'email') {
    const email = contactValue.value.trim()
    if (!email || email.length > 254 || !SIMPLE_EMAIL_REGEX.test(email)) {
      errors['contact.value'] = ['Please enter a valid email address.']
    }
  } else if (contactChoice.value === 'discord') {
    const discord = contactValue.value.trim()
    if (!DISCORD_USERNAME_REGEX.test(discord)) {
      errors['contact.value'] = [
        'Discord username must be 2–32 lowercase letters, digits, _ or . (no consecutive dots).',
      ]
    }
  }
  const shotErr = validateScreenshotSelection(screenshots.value)
  if (shotErr) {
    errors.screenshots = [shotErr]
  }
  if (!turnstileToken.value) {
    errors.turnstileToken = ['Please complete the verification check before sending.']
  }
  return errors
}

async function handleSubmit() {
  if (mode.value === 'question') return
  errorMessage.value = ''
  const localErrors = validateLocally()
  fieldErrors.value = localErrors
  if (Object.keys(localErrors).length > 0) {
    errorMessage.value = 'Please check the highlighted fields and try again.'
    return
  }

  const payload: Record<string, unknown> = {
    kind: mode.value,
    turnstileToken: turnstileToken.value,
    title: title.value.trim(),
    whatHappened: whatHappened.value.trim(),
    steps: steps.value,
    expected: expected.value,
    os: isFeature.value ? 'other' : os.value,
  }
  if (!isFeature.value) {
    const trimmedBuild = buildLine.value.trim()
    if (trimmedBuild.length > 0) {
      payload.buildLine = trimmedBuild
    }
  }
  if (contactChoice.value !== 'none') {
    payload.contact = {
      kind: contactChoice.value,
      value: contactValue.value.trim(),
    }
  }

  submitting.value = true
  try {
    let response: Response
    if (screenshots.value.length > 0) {
      const formData = new FormData()
      formData.set('payload', JSON.stringify(payload))
      for (const file of screenshots.value) {
        formData.append('screenshots', file, file.name)
      }
      response = await fetch(apiUrl, {
        method: 'POST',
        body: formData,
      })
    } else {
      response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }

    let parsed: unknown = null
    try {
      parsed = await response.json()
    } catch {
      parsed = null
    }

    if (response.status === 201 && parsed && typeof parsed === 'object' && 'id' in parsed) {
      const id = (parsed as { id?: unknown }).id
      if (typeof id === 'string' && id.length > 0) {
        submittedId.value = id
        return
      }
    }

    const mapped = mapSubmitError(response.status, parsed)
    errorMessage.value = mapped.message
    fieldErrors.value = mapped.fields

    if (response.status === 403 && turnstileWidgetId !== null && window.turnstile) {
      turnstileToken.value = ''
      window.turnstile.reset(turnstileWidgetId)
    }
  } catch {
    errorMessage.value = 'Network error while sending your report. Please try again.'
  } finally {
    submitting.value = false
  }
}

function resetForm() {
  submittedId.value = null
  title.value = ''
  whatHappened.value = ''
  steps.value = ''
  expected.value = ''
  contactChoice.value = 'none'
  contactValue.value = ''
  screenshots.value = []
  errorMessage.value = ''
  fieldErrors.value = {}
  turnstileToken.value = ''
  if (turnstileWidgetId !== null && window.turnstile) {
    window.turnstile.reset(turnstileWidgetId)
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    const prefilled = parsePrefillBuild(window.location.search)
    if (prefilled) {
      buildLine.value = prefilled
      const inferred = inferOsFromBuild(prefilled)
      if (inferred) os.value = inferred
    }
  }
  loadTurnstileScript()
})

onUnmounted(() => {
  if (turnstileWidgetId !== null && window.turnstile) {
    window.turnstile.remove(turnstileWidgetId)
    turnstileWidgetId = null
  }
})
</script>

<template>
  <section class="report-page">
    <header class="report-header">
      <h1>Report a bug or request a feature</h1>
      <p class="lead">
        No account required. Submissions go to Suhina moderators for review
        before being published as public GitHub issues.
      </p>
      <p class="privacy-notice">
        Reports and feature requests may become public GitHub issues. Please do
        not include personal information, passwords, or private files in your
        text.
      </p>
    </header>

    <div
      class="type-cards"
      role="tablist"
      aria-label="Submission type"
    >
      <button
        type="button"
        role="tab"
        :aria-selected="mode === 'bug'"
        class="type-card"
        :class="{ active: mode === 'bug' }"
        @click="mode = 'bug'"
      >
        <strong>Report a bug</strong>
        <span>Something in Suhina does not work as expected</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="mode === 'feature'"
        class="type-card"
        :class="{ active: mode === 'feature' }"
        @click="mode = 'feature'"
      >
        <strong>Request a feature</strong>
        <span>Suggest something Suhina should be able to do</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="mode === 'question'"
        class="type-card"
        :class="{ active: mode === 'question' }"
        @click="mode = 'question'"
      >
        <strong>Ask a question</strong>
        <span>Need help using Suhina? Ask on Discord or read the guide</span>
      </button>
    </div>

    <div
      v-if="mode === 'question'"
      class="question-card"
    >
      <h2>Looking for help?</h2>
      <p>
        Questions are answered fastest in the community or the guide — no need
        to file a report.
      </p>
      <div class="question-links">
        <a
          href="https://discord.gg/rgwp4DDNsU"
          target="_blank"
          rel="noreferrer"
          class="btn-submit"
        >Ask on Discord</a>
        <a
          :href="`${base}guide/`"
          class="btn-secondary"
        >Read the guide</a>
        <a
          :href="`${base}settings/`"
          class="btn-secondary"
        >Settings reference</a>
      </div>
    </div>

    <div
      v-else-if="submittedId"
      class="success-card"
      role="status"
    >
      <h2>Thank you — submission received</h2>
      <p>
        Moderators will review your {{ isFeature ? 'feature request' : 'bug report' }}
        before publishing it to the issue tracker.
      </p>
      <p class="report-id-row">
        Reference ID: <code>{{ submittedId }}</code>
      </p>
      <button
        type="button"
        class="btn-secondary"
        @click="resetForm"
      >
        Send another
      </button>
    </div>

    <form
      v-else
      class="report-form"
      novalidate
      @submit.prevent="handleSubmit"
    >
      <p
        v-if="isFeature"
        class="roadmap-note"
      >
        Check the
        <a
          href="https://github.com/suhina-daw/suhina-daw/blob/main/ROADMAP.md"
          target="_blank"
          rel="noreferrer"
        >ROADMAP</a>
        first — it may already be planned. Describe the behavior in your own
        words without pasting content from other products.
      </p>

      <div
        v-if="errorMessage"
        class="form-error"
        role="alert"
      >
        {{ errorMessage }}
      </div>

      <div class="field">
        <label for="report-title">Title <span aria-hidden="true">*</span></label>
        <input
          id="report-title"
          v-model="title"
          type="text"
          required
          minlength="5"
          maxlength="120"
          :placeholder="isFeature ? 'Short summary of the feature idea' : 'Short summary of the bug'"
        >
        <p
          v-for="msg in fieldErrors.title ?? []"
          :key="msg"
          class="field-error"
        >
          {{ msg }}
        </p>
      </div>

      <div class="field">
        <label for="report-what">
          {{ isFeature ? 'What you want to do' : 'What happens' }}
          <span aria-hidden="true">*</span>
        </label>
        <textarea
          id="report-what"
          v-model="whatHappened"
          rows="5"
          required
          minlength="10"
          maxlength="5000"
          :placeholder="isFeature ? 'The task you are trying to get done, and why it matters to you' : 'Describe what went wrong'"
        />
        <p
          v-for="msg in fieldErrors.whatHappened ?? []"
          :key="msg"
          class="field-error"
        >
          {{ msg }}
        </p>
      </div>

      <div class="field">
        <label for="report-steps">
          {{ isFeature ? 'How it could work' : 'Steps to reproduce' }}
        </label>
        <textarea
          id="report-steps"
          v-model="steps"
          rows="4"
          maxlength="5000"
          :placeholder="isFeature ? 'Where in Suhina, which keys, commands, or settings' : '1. Open a project\n2. ...'"
        />
      </div>

      <div class="field">
        <label for="report-expected">
          {{ isFeature ? "How we know it's done" : 'Expected' }}
        </label>
        <textarea
          id="report-expected"
          v-model="expected"
          rows="3"
          maxlength="2000"
          :placeholder="isFeature ? 'Observable results someone could test' : 'What should have happened instead?'"
        />
      </div>

      <div
        v-if="!isFeature"
        class="row-two"
      >
        <div class="field">
          <label for="report-os">Operating system <span aria-hidden="true">*</span></label>
          <select
            id="report-os"
            v-model="os"
          >
            <option value="windows">
              Windows
            </option>
            <option value="macos">
              macOS
            </option>
            <option value="linux">
              Linux
            </option>
            <option value="other">
              Other
            </option>
          </select>
        </div>

        <div class="field">
          <label for="report-build">Suhina version or commit (optional)</label>
          <input
            id="report-build"
            v-model="buildLine"
            type="text"
            maxlength="200"
            placeholder="Suhina 0.0.1 build 20261130+abc1234 (windows x86_64)"
          >
          <p
            v-for="msg in fieldErrors.buildLine ?? []"
            :key="msg"
            class="field-error"
          >
            {{ msg }}
          </p>
        </div>
      </div>

      <fieldset class="contact-fieldset">
        <legend>Optional screenshots</legend>
        <p class="contact-help">
          Attach up to {{ MAX_SCREENSHOT_COUNT }} PNG, JPEG, or WebP screenshots
          (max 5 MB each). Screenshots are stored privately for moderators only
          — they are never published to GitHub and are deleted once the report
          is handled.
        </p>
        <input
          id="report-screenshots"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          @change="handleFileChange"
        >
        <ul
          v-if="screenshots.length > 0"
          class="file-list"
        >
          <li
            v-for="(file, idx) in screenshots"
            :key="`${file.name}-${idx}`"
            class="file-row"
          >
            <span>{{ file.name }} ({{ formatFileSize(file.size) }})</span>
            <button
              type="button"
              class="btn-link"
              @click="removeScreenshot(idx)"
            >
              Remove
            </button>
          </li>
        </ul>
        <p
          v-for="msg in fieldErrors.screenshots ?? []"
          :key="msg"
          class="field-error"
        >
          {{ msg }}
        </p>
      </fieldset>

      <fieldset class="contact-fieldset">
        <legend>Optional follow-up contact</legend>
        <p class="contact-help">
          Can we contact you if we have questions? Only moderators see this. It
          is never published and is deleted once the report is handled.
        </p>

        <div class="contact-options">
          <label class="radio-option">
            <input
              v-model="contactChoice"
              type="radio"
              value="none"
            >
            No contact needed
          </label>
          <label class="radio-option">
            <input
              v-model="contactChoice"
              type="radio"
              value="email"
            >
            Email
          </label>
          <label class="radio-option">
            <input
              v-model="contactChoice"
              type="radio"
              value="discord"
            >
            Discord username
          </label>
        </div>

        <div
          v-if="contactChoice !== 'none'"
          class="field"
        >
          <label for="report-contact">
            {{ contactChoice === 'email' ? 'Email address' : 'Discord username' }}
          </label>
          <input
            id="report-contact"
            v-model="contactValue"
            :type="contactChoice === 'email' ? 'email' : 'text'"
            :maxlength="contactChoice === 'email' ? 254 : 32"
            :placeholder="contactChoice === 'email' ? 'you@example.com' : 'username'"
          >
          <p
            v-for="msg in fieldErrors['contact.value'] ?? []"
            :key="msg"
            class="field-error"
          >
            {{ msg }}
          </p>
        </div>
      </fieldset>

      <div class="turnstile-box">
        <div
          v-if="turnstileSiteKey"
          ref="turnstileHost"
        />
        <p
          v-else
          class="muted"
        >
          Verification widget is not configured in this build.
        </p>
        <p
          v-for="msg in fieldErrors.turnstileToken ?? []"
          :key="msg"
          class="field-error"
        >
          {{ msg }}
        </p>
      </div>

      <div class="submit-row">
        <button
          type="submit"
          class="btn-submit"
          :disabled="submitting"
        >
          {{ submitting ? 'Sending…' : isFeature ? 'Send feature request' : 'Send bug report' }}
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.report-page {
  max-width: 46rem;
  margin: 0 auto;
  padding: 40px var(--gutter) 72px;
}

.report-header {
  margin-bottom: 24px;
}

.report-header h1 {
  margin: 0 0 12px;
}

.lead {
  margin: 0 0 12px;
  color: var(--ink);
}

.privacy-notice,
.roadmap-note {
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--surface, rgba(0, 0, 0, 0.03));
  color: var(--muted);
  font-size: 14px;
}

.type-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 28px;
}

@media (max-width: 680px) {
  .type-cards {
    grid-template-columns: 1fr;
  }
}

.type-card {
  display: grid;
  gap: 4px;
  text-align: left;
  padding: 14px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--ink);
  cursor: pointer;
  font: inherit;
}

.type-card span {
  font-size: 13px;
  color: var(--muted);
}

.type-card.active {
  border-color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--ink);
}

.question-card {
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 8px;
  display: grid;
  gap: 14px;
}

.question-card h2,
.question-card p {
  margin: 0;
}

.question-links {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.question-links a {
  text-decoration: none;
}

.report-form {
  display: grid;
  gap: 20px;
}

.field {
  display: grid;
  gap: 6px;
}

.field label {
  font-weight: 600;
  font-size: 14px;
  color: var(--ink);
}

.field input,
.field textarea,
.field select {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--paper);
  color: var(--ink);
  font: inherit;
}

.field input:focus-visible,
.field textarea:focus-visible,
.field select:focus-visible,
.type-card:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.row-two {
  display: grid;
  grid-template-columns: 12rem minmax(0, 1fr);
  gap: 16px;
}

@media (max-width: 640px) {
  .row-two {
    grid-template-columns: 1fr;
  }
}

.contact-fieldset {
  margin: 0;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  display: grid;
  gap: 12px;
}

.contact-fieldset legend {
  font-weight: 600;
  padding: 0 6px;
}

.contact-help {
  margin: 0;
  font-size: 14px;
  color: var(--muted);
}

.contact-options {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.radio-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
}

.file-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.file-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: 6px;
  font-size: 13px;
}

.btn-link {
  background: none;
  border: none;
  color: var(--ink);
  text-decoration: underline;
  cursor: pointer;
  font: inherit;
}

.form-error {
  padding: 12px 14px;
  border: 1px solid #b91c1c;
  border-radius: 6px;
  color: #b91c1c;
  background: rgba(185, 28, 28, 0.06);
}

.field-error {
  margin: 0;
  font-size: 13px;
  color: #b91c1c;
}

.success-card {
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 8px;
  display: grid;
  gap: 12px;
}

.report-id-row code {
  font-family: 'Geist Mono', monospace;
  padding: 2px 6px;
  border: 1px solid var(--line);
  border-radius: 4px;
}

.btn-submit,
.btn-secondary {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  padding: 10px 18px;
  border-radius: 6px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.btn-submit {
  border: 1px solid var(--ink);
  background: var(--ink);
  color: var(--paper);
}

.btn-submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-secondary {
  border: 1px solid var(--line);
  background: var(--paper);
  color: var(--ink);
}

.muted {
  color: var(--muted);
  font-size: 14px;
  margin: 0;
}
</style>
