<script setup>
const props = defineProps({
  question: { type: Object, required: true },
  modelValue: { type: Array, required: true },
  locked: Boolean,
});
const emit = defineEmits(['update:modelValue']);

function select(index) {
  const existing = props.modelValue.includes(index);
  if (existing) emit('update:modelValue', props.modelValue.filter((value) => value !== index));
  else emit('update:modelValue', props.question.kind === 'multiple' ? [...props.modelValue, index] : [index]);
}

function move(event, index) {
  if (props.question.kind === 'multiple') return;
  const steps = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };
  const step = steps[event.key];
  if (!step) return;
  event.preventDefault();
  const count = props.question.choices.length;
  const next = (index + step + count) % count;
  emit('update:modelValue', [next]);
  event.currentTarget.parentElement.children[next].focus();
}
</script>

<template>
  <div class="choice-set" :role="question.kind === 'multiple' ? 'group' : 'radiogroup'" aria-label="答题选项">
    <button v-for="(choice, index) in question.choices" :key="index" type="button" class="choice"
      :role="question.kind === 'multiple' ? 'checkbox' : 'radio'" :aria-checked="modelValue.includes(index)"
      :tabindex="question.kind === 'multiple' || (modelValue.length ? modelValue.includes(index) : index === 0) ? 0 : -1"
      :disabled="locked" @click="select(index)" @keydown="move($event, index)">
      <span>{{ String.fromCharCode(65 + index) }}</span>{{ choice }}
    </button>
  </div>
  <button v-if="!locked && modelValue.length" type="button" class="text-button" @click="emit('update:modelValue', [])">清除作答</button>
</template>
