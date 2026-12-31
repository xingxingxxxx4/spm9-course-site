<script setup>
import RefreshButton from './RefreshButton.vue';
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { formatTime, useLearning } from './useLearning.js';
import Feedback from './Feedback.vue';

const props = defineProps({ courseId: Number, teacher: Boolean, section: String, entry: Number });
const emit = defineEmits(['expired']);
const { pending, busy, error, notice, request, run, commit } = useLearning(props, emit);
const forum = computed(() => props.section === 'posts');
const rows = ref(null);
const creating = ref(false);
const next = ref(null);
const opened = ref(null);
const comments = ref([]);
const commentsNext = ref(null);
const message = ref('');
const draft = reactive({ title: '', body: '' });
const reply = ref(null);
const editor = ref(null);
const deleting = ref(null);
const discussion = computed(() => {
  const ids = new Set(comments.value.map((entry) => entry.id));
  const children = new Map();
  for (const entry of comments.value) {
    const parent = ids.has(entry.parent_id) ? entry.parent_id : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(entry);
  }
  const pendingEntries = (children.get(null) ?? []).map((entry) => ({ entry, depth: entry.parent_id ? 1 : 0 })).reverse();
  const ordered = [];
  while (pendingEntries.length) {
    const item = pendingEntries.pop();
    ordered.push(item);
    const replies = children.get(item.entry.id) ?? [];
    for (const entry of replies) pendingEntries.push({ entry, depth: item.depth + 1 });
  }
  return ordered;
});

async function load(append = false) {
  const result = await request('/' + props.section + (append ? '?before=' + next.value : ''));
  rows.value = append ? [...rows.value, ...result[props.section]] : result[props.section];
  next.value = result.next;
}
onMounted(() => run('load', async () => {
  if (forum.value || !props.entry) return load();
  rows.value = [(await request('/announcements/' + props.entry)).announcement];
  await markRead(rows.value[0]);
}));
async function markRead(item) {
  if (props.teacher || item.read) return;
  await request('/announcements/' + item.id + '/read', { method: 'PUT' });
  item.read = true;
}

function publish() {
  run('publish', async () => {
    await commit('/' + props.section, { ...draft });
    Object.assign(draft, { title: '', body: '' });
    await load();
    creating.value = false;
  }, forum.value ? '帖子已发布。' : '公告已发布。');
}

async function readComments(id, append = false) {
  const result = await request('/posts/' + id + '/comments' + (append ? '?before=' + commentsNext.value : ''));
  if (opened.value !== id) {
    message.value = '';
    reply.value = null;
    deleting.value = null;
  }
  opened.value = id;
  comments.value = append ? [...comments.value, ...result.comments] : result.comments;
  commentsNext.value = result.next;
  const row = rows.value.find((item) => item.id === id);
  if (row) row.comments = result.total;
}

function toggleComments(id) {
  if (opened.value === id) {
    opened.value = null;
    deleting.value = null;
    return;
  }
  run('load', () => readComments(id));
}

function like(item) {
  run('like', async () => {
    const liked = !item.liked;
    await request('/posts/' + item.id + '/like', { method: 'PUT', body: { liked } });
    item.liked = liked;
    item.likes += liked ? 1 : -1;
  });
}
async function chooseReply(entry) {
  reply.value = entry;
  await nextTick();
  document.getElementById('comment-composer')?.focus();
}

function comment(item) {
  const replying = reply.value;
  run('comment', async () => {
    await commit('/posts/' + item.id + '/comments', { body: message.value, parent_id: replying?.id ?? null });
    message.value = '';
    reply.value = null;
    await readComments(item.id);
  }, replying ? '回复已发布。' : '评论已发布。');
}

function editAnnouncement() {
  run('edit', async () => {
    const { id, title, body } = editor.value;
    await request('/announcements/' + id, { method: 'PUT', body: { title, body } });
    const announcement = rows.value.find((item) => item.id === id);
    if (announcement) Object.assign(announcement, { title, body });
    editor.value = null;
  }, '公告已更新。');
}

function remove(item, entry = null) {
  const label = entry ? '评论' : forum.value ? '帖子' : '公告';
  run('delete', async () => {
    const path = '/' + props.section + '/' + item.id + (entry ? '/comments/' + entry.id : '');
    await request(path, { method: 'DELETE' });
    deleting.value = null;
    if (entry) {
      if (reply.value?.id === entry.id) reply.value = null;
      await readComments(item.id);
    } else {
      rows.value = rows.value.filter((row) => row.id !== item.id);
      if (opened.value === item.id) opened.value = null;
    }
  }, label + '已删除。');
}
</script>

