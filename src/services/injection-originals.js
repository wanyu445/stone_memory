'use strict';
const {dateKeyFromTs} = require('./memory-archive');
const marker = 'STMEM_ORIGINALS:';

// Observe successful emits only. Never serialize rules, summaries, tool payloads or thinking.
function originalPreview(dryRun) {
  const page = Number(process.env.STMEM_STRATEGY_PAGE);
  if (!dryRun || !Number.isSafeInteger(page) || page < 1) return null;
  const pageSize = 20, start = (page-1)*pageSize;
  const dates = new Set(), items = [];
  let total = 0;
  return {
    add(source,timestamp,role,content) {
      const text = Array.isArray(content) ? content.filter(b=>b.type==='text').map(b=>b.text).join('\n') : content;
      if (typeof text!=='string' || !text.trim() || !['user','assistant'].includes(role)) return;
      const date = dateKeyFromTs(timestamp);
      if (source==='recent' && date) dates.add(date);
      const index = total++;
      if (index < start || index >= start+pageSize) return;
      // Bound a page even for pathological single-message archives.
      items.push({source,timestamp,role,text:text.slice(0,24000),truncated:text.length>24000});
    },
    report() {
      const data = {page,pageSize,total,activeDates:[...dates].sort(),items};
      console.log(marker+Buffer.from(JSON.stringify(data)).toString('base64'));
    },
  };
}
module.exports = {originalPreview,marker};
