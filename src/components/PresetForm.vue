<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { hasHidden, withoutHidden } from '../data/preset-check'
import type { PresetFault, PresetRules, PresetTextField } from '../data/preset-check'
import {
  RulesNotPublished,
  allFaults,
  loadPresetRules,
  presetSubmitError,
  presetTexts,
  readChosenFiles,
  splitTags,
  type FileNotice,
  type PresetRow,
} from '../data/presets'
import { contactError, formApiUrl, type ContactChoice } from '../data/report'
import { loadTurnstileScript, turnstileWidget } from '../data/turnstile'
import ContactFields from './ContactFields.vue'

const base = import.meta.env.BASE_URL
const apiUrl = formApiUrl('presets', import.meta.env.VITE_REPORT_API_BASE as string | undefined)
const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? ''

const rules = ref<PresetRules | null>(null)
const rulesState = ref<'loading' | 'ready' | 'closed' | 'failed'>('loading')

const rows = ref<PresetRow[]>([])
const notices = ref<FileNotice[]>([])
const reading = ref(false)
const open = ref(new Set<number>())
const sharedAuthor = ref('')
const sharedArtist = ref('')
const agreed = ref(false)
// Presets always come with a contact, so there is no choice of giving none.
const contactChoice = ref<ContactChoice>('email')
const contactValue = ref('')
const turnstileToken = ref('')

const submitting = ref(false)
const submittedId = ref<string | null>(null)
const errorMessage = ref('')
const fieldErrors = ref<Record<string, string[]>>({})

const formElement = ref<HTMLFormElement | null>(null)
const doneHeading = ref<HTMLElement | null>(null)
const turnstileHost = ref<HTMLElement | null>(null)
const turnstile = turnstileWidget({
  sitekey: turnstileSiteKey,
  action: 'presets',
  api: () => (typeof window === 'undefined' ? undefined : window.turnstile),
  onToken: (token) => {
    turnstileToken.value = token
  },
})
const mountTurnstile = () => turnstile.showIn(turnstileHost.value)
// Synchronous, so the widget is removed before its element is when the thank-you note shows.
watch(turnstileHost, mountTurnstile, { flush: 'sync' })

const faults = computed(() => (rules.value ? allFaults(rows.value, rules.value) : []))
const readyCount = computed(() => faults.value.filter(found => !found.length).length)
const summary = computed(() => {
  if (reading.value) return 'Reading the files…'
  if (!rows.value.length) return ''
  if (rows.value.length === 1) return readyCount.value ? 'The preset is ready to send.' : 'The preset is not ready to send yet.'
  return `${readyCount.value} of ${rows.value.length} presets are ready to send.`
})

function deviceName(row: PresetRow): string {
  return rules.value?.devices.find(device => device.id === row.draft?.device)?.name ?? ''
}

function fieldFaults(index: number, field: PresetTextField): PresetFault[] {
  return (faults.value[index] ?? []).filter(fault => fault.field === field)
}

function fileFaults(index: number): PresetFault[] {
  const texts = ['name', 'author', 'artist', 'description', 'tags']
  return (faults.value[index] ?? []).filter(fault => !texts.includes(fault.field))
}

/** Shown after a try to send, until the contact is right. */
const contactFaults = computed(() => {
  const fault = contactError(contactChoice.value, contactValue.value)
  return fieldErrors.value['contact.value'] && fault ? [fault] : []
})

const FIELD_LABELS: Record<string, string> = {
  name: 'name', author: 'author', artist: 'artist name', description: 'description', tags: 'tags',
}

/** What a closed row says: which of its fields need the sender. */
function rowState(index: number): string {
  const fields = [...new Set((faults.value[index] ?? []).map(fault => FIELD_LABELS[fault.field]).filter(Boolean))]
  if (fields.length) return `Please check: ${fields.join(', ')}`
  return faults.value[index]?.length ? 'This preset needs a change' : 'Ready to send'
}

async function loadRules() {
  rulesState.value = 'loading'
  try {
    rules.value = await loadPresetRules(`${base}preset-rules.json`)
    rulesState.value = 'ready'
  } catch (cause) {
    rulesState.value = cause instanceof RulesNotPublished ? 'closed' : 'failed'
    if (rulesState.value === 'failed') console.error(cause)
  }
}

