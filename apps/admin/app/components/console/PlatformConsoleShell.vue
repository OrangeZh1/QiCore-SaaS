<script setup lang="ts">
import ConsoleFrame from './ConsoleFrame.vue'
import ConsoleSidebarLink from '@orangezh1/qisvc-console-ui/components/ConsoleSidebarLink'
import ConsoleErrorState from '@orangezh1/qisvc-console-ui/components/ConsoleErrorState'
import AreaSidebarGroup from './AreaSidebarGroup.vue'
import {platformLanding,consoleBreadcrumbs,filterConsoleItems,markConsoleItems,normalizeConsolePath,type ConsoleMenuGroup} from '../../utils/console-navigation'
import {platformConsole} from '../../config/console'
defineProps<{refreshing?:boolean}>()
const emit=defineEmits<{refresh:[]}>()
const {path:menuPath,target}=useConsoleNavigation(),auth=useApi(),route=useRoute()
const displayPath=computed(()=>target?.value?.error?menuPath.value:target?.value?.sourcePath||route.path)
const mapGroups=(groups:readonly ConsoleMenuGroup[])=>groups.map(group=>({...group,items:markConsoleItems(filterConsoleItems(group.items,auth.session.value),menuPath.value)})).filter(group=>group.items.length)
const menuLinks=computed(()=>filterConsoleItems(platformConsole.links,auth.session.value))
const menuGroups=computed(()=>mapGroups(platformConsole.groups))
const breadcrumbs=computed(()=>{
  if(normalizeConsolePath(displayPath.value)===platformConsole.home)return[{label:'工作台'}]
  const nested=consoleBreadcrumbs(menuGroups.value,displayPath.value)
  return[{label:auth.session.value?.permissions.includes('overview.read')?'工作台':'平台',to:auth.session.value?.permissions.includes('overview.read')?platformConsole.home:undefined},...(nested.length?nested:[{label:'个人资料'}])]
})
const {openGroups,toggleGroup}=useConsoleMenuExpansion('admin',menuGroups)
function refreshPage(){emit('refresh')}
</script>
<template>
  <ConsoleFrame v-if="auth.session.value" portal="admin" :brand-to="platformLanding(auth.session.value)" :breadcrumbs="breadcrumbs" :refreshing="refreshing" profile-to="/admin/profile" :fill="displayPath==='/admin/materials'" @refresh="refreshPage">
    <template #navigation="{collapsed}"><template v-for="item in menuLinks"><ConsoleSidebarLink v-if="'to' in item" :key="item.to" :label="item.label" :icon="item.icon" :to="item.to" :active="normalizeConsolePath(menuPath)===item.to" :collapsed="collapsed"/></template><template v-for="group in menuGroups" :key="group.key"><ConsoleSidebarLink v-if="group.to" :label="group.label" :icon="group.icon" :to="group.to" :active="normalizeConsolePath(menuPath)===group.to" :collapsed="collapsed"/><AreaSidebarGroup v-else :group-key="group.key" :label="group.label" :icon="group.icon" :items="group.items" :open-groups="openGroups" :collapsed="collapsed" @toggle="toggleGroup"/></template></template>
    <slot/>
  </ConsoleFrame>
  <div v-else class="mx-auto max-w-xl px-5 py-20">
    <ConsoleErrorState title="请重新登录" description="">
      <template #actions><UButton to="/admin/login" replace>返回登录页</UButton></template>
    </ConsoleErrorState>
  </div>
</template>
