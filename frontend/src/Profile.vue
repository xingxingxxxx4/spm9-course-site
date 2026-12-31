<script setup>
import { computed, reactive, ref } from 'vue';
import { api } from './api.js';

const props = defineProps({ user: { type: Object, required: true }, role: { type: String, required: true } });
const emit = defineEmits(['updated', 'expired']);
const name = ref(props.user.name);
const fileInput = ref(null);
const avatarFile = ref(null);
const password = reactive({ currentPassword: '', newPassword: '', confirm: '' });
const busy = ref('');
const feedback = reactive({});
const avatar = computed(() => props.user.avatarVersion && '/api/profile/avatar?v=' + props.user.avatarVersion);

async function perform(section, action, notice) {
  if (busy.value) return;
  busy.value = section;
  feedback[section] = null;
  try {
    await action();
    feedback[section] = { notice };
  } catch (error) {
    if (error.status === 401) emit('expired');
    else feedback[section] = { error: error.message };
  } finally {
    busy.value = '';
  }
}

function saveName() {
  return perform('name', async () => {
    const { user } = await api('/profile', { method: 'PATCH', body: { name: name.value } });
    name.value = user.name;
    emit('updated', user);
  }, '姓名已更新。');
}

function saveAvatar(remove = false) {
  return perform('avatar', async () => {
    let options = { method: 'DELETE' };
    if (!remove) {
      if (!avatarFile.value) throw new Error('请选择头像图片。');
      if (avatarFile.value.size > 2 * 1024 * 1024) throw new Error('头像不能超过 2 MB。');
      const body = new FormData();
      body.append('file', avatarFile.value);
      options = { method: 'PUT', body };
    }
    const { user } = await api('/profile/avatar', options);
    fileInput.value.value = '';
    avatarFile.value = null;
    emit('updated', user);
  }, remove ? '已恢复默认头像。' : '头像已更新。');
}

function savePassword() {
  return perform('password', async () => {
    const { currentPassword, newPassword, confirm } = password;
    if (newPassword !== confirm) throw new Error('两次输入的新密码不一致。');
    await api('/profile/password', { method: 'PUT', body: { currentPassword, newPassword } });
    Object.assign(password, { currentPassword: '', newPassword: '', confirm: '' });
  }, '密码已更新。其他设备需重新登录。');
}
</script>

<template>
  <div class="profile-page">
    <header class="page-head">
      <div><h1>个人资料</h1><p>管理显示姓名、头像和登录密码。</p></div>
    </header>
    <div class="profile-grid">
      <section class="profile-panel" aria-labelledby="profile-info">
        <h2 id="profile-info">基本信息</h2>
        <dl class="profile-account"><dt>登录账号</dt><dd>{{ user.username }}</dd><dt>账户角色</dt><dd>{{ role }}</dd></dl>
        <form @submit.prevent="saveName">
          <label>显示姓名<input v-model.trim="name" maxlength="40" required autocomplete="name"></label>
          <p v-if="feedback.name?.error" class="error" role="alert">{{ feedback.name.error }}</p>
          <p v-if="feedback.name?.notice" class="success" role="status">{{ feedback.name.notice }}</p>
          <button class="primary fit" :disabled="Boolean(busy) || name === user.name">{{ busy === 'name' ? '保存中…' : '保存姓名' }}</button>
        </form>
      </section>
      <section class="profile-panel" aria-labelledby="profile-avatar">
        <h2 id="profile-avatar">头像</h2>
        <div class="profile-avatar-preview">
          <span class="avatar profile-avatar" aria-hidden="true"><img v-if="avatar" :src="avatar" alt=""><span v-else>{{ user.name.slice(0, 1) }}</span></span>
          <p class="muted" id="avatar-help">支持 PNG、JPEG、WebP，最多 2 MB。</p>
        </div>
        <form @submit.prevent="saveAvatar()">
          <label>选择头像<input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp"
            aria-describedby="avatar-help" @change="avatarFile = $event.target.files[0] ?? null"></label>
          <p v-if="feedback.avatar?.error" class="error" role="alert">{{ feedback.avatar.error }}</p>
          <p v-if="feedback.avatar?.notice" class="success" role="status">{{ feedback.avatar.notice }}</p>
          <div class="button-row">
            <button class="primary" :disabled="Boolean(busy) || !avatarFile">{{ busy === 'avatar' ? '处理中…' : '上传头像' }}</button>
            <button v-if="avatar" type="button" class="outline" :disabled="Boolean(busy)" @click="saveAvatar(true)">移除头像</button>
          </div>
        </form>
      </section>
      <section class="profile-panel profile-password" aria-labelledby="profile-password">
        <h2 id="profile-password">修改密码</h2>
        <form @submit.prevent="savePassword">
          <label>原密码<input v-model="password.currentPassword" type="password" required minlength="6" maxlength="128" autocomplete="current-password"></label>
          <label>新密码<input v-model="password.newPassword" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="至少 8 个字符"></label>
          <label>确认新密码<input v-model="password.confirm" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label>
          <p v-if="feedback.password?.error" class="error" role="alert">{{ feedback.password.error }}</p>
          <p v-if="feedback.password?.notice" class="success" role="status">{{ feedback.password.notice }}</p>
          <button class="primary fit" :disabled="Boolean(busy)">{{ busy === 'password' ? '正在校验…' : '更新密码' }}</button>
        </form>
      </section>
    </div>
  </div>
</template>

<style scoped>
.profile-page { display: grid; gap: 22px; min-width: 0; }
.profile-page h1 { font: 700 clamp(1.75rem, 3vw, 2.6rem)/1.2 var(--display); }
.profile-page header p { margin-top: 7px; color: var(--muted); }
.profile-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.profile-panel { display: flex; flex-direction: column; gap: 16px; padding: clamp(17px, 3vw, 26px); border: 1px solid var(--line); border-radius: 10px; background: var(--paper); min-width: 0; }
.profile-panel h2 { font-size: 1.11rem; }
.profile-panel form { margin-top: auto; }
.profile-account { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px 16px; margin: 0; }
.profile-account dt { color: var(--muted); }
.profile-account dd { margin: 0; font-weight: 700; overflow-wrap: anywhere; }
.profile-avatar-preview { display: flex; align-items: center; gap: 13px; }
.avatar.profile-avatar { display: grid; width: 58px; height: 58px; font-size: 1.4rem; }
.profile-password { grid-column: 1 / -1; }
.profile-password form { max-width: 460px; }
.fit { justify-self: start; }
@media (max-width: 660px) { .profile-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