async function handleFiles(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files ? Array.from(input.files) : []
  if (!rules.value || !files.length || reading.value) return
  reading.value = true
  try {
    const added = await readChosenFiles(files, rules.value.maxFiles - rows.value.length, rules.value)
    for (const row of added.rows) {
      if (row.draft && !row.draft.author) row.draft.author = sharedAuthor.value
      if (row.draft && !row.draft.artist) row.draft.artist = sharedArtist.value
    }
    rows.value.push(...added.rows)
    notices.value = added.notices
    // The first preset opens by itself, so that a sender sees what can be filled in.
    const first = added.rows.find(row => row.draft)
    if (first && !open.value.size) open.value.add(first.key)
    delete fieldErrors.value.presets
  } finally {
    reading.value = false
    // The same file can then be chosen again after it was removed or saved anew.
    input.value = ''
  }
}

/** Gives every preset the author typed for all, except those that have one of their own. */
function shareText(field: 'author' | 'artist', value: string) {
  const shared = field === 'author' ? sharedAuthor : sharedArtist
  errorMessage.value = ''
  for (const row of rows.value) {
    if (row.draft && (!row.draft[field] || row.draft[field] === shared.value)) {
      row.draft[field] = value
      row.serverFaults = []
    }
  }
  shared.value = value
}

function edit(row: PresetRow, field: PresetTextField, value: string) {
  if (!row.draft) return
  row.serverFaults = []
  errorMessage.value = ''
  if (field === 'tags') {
    row.tagText = value
    row.draft.tags = splitTags(value)
  } else {
    // A preset's texts are one line each.
    row.draft[field] = value.replace(/\s*[\r\n]+\s*/g, ' ')
  }
}

function rowHasHidden(row: PresetRow): boolean {
  return !!row.draft && [row.draft.name, row.draft.author, row.draft.artist, row.draft.description, ...row.draft.tags].some(hasHidden)
}

function cleanRow(row: PresetRow) {
  if (!row.draft) return
  for (const field of ['name', 'author', 'artist', 'description'] as const) edit(row, field, withoutHidden(row.draft[field]))
  edit(row, 'tags', withoutHidden(row.tagText))
}

async function removeRow(index: number) {
  const [row] = rows.value.splice(index, 1)
  errorMessage.value = ''
  if (row) open.value.delete(row.key)
  await nextTick()
  // The button that had the focus is gone: the next one takes it, or the file field.
  const buttons = formElement.value?.querySelectorAll<HTMLElement>('[data-remove]') ?? []
  const next = buttons[Math.min(index, buttons.length - 1)] ?? formElement.value?.querySelector<HTMLElement>('#preset-files')
  next?.focus()
}

function toggle(key: number) {
  if (!open.value.delete(key)) open.value.add(key)
}

async function showErrors(message: string) {
  errorMessage.value = message
  rows.value.forEach((row, index) => {
    if (row.draft && faults.value[index]?.length) open.value.add(row.key)
  })
  await nextTick()
  formElement.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-faulty] button')?.focus()
}

async function handleSubmit() {
  if (submitting.value || reading.value || !rules.value) return
  errorMessage.value = ''
  const errors: Record<string, string[]> = {}
  if (!rows.value.length) errors.presets = ['Please choose at least one preset.']
  if (!agreed.value) errors.cc0 = ['Suhina can only add presets that are released under CC0 1.0.']
  const contactFault = contactError(contactChoice.value, contactValue.value)
  if (contactFault) errors['contact.value'] = [contactFault]
  if (!turnstileToken.value) errors.turnstileToken = ['Please complete the verification check before sending.']
  fieldErrors.value = errors
  if (Object.keys(errors).length || readyCount.value < rows.value.length) {
    await showErrors('Something is missing or needs a change. Please look at the notes beside the presets and fields.')
    return
  }

  const form = new FormData()
  form.set('payload', JSON.stringify({
    turnstileToken: turnstileToken.value,
    cc0: true,
    contact: { kind: contactChoice.value, value: contactValue.value.trim() },
  }))
  presetTexts(rows.value).forEach((text, index) => {
    form.append('presets', new Blob([text], { type: 'application/json' }), `${index + 1}.json`)
  })

  let problem = ''
  submitting.value = true
  try {
    const response = await fetch(apiUrl, { method: 'POST', body: form })
    const answer: unknown = await response.json().catch(() => null)
    const id = answer && typeof answer === 'object' && 'id' in answer ? answer.id : null
    if (response.status === 201 && typeof id === 'string' && id) {
      submittedId.value = id
      await nextTick()
      doneHeading.value?.focus()
      return
    }
    const refused = presetSubmitError(response.status, answer)
    rows.value.forEach((row, index) => {
      row.serverFaults = refused.presets.get(index) ?? []
    })
    fieldErrors.value = refused.fields
    problem = refused.message
  } catch {
    problem = 'The presets could not be sent. Please check your connection and try again.'
  } finally {
    submitting.value = false
    // A verification is good for one try, whatever came of it.
    if (!submittedId.value) turnstile.renew()
  }
  // Only now: a field that is still locked cannot take the focus.
  if (problem) await showErrors(problem)
}

