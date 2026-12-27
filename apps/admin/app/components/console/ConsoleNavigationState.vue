<script setup lang="ts">
import ConsolePageHeading from '@orangezh1/qisvc-console-ui/components/ConsolePageHeading'
import ConsoleErrorState from '@orangezh1/qisvc-console-ui/components/ConsoleErrorState'
import {consoleTitle} from '../../utils/console-title'
const {target}=useConsoleNavigation(),context=useTenantContext()
const title=computed(()=>context.current.value?.site.consoleRoutes?.find(item=>item.path===target.value?.path)?.label||consoleTitle(target.value?.path||'','','').split(' · ')[0]||'正在打开页面')
</script>
<template>
 <section v-if="target?.error" class="console-navigation-state" aria-busy="false" :aria-label="title">
  <ConsolePageHeading :title="title"/>
  <ConsoleErrorState :title="target.error"><template #actions><UButton :to="target.fullPath" external>重新打开</UButton></template></ConsoleErrorState>
 </section>
 <div v-else-if="target" role="status" aria-busy="true" :aria-label="'正在加载'+title" class="console-navigation-state console-navigation-progress">
   <span class="sr-only">正在加载{{title}}</span>
   <div aria-hidden="true" class="console-navigation-bar"/>
 </div>

</template>
<style scoped>
.console-navigation-state{min-width:0;flex:1}
.console-navigation-progress{position:fixed;inset:0 0 auto;z-index:80;height:2px;overflow:hidden;pointer-events:none}
.console-navigation-bar{height:100%;background:var(--ui-primary);transform-origin:left;animation:console-progress 2s ease-out forwards}
@keyframes console-progress{from{transform:scaleX(.06)}to{transform:scaleX(.94)}}
@media(prefers-reduced-motion:reduce){.console-navigation-bar{animation:none}}
</style>
