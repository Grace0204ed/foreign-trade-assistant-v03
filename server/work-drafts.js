// Recovery snapshots are separate from business records and survive server-port changes.
module.exports = function installWorkDrafts(app, db) {
  db.exec(`CREATE TABLE IF NOT EXISTS work_drafts (
    owner TEXT NOT NULL, task_key TEXT NOT NULL, payload TEXT NOT NULL,
    saved_at TEXT NOT NULL, PRIMARY KEY(owner, task_key));
    CREATE TABLE IF NOT EXISTS work_draft_deletions (
    owner TEXT NOT NULL, task_key TEXT NOT NULL, deleted_at TEXT NOT NULL,
    PRIMARY KEY(owner,task_key))`);
  const owner = req => req.session.user.id;
  const tombstone=db.prepare('INSERT INTO work_draft_deletions(owner,task_key,deleted_at) VALUES(?,?,?) ON CONFLICT(owner,task_key) DO UPDATE SET deleted_at=MAX(deleted_at,excluded.deleted_at)');
  function discard(user,key,row){const cutoff=new Date(Math.max(Date.now(),Date.parse(row?.savedAt)||0)).toISOString();db.prepare('DELETE FROM work_drafts WHERE owner=? AND task_key=?').run(user,key);tombstone.run(user,key,cutoff);}
  app.get('/api/work-drafts', (req, res) => {
    const drafts = db.prepare('SELECT payload FROM work_drafts WHERE owner=? ORDER BY saved_at DESC').all(owner(req)).map(row => JSON.parse(row.payload));
    res.json({ok:true, drafts});
  });
  const put = (req, res) => {
    const row = req.body;
    if (!row || typeof row.key !== 'string' || row.key.length > 250 ||
        !['quote','products','invitation','agency'].includes(row.kind) || !row.data || typeof row.data !== 'object' ||
        (req.params.key && row.key !== req.params.key)) return res.status(400).json({ok:false,message:'草稿格式无效'});
    // A delayed unload beacon must never replace a newer acknowledged edit.
    const deletion=db.prepare('SELECT deleted_at FROM work_draft_deletions WHERE owner=? AND task_key=?').get(owner(req),row.key);
    if(deletion&&(!row.savedAt||row.savedAt<=deletion.deleted_at))return res.json({ok:true,stale:true,discarded:true});
    const previous=db.prepare('SELECT payload FROM work_drafts WHERE owner=? AND task_key=?').get(owner(req),row.key);
    if(previous&&Number(JSON.parse(previous.payload).revision||0)>Number(row.revision||0))return res.json({ok:true,stale:true});
    const payload = JSON.stringify({...row, user:owner(req)});
    db.prepare(`INSERT INTO work_drafts(owner,task_key,payload,saved_at) VALUES(?,?,?,?)
      ON CONFLICT(owner,task_key) DO UPDATE SET payload=excluded.payload,saved_at=excluded.saved_at`).run(owner(req), row.key, payload, new Date().toISOString());
    res.json({ok:true});
  };
  app.put('/api/work-drafts/:key', put);
  app.post('/api/work-drafts', put); // sendBeacon on browser shutdown
  app.post('/api/work-drafts/discard-many',(req,res)=>{
    const expected=req.body?.rows;
    if(!Array.isArray(expected)||!expected.length||expected.length>10000||expected.some(r=>typeof r.key!=='string'))return res.status(400).json({ok:false,message:'请选择需要删除的未完成工作'});
    try{const keys=db.transaction(()=>{const user=owner(req),found=expected.map(e=>{const saved=db.prepare('SELECT payload FROM work_drafts WHERE owner=? AND task_key=?').get(user,e.key),row=saved?JSON.parse(saved.payload):null;if(row&&(row.completedAt||Number(row.revision||0)!==Number(e.revision||0)||row.savedAt!==e.savedAt))throw Error('草稿已在其他窗口更新，请刷新后重新选择');return {key:e.key,row:row||e};});for(const {key,row}of found)discard(user,key,row);return found.map(r=>r.key);})();res.json({ok:true,keys});}catch(error){res.status(409).json({ok:false,message:error.message});}
  });
  app.delete('/api/work-drafts/:key', (req,res) => {
    const saved=db.prepare('SELECT payload FROM work_drafts WHERE owner=? AND task_key=?').get(owner(req),req.params.key);discard(owner(req),req.params.key,saved?JSON.parse(saved.payload):null);
    res.json({ok:true});
  });
};
