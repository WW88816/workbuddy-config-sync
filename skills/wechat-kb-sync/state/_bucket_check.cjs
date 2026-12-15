const fs=require('fs');
const d=JSON.parse(fs.readFileSync('E:/WorkBuddyData/skills/wechat-kb-sync/state/_index-check.json','utf8'));
const b={};for(const x of (d.articles||[])){for(const k of (x.sourceBuckets||[])){b[k]=(b[k]||0)+1;}}
console.log('buckets:',Object.keys(b).join(','));
console.log('counts:',JSON.stringify(b));
