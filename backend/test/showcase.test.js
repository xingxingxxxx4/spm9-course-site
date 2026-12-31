import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { seed } from '../src/init.js';
import { enrichTestCourse } from '../test-tools/course-fixtures.js';
import { seedShowcase } from '../src/showcase.js';
import { createApp } from '../src/app.js';
import { once } from 'node:events';

test('单场考试统计按计分规则汇总，区分缺考、待批阅和真实零分', async (t) => {
  const db=openDatabase(':memory:'); await seed(db); await enrichTestCourse(db); seedShowcase(db);
  const server=createApp(db).listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{await new Promise((resolve)=>server.close(resolve));db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api';
  const login=await fetch(base+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'teacher',password:'12345678'})});
  const cookie=login.headers.get('set-cookie').split(';')[0];
  async function read(id){const res=await fetch(base+'/courses/1/learning/exams/'+id+'/statistics',{headers:{Cookie:cookie}});assert.equal(res.status,200);return res.json();}
  const exams=db.prepare('SELECT id FROM exams ORDER BY id').all();
  const first=await read(exams[0].id);
  assert.equal(first.summary.submitted,8);assert.equal(first.summary.missing,12);assert.equal(first.summary.attempts,9);
  assert.equal(first.summary.highest,100);assert.equal(first.distribution.reduce((sum,b)=>sum+b.count,0),8);
  assert.equal(first.students.find((row)=>row.username==='student01').score,100);
  const mixed=await read(exams[1].id);assert.equal(mixed.summary.pending,2);assert.equal(mixed.summary.graded,6);
  const empty=await read(exams[4].id);assert.equal(empty.summary.highest,null);assert.equal(empty.summary.lowest,null);assert.equal(empty.summary.average,null);
  db.prepare('UPDATE attempts SET score=0 WHERE exam_id=?').run(exams[0].id);
  const zero=await read(exams[0].id);assert.equal(zero.summary.lowest,0);assert.equal(zero.summary.average,0);assert.equal(zero.distribution[0].count,8);
  const denied=await fetch(base+'/courses/1/learning/exams/'+exams[0].id+'/statistics');assert.equal(denied.status,401);
});

test('教学活动样例覆盖状态、成绩与错题，重复导入不覆盖现有数据', async () => {
  const db=openDatabase(':memory:');
  try {
    await seed(db); await enrichTestCourse(db);
    const hash=db.prepare("SELECT password_hash FROM users WHERE username='student01'").get().password_hash;
    const result=seedShowcase(db);
    assert.equal(result.assignments,6); assert.equal(result.exams,5); assert.equal(result.questions,32);
    assert.equal(db.prepare('SELECT count(*) AS n FROM assignment_submissions').get().n,30);
    assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n,33);
    assert.equal(db.prepare('SELECT count(*) AS n FROM attempts WHERE score IS NULL').get().n,4);
    assert.equal(db.prepare('SELECT count(*) AS n FROM mistakes WHERE streak=2').get().n,1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM assignment_submissions WHERE return_until IS NOT NULL').get().n,1);
    for(const row of db.prepare('SELECT sum(points) AS points FROM exam_items GROUP BY exam_id').all()) assert.equal(row.points,10000);
    assert.equal(seedShowcase(db).imported,false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM attempts').get().n,33);
    assert.equal(db.prepare("SELECT password_hash FROM users WHERE username='student01'").get().password_hash,hash);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally { db.close(); }
});

test('待办仅保留未完成且未截止的作业和考试，包括待补交但排除重考和成绩通知', async (t) => {
  const db=openDatabase(':memory:'); await seed(db); await enrichTestCourse(db); seedShowcase(db);
  const now=Date.now();
  db.prepare("UPDATE assignments SET deadline=? WHERE state='published'").run(now+86400000);
  db.prepare('UPDATE exams SET starts_at=NULL,ends_at=?').run(now+86400000);
  const server=createApp(db).listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api';
  async function read(username){const login=await fetch(base+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:'123456'})});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];const res=await fetch(base+'/courses/1/learning/todos',{headers:{Cookie:cookie}});assert.equal(res.status,200);return (await res.json()).todos;}
  const todos=await read('student01');
  const user=db.prepare("SELECT id FROM users WHERE username='student01'").get().id;
  assert.ok(todos.some(row=>row.label==='退回修改'));
  assert.ok(todos.every(row=>row.due>now));
  assert.ok(todos.every(row=>!row.label.includes('成绩')));
  for(const row of todos){if(row.section==='exams')assert.equal(db.prepare('SELECT count(*) AS n FROM attempts WHERE exam_id=? AND user_id=?').get(row.id,user).n,0);else{const sub=db.prepare('SELECT return_until FROM assignment_submissions WHERE assignment_id=? AND user_id=?').get(row.id,user);assert.ok(!sub || sub.return_until>now);}}
  const untouched=await read('student20');
  assert.equal(untouched.filter(row=>row.section==='exams').length,5);
  assert.equal(untouched.filter(row=>row.section==='assignments').length,5);
  db.prepare('UPDATE assignments SET deadline=?').run(now-1000);
  db.prepare('UPDATE assignment_submissions SET return_until=NULL').run();
  db.prepare('UPDATE exams SET ends_at=?').run(now-1000);
  assert.deepEqual(await read('student20'),[]);
  assert.deepEqual(await read('student01'),[]);
});
