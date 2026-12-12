/**
 * Clay 只读链路冒烟（开发环境 scratch 库；不属于产品代码）。
 *
 * 用法：先建立 SSH 隧道（本机 15432 → jump-host postgres），再设置 PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE。
 */
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../packages/backend/package.json', import.meta.url));
const { Pool } = require('pg');
const { clay } = await import('../../packages/backend/dist/index.js');

const pool = new Pool({
  host: process.env.PGHOST ?? '127.0.0.1',
  port: Number(process.env.PGPORT ?? '15432'),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE ?? 'guiwei_clay_scratch',
  max: 2,
});

const executor = { query: pool.query.bind(pool) };
const revisions = new clay.ClayRevisionService({ compiler: clay.createClayCompilerPort() });
const models = new clay.ClayModelService({ revisions });

const failures = [];
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : `：${detail}`}`);
  if (!ok) failures.push(name);
}

const list = await models.list(executor, { familyId: null, scope: 'system', limit: 10 });
check('列表返回模型', list.items.length > 0, `items=${list.items.length}`);
check('列表项含当前 revision 摘要', list.items.every((item) => item.currentRevision !== null));
check('列表 hero/统计可用', list.items[0].currentRevision.stats.triangles > 0);

const first = list.items[0];
const detail = await models.detail(executor, first.model.id, null);
check('详情返回模型+条目', detail.model.id === first.model.id && detail.entry !== null);
check('详情 revisions 非空', detail.revisions.items.length > 0, `revisions=${detail.revisions.total}`);

const revision = detail.currentRevision.revision;
const document = await revisions.getDocument(executor, detail.model.id, revision);
check('document 含 IR', document.ir.format === 'guiwei.clay.scene');
check('document 含统计', document.stats.triangles > 0, `tris=${document.stats.triangles}`);
const ir = await revisions.getIr(executor, detail.model.id, revision);
check('IR 读取一致', JSON.stringify(ir.root) === JSON.stringify(document.ir.root));
const source = await revisions.getSource(executor, detail.model.id, revision);
check('source 可读且含 kit import', source.source.includes('@guiwei/clay-kit'));
check('revision 列表', (await revisions.list(executor, detail.model.id)).length === detail.revisions.total);

const familyList = await models.list(executor, { familyId: null, scope: 'family', limit: 5 });
check('家庭作用域列表可查（空也合法）', Array.isArray(familyList.items));

await pool.end();
console.log(JSON.stringify({ failures, modelCount: list.items.length, firstModelId: first.model.id, revision }));
process.exit(failures.length === 0 ? 0 : 1);