<template>
  <section class="module">
    <header class="section-heading"><h2>{{ forum ? '课程讨论' : '课程公告' }}</h2>
      <div class="button-row page-actions">
        <button v-if="forum || teacher" class="primary" :disabled="busy" :aria-expanded="creating" aria-controls="community-create" @click="creating = !creating">{{ forum ? '发起讨论' : '发布公告' }}</button>
        <RefreshButton :disabled="busy" @click="run('load', load)" label="刷新列表" />
      </div>
    </header>
    <Feedback v-bind="{ pending, error, notice }" />
    <section v-if="(forum || teacher) && creating" id="community-create" class="module-card create-panel">
      <header class="create-panel-heading"><h3>{{ forum ? '发起讨论' : '发布公告' }}</h3><button class="icon-close" :disabled="busy" :aria-label="forum ? '关闭讨论表单' : '关闭公告表单'" title="关闭" @click="creating = false">×</button></header>
      <form class="module-form" @submit.prevent="publish">
        <label>标题<input v-model.trim="draft.title" required maxlength="100"></label>
        <label>正文<textarea v-model.trim="draft.body" required rows="4" maxlength="3000"></textarea></label>
        <button class="primary" :disabled="busy">{{ forum ? '发布帖子' : '发布公告' }}</button>
      </form>
    </section>
    <p v-if="rows && !rows.length" class="empty">{{ forum ? '暂无讨论' : '暂无公告' }}</p>
    <article v-for="item in rows" :key="item.id" class="module-card module-copy">
      <h3>{{ item.title }}</h3>
      <button v-if="!forum && !teacher && !item.read" class="outline" :disabled="busy"
        @click="run('read', () => markRead(item))">标为已读</button>
      <p class="muted"><span v-if="forum">{{ item.name }}{{ item.role === 'teacher' ? '（教师）' : '' }} · </span>{{ formatTime(item.created_at) }}</p>
      <form v-if="editor?.id === item.id" class="module-form" @submit.prevent="editAnnouncement">
        <label>公告标题<input v-model.trim="editor.title" required maxlength="100"></label>
        <label>公告正文<textarea v-model.trim="editor.body" required rows="4" maxlength="3000"></textarea></label>
        <div class="button-row">
          <button class="primary" :disabled="busy">保存公告</button>
          <button class="text-button" type="button" :disabled="busy" @click="editor = null">取消编辑</button>
        </div>
      </form>
      <p v-else class="preserve">{{ item.body }}</p>
      <div v-if="!forum && teacher && editor?.id !== item.id" class="button-row">
        <button class="outline" :disabled="busy" @click="editor = {...item}; deleting = null">编辑公告</button>
        <button class="outline" :disabled="busy" @click="deleting = {item: item.id}">删除公告</button>
      </div>
      <template v-if="forum">
        <div class="button-row">
          <button class="outline" :aria-pressed="Boolean(item.liked)" :disabled="busy" @click="like(item)">{{ item.liked ? '取消点赞' : '点赞' }} · {{ item.likes }}</button>
          <button class="outline" :aria-expanded="opened === item.id" :disabled="busy"
            @click="toggleComments(item.id)">评论 · {{ item.comments }}</button>
          <button v-if="item.can_manage" class="outline" :disabled="busy" @click="deleting = {item: item.id}">删除帖子</button>
        </div>
        <div v-if="opened === item.id" class="comments">
          <p v-if="!comments.length" class="muted">暂无评论</p>
          <div v-for="{entry, depth} in discussion" :key="entry.id" class="comment" :style="{'--reply-indent': Math.min(depth, 3)}">
            <p class="muted">{{ entry.name }}{{ entry.role === 'teacher' ? '（教师）' : '' }} · {{ formatTime(entry.created_at) }}
              <span v-if="entry.reply_to"> · 回复 {{ entry.reply_to }}</span>
            </p>
            <p class="preserve">{{ entry.body }}</p>
            <div class="button-row">
              <button class="outline" :disabled="busy" @click="chooseReply(entry)">回复</button>
              <button v-if="entry.can_manage" class="outline" :disabled="busy"
                @click="deleting = {item: item.id, comment: entry.id}">删除评论</button>
            </div>
            <div v-if="deleting?.item === item.id && deleting.comment === entry.id" class="confirm-delete">
              <p>确定删除这条评论？</p>
              <div class="button-row">
                <button class="danger" :disabled="busy" @click="remove(item, entry)">确认删除评论</button>
                <button class="text-button" :disabled="busy" @click="deleting = null">取消</button>
              </div>
            </div>
          </div>
          <button v-if="commentsNext" class="outline" :disabled="busy" @click="run('load', () => readComments(item.id, true))">加载更多评论</button>
          <form @submit.prevent="comment(item)">
            <label for="comment-composer">{{ reply ? '回复 ' + reply.name : '发表评论' }}</label>
            <textarea id="comment-composer" v-model.trim="message" rows="2" maxlength="1500" required></textarea>
            <div class="button-row">
              <button class="primary" :disabled="busy">{{ reply ? '提交回复' : '提交评论' }}</button>
              <button v-if="reply" class="text-button" type="button" :disabled="busy" @click="reply = null">取消回复</button>
            </div>
          </form>
        </div>
      </template>
      <div v-if="deleting?.item === item.id && !deleting.comment" class="confirm-delete">
        <p>{{ forum ? '删除帖子会一并移除帖子下的评论和点赞。' : '确定删除这条公告？' }}</p>
        <div class="button-row">
          <button class="danger" :disabled="busy" @click="remove(item)">确认删除{{ forum ? '帖子' : '公告' }}</button>
          <button class="text-button" :disabled="busy" @click="deleting = null">取消</button>
        </div>
      </div>
    </article>
    <button v-if="next" class="outline" :disabled="busy" @click="run('load', () => load(true))">加载更多</button>
  </section>
</template>

<style scoped>
.comment {
  margin-inline-start: calc(var(--reply-indent) * clamp(0.55rem, 2vw, 1.2rem));
}
.comment > p {
  margin-block-end: 0.35rem;
}
.confirm-delete {
  border-inline-start: 2px solid currentColor;
  padding-inline-start: 0.65rem;
  margin-block-start: 0.45rem;
}
.confirm-delete p {
  margin-block-end: 0.45rem;
}
</style>
