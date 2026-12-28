// Prepare a fresh, disconnected test profile. No code from the input JSON runs.
// Usage: node profile.mjs preset.json playtest2.json next8.json card1.json ...
import { readFileSync,writeFileSync,mkdirSync,existsSync,copyFileSync,renameSync,statSync } from 'node:fs';
import { basename,dirname,join,parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.umask(0o077);
const root=dirname(dirname(fileURLToPath(import.meta.url))), st=join(root,'SillyTavern'), data=join(root,'data/default-user');
for (let dir=root; ; dir=dirname(dir)) {
  const git = join(dir,'.git');
  assert(!statSync(git,{throwIfNoEntry:false})?.isFile() && !existsSync(join(git,'HEAD')),
    'Copy recovery/ outside the repository before importing a private profile.');
  if (dir===dirname(dir)) break;
}
const [presetPath,basePath,trialPath,...cards]=process.argv.slice(2);
assert(cards.length,'Supply the personal preset, both script packages, then the JSON cards.');
const json = p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const sha = data=>createHash('sha256').update(data).digest('hex');
const pinned='591f1ebe607ef8939317be695b4c6235b98ae4fc';
assert.equal(execFileSync('git',['-C',st,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),pinned);
const cfg=join(data,'settings.json'), settings=json(cfg);
assert(!existsSync(join(root,'.npm-installed')),'Stage before running the server.');
assert(!existsSync(join(data,'secrets.json')) && !existsSync(join(data,'chats')),'Not a fresh profile.');
assert.equal(settings.main_api,'kobold');
assert(!settings.extension_settings.tavern_helper,'Profile already prepared, keeping it intact.');
const safe = name=>{assert(name && name===basename(name) && !name.includes('\\') && !name.includes('\0') && name!=='.' && name!=='..','Check file names');return name;};
const preset=json(presetPath);
assert(preset.extensions?.SPreset?.FinalRequestProcessing?.enabled);
const presetName=safe(preset.extensions.SPreset.FixedPresetName||parse(presetPath).name);
const scripts=[json(basePath),json(trialPath)];
assert(scripts.every(s=>s.type==='script' && !s.enabled && s.content && Object.keys(s.data).length===0));
assert.notEqual(scripts[0].id,scripts[1].id);
assert.equal(sha(readFileSync(basePath)),'993f3a225c0fc9926cc5072aa45c0325b5af943147885445c92fba4b4d3c6115');
assert(scripts[1].id==='nde_v5_story_ecology_engine_next8');
// Use the pinned ST conversion, including its field definitions, with defaults
// from script.js (extension_prompt_roles.SYSTEM) and world-info.js.
const source=execFileSync('git',['-C',st,'show',pinned+':public/scripts/world-info.js'],{encoding:'utf8'});
function block(start,end){
  const i=source.indexOf(start), j=source.indexOf(end,i);
  assert(i>=0 && j>i);
  return source.slice(i,j+end.length).replaceAll('export const ','const ').replace('export function ','function ');
}
const convert=vm.runInNewContext([
  'const extension_prompt_roles={SYSTEM:0};',
  block('export const world_info_logic = {','\n};'),block('export const world_info_position = {','\n};'),
  block('export const DEFAULT_DEPTH =',';'),block('export const DEFAULT_WEIGHT =',';'),
  block('export const newWorldInfoEntryDefinition = {','\n);'),
  block('export function convertCharacterBook(','\n}'),'convertCharacterBook'
].join('\n'),{},{timeout:2000});
// Keep ST's stock avatar pixels intact. Supply the same metadata chunks ST reads.
const template=readFileSync(join(st,'public/img/ai4.png'));
assert.equal(template.subarray(-8,-4).toString(),'IEND');
const uint=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
function png(card){
  const body=Buffer.from(JSON.stringify(card)).toString('base64');
  const chunks=['chara','ccv3'].map(key=>{
    const data=Buffer.from('tEXt'+key+'\0'+body);
    return Buffer.concat([uint(data.length-4),data,uint(crc32(data))]);
  });
  return Buffer.concat([template.subarray(0,-12),...chunks,template.subarray(-12)]);
}
const files=new Map();
const place=(name,bytes)=>{
  const path=join(data,name);
  assert(!files.has(path)&&!existsSync(path),'Existing or duplicate file. Stage only in a fresh lab.');
  files.set(path,bytes);
};
place('OpenAI Settings/'+presetName+'.json',readFileSync(presetPath));
for(const [i,cardPath] of cards.entries()){
  const card=json(cardPath);
  assert.equal(card.spec,'chara_card_v3');
  const d=card.data, name=safe(d.name), book=d.character_book;
  assert(book?.entries?.length && d.extensions);
  const converted=convert(structuredClone(book)), world=safe(d.extensions.world||book.name||'Book-'+(i+1));
  assert.equal(Object.keys(converted.entries).length,book.entries.length);
  d.extensions.world=world;
  const picture=png(card);
  const marker=picture.lastIndexOf(Buffer.from('tEXtccv3\0'));
  assert(marker>0);
  const size=picture.readUInt32BE(marker-4);
  const roundTrip=JSON.parse(Buffer.from(picture.subarray(marker+9,marker+size+4).toString(),'base64'));
  assert.deepEqual(roundTrip,card);
  place('characters/'+name+'.png',picture);
  place('worlds/'+world+'.json',JSON.stringify(converted));
  console.log('Card',i+1,'verified. Entries:',book.entries.length,'helper scripts:',d.extensions.tavern_helper?.scripts?.length??0);
}
settings.extension_settings.tavern_helper={script:{enabled:{global:true,presets:[],characters:[],worldbooks:[]},scripts}};
const backup=join(root,'fresh-settings.json');
if(!existsSync(backup)) copyFileSync(cfg,backup);
for (const [path,bytes] of files){
  mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,bytes,{flag:'wx'});
  assert.equal(sha(readFileSync(path)),sha(bytes));
}
writeFileSync(cfg+'.stage',JSON.stringify(settings),{flag:'wx'});
renameSync(cfg+'.stage',cfg);
assert.deepEqual(json(cfg).extension_settings.tavern_helper.script.scripts,scripts);
console.log('Verified disconnected profile. Preset, worlds, character containers and both disabled global scripts present. Host not started.');
