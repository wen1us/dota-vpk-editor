const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const pakName = /^pak01(?:_dir|_\d+)?\.vpk$/i;
const workName = /^dota-npc-[a-zA-Z0-9]{6}$/;
const rollbackPrefix = '.dota-vpk-rollback-';
const manifestName = 'manifest.json';

async function directory(dir) {
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`不是普通目录：${dir}`);
}

async function digest(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`不是普通文件：${file}`);
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  return { size: stat.size, sha256: hash.digest('hex') };
}

async function fileInventory(root) {
  await directory(root);
  const files = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) files.push(path.relative(root, file));
      else throw new Error(`工作区包含链接或非普通文件：${file}`);
    }
  }
  await walk(root);
  return files.sort();
}

async function describeFiles(dir, names) {
  const files = [];
  for (const name of names) files.push({ name, ...await digest(path.join(dir, name)) });
  return files;
}

function matchFiles(expected, actual, message) {
  if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error(message);
}

async function extractWorkspace(workRoot, extract) {
  await fs.mkdir(workRoot, { recursive: true });
  const root = await fs.mkdtemp(path.join(workRoot, 'dota-npc-'));
  try {
    await extract(root);
    return { folder: path.basename(root), ...await inspectExtraction(root) };
  } catch (err) {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function inspectExtraction(root) {
  await directory(root);
  let npcFolder = root;
  const entries = await fs.readdir(root);
  if (entries.includes('scripts')) {
    const scripts = path.join(root, 'scripts');
    await directory(scripts);
    npcFolder = path.join(scripts, 'npc');
  } else if (entries.includes('npc')) {
    npcFolder = path.join(root, 'npc');
  }
  const files = await fileInventory(npcFolder);
  if (!files.some((name) => /\.txt$/i.test(name))) {
    throw new Error('解压结果没有 NPC 文本文件。');
  }
  return { npcFolder, files };
}

async function validateWorkspace(workRoot, extraction) {
  if (!extraction || !workName.test(extraction.folder) ||
      !Array.isArray(extraction.files) || !extraction.files.length) {
    throw new Error('请先成功解压 scripts/npc，再写回。');
  }
  const actual = await inspectExtraction(path.join(workRoot, extraction.folder));
  const available = new Set(actual.files);
  if (path.relative(path.join(workRoot, extraction.folder), actual.npcFolder) !== extraction.layout ||
      extraction.files.some((name) => !available.has(name))) {
    throw new Error('解压后的目录结构已改变或文件不完整，不能写回。');
  }
  return actual;
}

function extractionRecord(workRoot, result) {
  return {
    folder: result.folder,
    layout: path.relative(path.join(workRoot, result.folder), result.npcFolder),
    files: result.files,
  };
}

async function pakFiles(dir, requireIndex = true) {
  await directory(dir);
  const entries = (await fs.readdir(dir, { withFileTypes: true }))
    .filter((entry) => pakName.test(entry.name));
  if (entries.some((entry) => !entry.isFile() || entry.isSymbolicLink())) {
    throw new Error(`VPK 文件不是普通文件：${dir}`);
  }
  if (requireIndex && !entries.some((entry) => entry.name.toLowerCase() === 'pak01_dir.vpk')) {
    throw new Error(`缺少 pak01_dir.vpk：${dir}`);
  }
  return entries.map((entry) => entry.name).sort();
}

async function copyPakFiles(from, to, names, copy = fs.copyFile) {
  for (const name of names) await copy(path.join(from, name), path.join(to, name));
}

async function createBackup(paths, backupName, { copy = fs.copyFile } = {}) {
  await assertNoPendingReplacement(paths.pakDir);
  const files = await pakFiles(paths.pakDir);
  await fs.mkdir(paths.backupRoot, { recursive: true });
  await directory(paths.backupRoot);
  const target = path.join(paths.backupRoot, backupName);
  const temp = await fs.mkdtemp(path.join(paths.backupRoot, '.pending-'));
  try {
    // Compare against the source before and after the copy, in case Steam changed it.
    const source = await describeFiles(paths.pakDir, files);
    await copyPakFiles(paths.pakDir, temp, files, copy);
    const saved = await describeFiles(temp, files);
    matchFiles(source, saved, '备份与源文件不一致。');
    matchFiles(source, await describeFiles(paths.pakDir, await pakFiles(paths.pakDir)), '备份时源文件已变化。');
    await fs.writeFile(path.join(temp, manifestName), JSON.stringify({ version: 1, files: saved }, null, 2));
    await fs.rename(temp, target);
    return target;
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

async function verifyBackup(dir) {
  const files = await pakFiles(dir);
  const manifestPath = path.join(dir, manifestName);
  const stat = await fs.lstat(manifestPath).catch((err) => {
    if (err.code !== 'ENOENT') throw err;
    throw new Error('此备份没有完整性清单，不能在界面中自动恢复。');
  });
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('无效的备份清单。');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest?.version !== 1 || !Array.isArray(manifest.files)) throw new Error('无效的备份清单。');
  matchFiles(manifest.files, await describeFiles(dir, files), '备份文件缺失、损坏或被修改。');
  return manifest.files;
}

async function assertNoPendingReplacement(pakDir) {
  const pending = (await fs.readdir(pakDir)).find((name) => name.startsWith(rollbackPrefix));
  if (pending) throw new Error(`发现上次未清理的回滚目录，请先检查：${path.join(pakDir, pending)}`);
}

async function replacePakFiles(pakDir, stage, { rename = fs.rename, expectedCurrent } = {}) {
  const candidates = await pakFiles(stage);
  await assertNoPendingReplacement(pakDir);
  const current = await pakFiles(pakDir, false);
  if (expectedCurrent) {
    matchFiles(expectedCurrent, await describeFiles(pakDir, current), '打包期间游戏文件已被其他程序改变，未写回。');
  }
  const rollback = await fs.mkdtemp(path.join(pakDir, rollbackPrefix));
  const saved = [];
  const installed = [];
  try {
    for (const file of current) {
      await rename(path.join(pakDir, file), path.join(rollback, file));
      saved.push(file);
    }
    for (const file of candidates) {
      await rename(path.join(stage, file), path.join(pakDir, file));
      installed.push(file);
    }
  } catch (error) {
    const failures = [];
    for (const file of installed.reverse()) {
      try { await fs.rm(path.join(pakDir, file)); } catch (err) { failures.push(err); }
    }
    for (const file of saved.reverse()) {
      try { await rename(path.join(rollback, file), path.join(pakDir, file)); }
      catch (err) { failures.push(err); }
    }
    if (failures.length) {
      throw new Error(`替换失败，且未能完全回滚。请保留并检查原文件所在目录：${rollback}`, { cause: error });
    }
    await fs.rm(rollback, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  await fs.rm(rollback, { recursive: true, force: true }).catch(() => {});
}

async function restoreBackup(paths, backupDir, options = {}) {
  await directory(paths.backupRoot);
  await assertNoPendingReplacement(paths.pakDir);
  const expected = await verifyBackup(backupDir);
  const stage = await fs.mkdtemp(path.join(paths.pakDir, '.dota-vpk-restore-'));
  try {
    await copyPakFiles(backupDir, stage, expected.map((entry) => entry.name), options.copy);
    matchFiles(expected, await describeFiles(stage, await pakFiles(stage)), '备份暂存校验失败。');
    await replacePakFiles(paths.pakDir, stage, options);
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeBack(paths, workRoot, extraction, { repack, extract, rename }) {
  await assertNoPendingReplacement(paths.pakDir);
  const source = await validateWorkspace(workRoot, extraction);
  const expectedNpc = await describeFiles(source.npcFolder, source.files);
  const stage = await fs.mkdtemp(path.join(paths.pakDir, '.dota-vpk-write-'));
  try {
    const originals = await pakFiles(paths.pakDir);
    const current = await describeFiles(paths.pakDir, originals);
    await copyPakFiles(paths.pakDir, stage, originals);
    matchFiles(current, await describeFiles(stage, originals), '临时游戏包与源文件不一致。');
    const stagedPak = path.join(stage, path.basename(paths.pakFile));
    await repack(stagedPak, source.npcFolder, stage);
    await pakFiles(stage);
    const check = path.join(stage, 'verify');
    await fs.mkdir(check);
    await extract(stagedPak, check);
    const verified = await inspectExtraction(check);
    matchFiles(expectedNpc, await describeFiles(verified.npcFolder, verified.files), '打包后重新解压校验失败，原游戏包未修改。');
    await replacePakFiles(paths.pakDir, stage, { rename, expectedCurrent: current });
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { createBackup, extractWorkspace, extractionRecord, validateWorkspace, restoreBackup, writeBack, manifestName };
