const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  createBackup, extractWorkspace, extractionRecord, validateWorkspace, restoreBackup, writeBack,
} = require('../src/safety');

const index = 'pak01_dir.vpk';
const chunk = 'pak01_000.vpk';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dota-safety-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const pakDir = path.join(root, 'game');
  const work = path.join(root, 'work');
  const paths = { pakDir, pakFile: path.join(pakDir, index), backupRoot: path.join(pakDir, 'backups') };
  await fs.mkdir(pakDir);
  await fs.mkdir(work);
  await Promise.all([fs.writeFile(paths.pakFile, 'original index'), fs.writeFile(path.join(pakDir, chunk), 'original chunk')]);
  return { paths, work };
}

async function extractExample(out, content = 'example NPC data') {
  const npc = path.join(out, 'scripts', 'npc');
  await fs.mkdir(npc, { recursive: true });
  await fs.writeFile(path.join(npc, 'npc_units.txt'), content);
}

test('extraction never removes unrelated or previous files, even on failure', async (t) => {
  const { work } = await fixture(t);
  const unrelated = path.join(work, 'notes.txt');
  await fs.writeFile(unrelated, 'keep me');
  const first = await extractWorkspace(work, extractExample);
  await assert.rejects(extractWorkspace(work, async (out) => {
    await extractExample(out);
    throw new Error('extract interrupted');
  }), /interrupted/);
  const next = await extractWorkspace(work, (out) => extractExample(out, 'new data'));
  assert.notEqual(first.folder, next.folder);
  assert.equal(await fs.readFile(unrelated, 'utf8'), 'keep me');
  assert.equal(await fs.readFile(path.join(first.npcFolder, 'npc_units.txt'), 'utf8'), 'example NPC data');
  assert.deepEqual((await fs.readdir(work)).sort(), [first.folder, next.folder, 'notes.txt'].sort());
});

test('wrong work directories and a missing extracted file cannot be written back', async (t) => {
  const { paths, work } = await fixture(t);
  await fs.writeFile(path.join(work, 'unrelated.txt'), 'not NPC');
  let repacked = false;
  const repack = () => { repacked = true; };
  await assert.rejects(writeBack(paths, work, null, { repack }), /先成功解压/);
  const result = await extractWorkspace(work, extractExample);
  const record = extractionRecord(work, result);
  await fs.writeFile(path.join(result.npcFolder, 'other.txt'), 'not the original file');
  await fs.rm(path.join(result.npcFolder, 'npc_units.txt'));
  await assert.rejects(validateWorkspace(work, record), /不完整/);
  await assert.rejects(writeBack(paths, work, record, { repack }), /不完整/);
  assert.equal(repacked, false);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'original index');
});

test('failed backup copy does not publish a backup; corrupt backup does not touch the game', async (t) => {
  const { paths } = await fixture(t);
  await assert.rejects(createBackup(paths, 'interrupted', { copy: async () => {
    throw new Error('disk full');
  } }), /disk full/);
  assert.deepEqual(await fs.readdir(paths.backupRoot), []);
  const backup = await createBackup(paths, 'valid');
  await fs.writeFile(path.join(backup, chunk), 'corrupted');
  await assert.rejects(restoreBackup(paths, backup), /损坏/);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'original index');
  assert.equal(await fs.readFile(path.join(paths.pakDir, chunk), 'utf8'), 'original chunk');
});

test('restore keeps live files on a failed staging copy or replacement', async (t) => {
  const { paths } = await fixture(t);
  const backup = await createBackup(paths, 'valid');
  await fs.writeFile(paths.pakFile, 'current index');
  await fs.writeFile(path.join(paths.pakDir, chunk), 'current chunk');
  await assert.rejects(restoreBackup(paths, backup, { copy: async () => {
    throw new Error('copy failed');
  } }), /copy failed/);
  await assert.rejects(restoreBackup(paths, backup, { rename: async (from, to) => {
    if (path.basename(path.dirname(from)).startsWith('.dota-vpk-restore-') && path.basename(to) === index) {
      throw new Error('rename failed');
    }
    await fs.rename(from, to);
  } }), /rename failed/);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'current index');
  assert.equal(await fs.readFile(path.join(paths.pakDir, chunk), 'utf8'), 'current chunk');
  await restoreBackup(paths, backup);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'original index');
});

test('write-back preserves the installed VPK on pack or verification failure', async (t) => {
  const { paths, work } = await fixture(t);
  const record = extractionRecord(work, await extractWorkspace(work, extractExample));
  await assert.rejects(writeBack(paths, work, record, { repack: async (pak) => {
    await fs.writeFile(pak, 'broken');
    throw new Error('pack failed');
  } }), /pack failed/);
  const repack = (pak) => fs.writeFile(pak, 'new index');
  await assert.rejects(writeBack(paths, work, record, {
    repack, extract: (_pak, out) => extractExample(out, 'incorrect content'),
  }), /重新解压校验失败/);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'original index');
  await writeBack(paths, work, record, { repack, extract: (_pak, out) => extractExample(out) });
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'new index');
});

test('an interrupted swap directory blocks a new restore without altering live files', async (t) => {
  const { paths } = await fixture(t);
  const backup = await createBackup(paths, 'valid');
  await fs.mkdir(path.join(paths.pakDir, '.dota-vpk-rollback-test'));
  await assert.rejects(restoreBackup(paths, backup), /未清理的回滚目录/);
  assert.equal(await fs.readFile(paths.pakFile, 'utf8'), 'original index');
});
