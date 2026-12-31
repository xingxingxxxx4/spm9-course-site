import { pathToFileURL } from 'node:url';
import { openDatabase, databasePath, migrate, transaction } from './db.js';
import { lessons, lessonQuestions, homework } from './course-pack-data.js';
const PACK = 'teaching-showcase-v1';
const DAY = 86400000;
const key = (group, index) => `d3510000-${String(group).padStart(4,'0')}-4000-8000-${String(index).padStart(12,'0')}`;
export function seedShowcase(db, now = Date.now()) {
  if (process.env.NODE_ENV === 'production') throw new Error('样例活动只可导入本地环境。');
  migrate(db);
  const prior = db.prepare('SELECT summary FROM content_imports WHERE course_id=1 AND pack=?').get(PACK);
  if (prior) return { ...JSON.parse(prior.summary), imported: false };
  const students = db.prepare("SELECT u.id,u.username FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.course_id=1 AND m.active=1 AND u.username GLOB 'student0[1-8]' ORDER BY u.username").all();
  if (students.length !== 8) throw new Error('需要先准备student01–student08课程账号。');
  const chapters = db.prepare('SELECT id,title FROM chapters WHERE course_id=1 ORDER BY position,id').all();
  return transaction(db, () => {
    const assignments = [];
    const submissions = [
      '项目目标：在六周内交付课程学习网站。范围包含账号、课件、作业与测验，暂不实现付费功能。学生、教师和开发小组是主要干系人。采用三个增量：账号与章节、作业闭环、测验与错题。每个增量由教师按流程验收。',
      '用户故事：学生提交作业后能查看提交时间；教师可以评分并给出评语。WBS工作包：作业重交，负责人为接口开发成员，交付接口、页面与测试记录；截止前未批改允许重交，已批改应拒绝。错题掌握工作包需验证连续两次正确后掌握、答错后回退。',
      '需求分析2人天、账号3人天、章节4人天、作业6人天、考试8人天、联调3人天，共26人天。单价500元/人天，直接人工13000元。A需求2天；B接口4天、C界面3天依赖A；D联调2天依赖B和C。关键路径A-B-D为8天，C有1天时差。',
      '质量场景：学生不能查看其他学生提交；同一交卷请求不得重复计分；截止后使用服务器保存的答案。发布前记录代码版本、锁文件和迁移版本。先备份数据库，再构建部署；恢复到新文件并核对账号、附件和成绩后切换。',
      '责任矩阵包含需求确认、接口开发、界面开发和验收。风险包括需求变化、依赖下载失败、成员缺席、数据损坏与接口延误。高优先级风险设定负责人和触发条件。外购服务需明确计费上限、交付标准、数据导出与故障责任。',
      'PV=12000元，EV=9600元，AC=11000元。CV=-1400元，SV=-2400元，CPI=0.873，SPI=0.8。成本效率低于计划，按预算价值衡量进度落后。先核查返工和关键路径阻塞，由模块负责人两天内提交纠偏安排，下周用相同统计口径复查。',
    ];
    homework.slice(0,6).forEach(([title, ,task,rubric], a) => {
      const state = a === 4 ? 'draft' : 'published';
      const deadline = a === 2 ? now - DAY : now + (a + 3) * DAY;
      const {id} = db.prepare('INSERT INTO assignments(course_id,title,instructions,deadline,max_score,request_key,state,grades_open) VALUES (1,?,?,?,100,?,?,?) RETURNING id')
        .get(title, `任务要求\n${task}\n\n评分标准\n${rubric}\n\n提交要求\n写出分析依据、计算过程和责任分工，可附PDF、DOC、DOCX或TXT。`, deadline, key(1,a+1), state, a === 3 ? 0 : 1);
      assignments.push(id);
      if (state === 'draft') return;
      students.forEach((student,s) => {
        if ((a + s) % 4 === 3) return;
        const graded = (s + a) % 3 === 0;
        const returned = a === 1 && s === 0;
        const body = submissions[a] + (s % 3 === 1 ? '\n待补充：进一步核对估算依据与边界测试。' : '\n补充：保留验收记录与版本，便于后续追踪。');
        db.prepare(`INSERT INTO assignment_submissions(assignment_id,user_id,body,filename,extension,attachment,submitted_at,score,feedback,graded_at,return_until,revision)
          VALUES (?,?,?,?,'txt',?,?,?,?,?,?,?)`).run(id,student.id,body,student.username+'-作业.txt',Buffer.from(body),now-3*DAY+s*60000,
            graded ? 78+s*2 : null, graded ? '主要结论正确。请进一步补充可核验的验收标准、计算依据和职责分工。' : null,
            graded ? now-2*DAY : null, returned ? now+2*DAY : null, returned ? 2 : 1);
      });
    });
    let serial=0;
    function fromLesson(index, short = true) {
      return lessonQuestions(lessons[index]).filter((q) => short || q.kind !== 'short').map((q) => ({...q,chapter_id:chapters[index]?.id ?? null,chapter_title:chapters[index]?.title ?? null}));
    }
    const fill = {kind:'fill',difficulty:'medium',prompt:'项目检查日PV=12000元、EV=9600元、AC=11000元，成本偏差CV为____元，进度绩效指数SPI为____。',choices:['第1空','第2空'],answer:[['-1400','－1400'],['0.8','0.80']],explanation:'CV=EV-AC=9600-11000=-1400元；SPI=EV/PV=9600/12000=0.8。',chapter_id:chapters[13]?.id ?? null,chapter_title:chapters[13]?.title ?? null};
    const configs = [
      ['项目启动与生存期测验', [0,1,2].flatMap((i)=>fromLesson(i,false)), 'practice', null,null],
      ['需求管理与WBS阶段测验', [3,4].flatMap((i)=>fromLesson(i)), 'practice', null,null],
      ['成本进度与挣值计算', [fromLesson(5,false)[0],fill,fromLesson(6)[3]],'practice',null,null],
      ['质量与配置管理考试',[7,8].flatMap((i)=>fromLesson(i,false)),'formal',now-5*DAY,now-DAY],
      ['团队与风险管理考试',[9,10].flatMap((i)=>fromLesson(i,false)),'formal',now+DAY,now+DAY+3600000],
    ];
    const exams=[];
    for (const [e,[title,questions,mode,start,end]] of configs.entries()) {
      const {id}=db.prepare(`INSERT INTO exams(course_id,title,published_at,request_key,allow_retake,score_rule,mode,starts_at,ends_at,duration_minutes,scores_open,answers_open,scores_opened_at)
        VALUES (1,?,?,?,?,'highest',?,?,?,?,?,?,?) RETURNING id`).get(title,now-7*DAY,key(2,e+1),mode==='practice'?1:0,mode,start,end,mode==='formal'?45:null,e===3?1:0,e===3?1:0,e===3?now-DAY:null);
      const weights=questions.map((_,i)=>Math.floor(10000/questions.length)+(i<10000%questions.length?1:0));
      questions.forEach((q,i)=>{
        const {id:qid}=db.prepare(`INSERT INTO questions(course_id,kind,difficulty,prompt,choices,answer,explanation,chapter_id,response_type,bank_visible,request_key)
          VALUES (1,?,?,?,?,?,?,?,?,0,?) RETURNING id`).get(q.kind==='fill'?'short':q.kind,q.difficulty,q.prompt,JSON.stringify(q.choices),JSON.stringify(q.answer),q.explanation,q.chapter_id,q.kind==='fill'?'fill':'standard',key(3,++serial));
        q.id=qid;
        db.prepare('INSERT INTO exam_items(exam_id,position,question_id,snapshot,points) VALUES (?,?,?,?,?)').run(id,i+1,qid,JSON.stringify(q),weights[i]);
      });
      exams.push(id);
      if (e===4) continue;
      function attempt(student,s,cycle=0,previous=0) {
        const answers=questions.map((q,i)=>q.kind==='short'?q.answer:q.kind==='fill'?(cycle?['-1400','0.8']:['-1400','0.6']):((s+i+e)%4===0 && !cycle?[]:q.answer));
        let objective=0; const errors=[]; const marks={}; let needsGrading=false;
        questions.forEach((q,i)=>{
          if(q.kind==='short'){needsGrading=true; marks[i+1]={score:Math.round(weights[i]*0.85)/100,feedback:'方法正确，建议补充假设和验收依据。'};return;}
          let earned=0;
          if(q.kind==='fill') { q.answer.forEach((alts,b)=>{if(alts.includes(answers[i][b]))earned+=Math.floor(weights[i]/q.answer.length)+(b<weights[i]%q.answer.length?1:0);}); }
          else if(JSON.stringify(answers[i])===JSON.stringify(q.answer)) earned=weights[i];
          objective+=earned; if(earned<weights[i])errors.push([q,answers[i]]);
        });
        const graded=!needsGrading || s%3!==2;
        const score=graded?Math.round((objective/100+Object.values(marks).reduce((sum,m)=>sum+m.score,0))*100)/100:null;
        const submitted=now-(e===3?2:3)*DAY+s*60000+cycle*3600000;
        db.prepare('INSERT OR IGNORE INTO exam_starts VALUES (?,?,?)').run(id,student.id,submitted-600000);
        const result=db.prepare(`INSERT INTO attempts(exam_id,user_id,submitted_at,score,objective_score,answers,marks,graded_at,request_key,previous_attempt_id)
          VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`).get(id,student.id,submitted,score,objective/100,JSON.stringify(answers),JSON.stringify(graded?marks:{}),graded?submitted+3600000:null,key(4,++serial),previous);
        for(const [q,answer] of errors) db.prepare(`INSERT INTO mistakes(course_id,user_id,question_id,snapshot,streak,updated_at,error_count,last_answer,last_attempt_id)
          VALUES (1,?,?,?,0,?,1,?,?) ON CONFLICT(course_id,user_id,question_id) DO UPDATE SET error_count=mistakes.error_count+1,last_attempt_id=excluded.last_attempt_id,last_answer=excluded.last_answer,streak=0,updated_at=excluded.updated_at`)
          .run(student.id,q.id,JSON.stringify(q),submitted,JSON.stringify(answer),result.id);
        return result.id;
      }
      students.forEach((student,s)=>{const first=attempt(student,s);if(e===0&&s===0)attempt(student,s,1,first);});
    }
    const mastered=db.prepare('SELECT id FROM mistakes WHERE user_id=? ORDER BY id LIMIT 1').get(students[1].id);
    if(mastered){for(let i=1;i<=2;i++)db.prepare('INSERT INTO mistake_practice VALUES (?,?,?)').run(mastered.id,key(5,i),JSON.stringify({correct:true,streak:i}));db.prepare('UPDATE mistakes SET streak=2 WHERE id=?').run(mastered.id);}
    const summary={assignments:assignments.length,exams:exams.length,questions:configs.reduce((n,c)=>n+c[1].length,0),students:students.length};
    db.prepare('INSERT INTO content_imports VALUES (1,?,?,?)').run(PACK,now,JSON.stringify(summary));
    return {...summary,imported:true};
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const db=openDatabase();try{console.log(seedShowcase(db));console.log(databasePath);}finally{db.close();}}