function resetForm() {
  submittedId.value = null
  rows.value = []
  notices.value = []
  open.value.clear()
  agreed.value = false
  errorMessage.value = ''
  fieldErrors.value = {}
}

onMounted(() => {
  void loadRules()
  if (turnstileSiteKey) loadTurnstileScript(mountTurnstile)
})
onUnmounted(() => turnstile.showIn(null))
</script>

<template>
  <section class="report-page">
    <header class="report-header">
      <h1>Send your presets</h1>
      <p class="lead">
        Made a sound you like with one of Suhina's effects or instruments? Send it here, and it
        can become one of the presets that come with Suhina. You don't need an account.
      </p>
      <p class="privacy-notice">
        A maintainer listens to every preset before it is added. Approved presets become public,
        together with the names and descriptions you give them here.
      </p>
    </header>

    <div
      v-if="submittedId"
      class="success-card"
      role="status"
    >
      <h2
        ref="doneHeading"
        tabindex="-1"
      >
        Thank you, your presets arrived
      </h2>
      <p>
        A maintainer will listen to them before they are added to Suhina. Keep the reference ID if
        you want to ask about them later.
      </p>
      <p class="report-id-row">
        Reference ID: <code>{{ submittedId }}</code>
      </p>
      <button
        type="button"
        class="btn-secondary"
        @click="resetForm"
      >
        Send more
      </button>
    </div>

    <div
      v-else-if="rulesState === 'closed'"
      class="success-card"
    >
      <h2>This form is not open yet</h2>
      <p>
        Until it is, you can offer presets on
        <a
          href="https://discord.gg/rgwp4DDNsU"
          target="_blank"
          rel="noreferrer"
          class="link"
        >Discord</a>.
      </p>
    </div>

    <form
      v-else
      ref="formElement"
      class="report-form"
      novalidate
      @submit.prevent="handleSubmit"
    >
      <div
        v-if="errorMessage"
        class="form-error"
        role="alert"
      >
        {{ errorMessage }}
      </div>

      <!-- Locked while the presets are on their way: a change made then would not be sent. -->
      <fieldset
        class="form-body"
        :disabled="submitting"
      >
        <fieldset class="contact-fieldset">
          <legend>Your presets <span aria-hidden="true">*</span></legend>
          <p
            id="preset-files-help"
            class="contact-help"
          >
            In Suhina, choose <strong>Save as preset…</strong> in a device's menu. The file goes to
            your <code>Documents/Suhina/Presets</code> folder. Choose up to
            {{ rules?.maxFiles ?? 20 }} preset files here, or a zip file with presets in it.
          </p>
          <input
            id="preset-files"
            class="sr-only"
            type="file"
            multiple
            aria-describedby="preset-files-help"
            :aria-invalid="fieldErrors.presets ? 'true' : undefined"
            :disabled="rulesState !== 'ready' || reading"
            @change="handleFiles"
          >
          <label
            for="preset-files"
            class="btn-secondary file-button"
          >{{ rows.length ? 'Add more files' : 'Choose files' }}</label>
          <div
            v-if="rulesState === 'failed'"
            class="field-error"
            role="alert"
          >
            The list of Suhina's devices could not be loaded, so presets cannot be checked.
            <button
              type="button"
              class="btn-link"
              @click="loadRules"
            >
              Try again
            </button>
          </div>
          <p
            v-for="message in fieldErrors.presets ?? []"
            :key="message"
            class="field-error"
          >
            {{ message }}
          </p>
          <div role="status">
            <p
              v-for="notice in notices"
              :key="notice.fileName + notice.message"
              :class="notice.refused ? 'field-error' : 'contact-help'"
            >
              <strong v-if="notice.fileName">{{ notice.fileName }}: </strong>{{ notice.message }}
            </p>
            <p
              v-if="summary"
              class="contact-help"
            >
              {{ summary }}
            </p>
          </div>
        </fieldset>

        <fieldset
          v-if="rows.length > 1"
          class="contact-fieldset"
        >
          <legend>For all presets</legend>
          <p class="contact-help">
            What you write here goes to every preset. You can still change one by itself below.
          </p>
          <div class="row-names">
            <div class="field">
              <label for="shared-author">Author</label>
              <input
                id="shared-author"
                type="text"
                autocomplete="off"
                :value="sharedAuthor"
                :maxlength="rules?.text.author"
                @input="shareText('author', ($event.target as HTMLInputElement).value)"
              >
            </div>
            <div class="field">
              <label for="shared-artist">Artist name (optional)</label>
              <input
                id="shared-artist"
                type="text"
                autocomplete="off"
                :value="sharedArtist"
                :maxlength="rules?.text.artist"
                @input="shareText('artist', ($event.target as HTMLInputElement).value)"
              >
            </div>
          </div>
        </fieldset>

        <ul
          v-if="rows.length"
          class="preset-list"
          aria-label="Chosen presets"
        >
          <li
            v-for="(row, index) in rows"
            :key="row.key"
            class="preset-row"
            :data-faulty="fileFaults(index).length ? '' : undefined"
          >
            <div class="preset-head">
              <div class="preset-title">
                <strong>{{ row.draft?.name.trim() || row.fileName }}</strong>
                <span
                  v-if="row.draft"
                  class="contact-help"
                >{{ deviceName(row) }}</span>
                <span
                  v-if="row.draft"
                  :class="faults[index]?.length ? 'field-error' : 'contact-help'"
                >{{ rowState(index) }}</span>
              </div>
              <div class="preset-actions">
                <button
                  v-if="row.draft"
                  type="button"
                  class="btn-link"
                  :aria-expanded="open.has(row.key)"
                  :aria-controls="`preset-${row.key}`"
                  @click="toggle(row.key)"
                >
                  {{ open.has(row.key) ? 'Close' : 'Edit details' }}<span class="sr-only"> of {{ row.draft.name || row.fileName }}</span>
                </button>
                <button
                  type="button"
                  class="btn-link"
                  data-remove
                  @click="removeRow(index)"
                >
                  Remove<span class="sr-only"> {{ row.draft?.name || row.fileName }}</span>
                </button>
              </div>
            </div>

            <p
              v-for="fault in fileFaults(index)"
              :key="fault.message"
              class="field-error"
            >
              {{ fault.message }}
            </p>

            <div
              v-if="row.draft && rules && open.has(row.key)"
              :id="`preset-${row.key}`"
              class="preset-fields"
            >
              <div
                v-for="field in (['name', 'author', 'artist', 'description', 'tags'] as const)"
                :key="field"
                class="field"
                :class="{ wide: field === 'name' || field === 'description' || field === 'tags' }"
              >
                <label :for="`preset-${row.key}-${field}`">
                  <template v-if="field === 'name'">Name <span aria-hidden="true">*</span></template>
                  <template v-else-if="field === 'author'">Author <span aria-hidden="true">*</span></template>
                  <template v-else-if="field === 'artist'">Artist name (optional)</template>
                  <template v-else-if="field === 'description'">Description (optional)</template>
                  <template v-else>Tags, with commas between them <span aria-hidden="true">*</span></template>
                </label>
                <textarea
                  v-if="field === 'description'"
                  :id="`preset-${row.key}-${field}`"
                  rows="2"
                  :value="row.draft.description"
                  :maxlength="rules.text.description"
                  placeholder="What it is for, and what to play through it"
                  :aria-invalid="fieldFaults(index, field).length ? 'true' : undefined"
                  :aria-describedby="`preset-${row.key}-${field}-note`"
                  @input="edit(row, field, ($event.target as HTMLTextAreaElement).value)"
                />
                <input
                  v-else
                  :id="`preset-${row.key}-${field}`"
                  type="text"
                  autocomplete="off"
                  :required="field !== 'artist'"
                  :value="field === 'tags' ? row.tagText : row.draft[field]"
                  :placeholder="field === 'tags' ? 'warm, pad, slow' : undefined"
                  :aria-invalid="fieldFaults(index, field).length ? 'true' : undefined"
                  :aria-describedby="`preset-${row.key}-${field}-note`"
                  @input="edit(row, field, ($event.target as HTMLInputElement).value)"
                >
                <div :id="`preset-${row.key}-${field}-note`">
                  <p
                    v-if="field === 'artist'"
                    class="contact-help"
                  >
                    Shown in Suhina in place of the author.
                  </p>
                  <p
                    v-for="fault in fieldFaults(index, field)"
                    :key="fault.message"
                    class="field-error"
                  >
                    {{ fault.message }}
                  </p>
                </div>
              </div>
              <button
                v-if="rowHasHidden(row)"
                type="button"
                class="btn-link wide"
                @click="cleanRow(row)"
              >
                Take the unseen characters out
              </button>
            </div>
          </li>
        </ul>

        <ContactFields
          v-model:choice="contactChoice"
          v-model:value="contactValue"
          id-prefix="preset"
          required
          :errors="contactFaults"
        >
          A maintainer may need to ask you about a preset before it is added. Only maintainers see
          this. It is never published and is deleted once your presets are approved or rejected.
        </ContactFields>

        <fieldset class="contact-fieldset">
          <legend>License <span aria-hidden="true">*</span></legend>
          <p class="contact-help">
            Presets that come with Suhina are free for everyone to use, change and share, with no
            conditions. Please send only presets you made yourself, and describe them in your own
            words without the names of commercial products.
          </p>
          <label class="radio-option agree">
            <input
              v-model="agreed"
              type="checkbox"
              required
              :aria-invalid="fieldErrors.cc0 && !agreed ? 'true' : undefined"
              aria-describedby="preset-cc0-note"
              @change="errorMessage = ''"
            >
            <span>
              I made these presets, and I release them under
              <a
                href="https://creativecommons.org/publicdomain/zero/1.0/"
                target="_blank"
                rel="noreferrer"
                class="link"
              >CC0 1.0</a>.
            </span>
          </label>
          <div id="preset-cc0-note">
            <template v-if="!agreed">
              <p
                v-for="message in fieldErrors.cc0 ?? []"
                :key="message"
                class="field-error"
              >
                {{ message }}
              </p>
            </template>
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
          <template v-if="!turnstileToken">
            <p
              v-for="message in fieldErrors.turnstileToken ?? []"
              :key="message"
              class="field-error"
            >
              {{ message }}
            </p>
          </template>
        </div>

        <div class="submit-row">
          <button
            type="submit"
            class="btn-submit"
            :disabled="submitting || reading || rulesState !== 'ready'"
          >
            {{ submitting ? 'Sending…' : rows.length > 1 ? `Send ${rows.length} presets` : 'Send preset' }}
          </button>
        </div>
      </fieldset>
    </form>
  </section>
