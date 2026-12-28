import {writePackages} from '../../nde-v54/build.mjs';
const [out, ...rest] = process.argv.slice(2);
if (!out || rest.length) throw Error('请指定仓库外的独立输出目录');
await writePackages(out, ['next8']);
