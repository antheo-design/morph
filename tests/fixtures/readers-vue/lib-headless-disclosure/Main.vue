<script setup lang="ts">
import { ref } from 'vue'
import Disclosure from './Disclosure.vue'
import DisclosureButton from './DisclosureButton.vue'
import DisclosurePanel from './DisclosurePanel.vue'
const log = ref<string[]>([])
</script>

<template>
  <div>
    <Disclosure v-slot="{ open, close }" default-open>
      <DisclosureButton class="q" @click="log.push('one')">First {{ open ? '-' : '+' }}</DisclosureButton>
      <DisclosurePanel v-slot="{ id }">answer {{ id ? 'with id' : '' }} <button @click="close()">close</button></DisclosurePanel>
    </Disclosure>
    <Disclosure as="section">
      <DisclosureButton as="a">Second</DisclosureButton>
      <DisclosurePanel static>always there</DisclosurePanel>
    </Disclosure>
    <p>{{ log.length }}</p>
  </div>
</template>