</template>

<style scoped src="../styles/form.css"></style>
<style scoped>
/* A long file name must wrap inside the page's margins, not widen the form. */
.report-form {
  grid-template-columns: minmax(0, 1fr);
}

fieldset {
  min-width: 0;
}

.form-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  margin: 0;
  padding: 0;
  border: 0;
}

.form-body:disabled {
  opacity: 0.6;
}

/* The whole form is already lighter: the buttons need no lightening of their own. */
.form-body:disabled button,
.form-body:disabled .file-button {
  opacity: 1;
}

.field {
  align-content: start;
}

.preset-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}

.preset-row {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.preset-row p,
.preset-title span {
  overflow-wrap: anywhere;
}

.preset-head {
  display: flex;
  justify-content: space-between;
  align-items: start;
  gap: 8px 24px;
}

.preset-title {
  display: grid;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.preset-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: end;
  gap: 4px 16px;
  flex-shrink: 0;
  font-size: 14px;
}

.preset-actions .btn-link {
  padding: 4px 0;
}

.preset-fields,
.row-names {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.wide {
  grid-column: 1 / -1;
}

.btn-link.wide {
  justify-self: start;
  padding: 0;
}

.field input[aria-invalid],
.field textarea[aria-invalid] {
  border-color: #b91c1c;
}

.agree {
  align-items: baseline;
}

#preset-files:disabled + .file-button {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-link:focus-visible,
#preset-files:focus-visible + .file-button,
input[type='checkbox']:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

h2:focus {
  outline: none;
}

@media (max-width: 640px) {
  .preset-fields,
  .row-names {
    grid-template-columns: 1fr;
  }

  .preset-head {
    display: grid;
  }

  .preset-actions {
    justify-content: start;
  }

  .preset-actions .btn-link {
    padding: 8px 0;
  }
}
</style>
